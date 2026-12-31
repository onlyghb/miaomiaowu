package speedtest

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	box "github.com/sagernet/sing-box"
	C "github.com/sagernet/sing-box/constant"
	"github.com/sagernet/sing-box/option"
	sbjson "github.com/sagernet/sing/common/json"
	"github.com/sagernet/sing/common/json/badoption"

	"miaomiaowu/internal/singbox"
)

const (
	defaultTestURL      = "https://dl.google.com/dl/android/studio/install/3.4.1.0/android-studio-ide-183.5522156-windows.exe"
	defaultTestDuration = 8 * time.Second
	latencyProbeURL     = "https://www.gstatic.com/generate_204"
	cfLatencyProbeURL   = "https://cp.cloudflare.com/generate_204" // 真连接延迟用 Cloudflare 204(全球边缘 + CDN 边)
	egressIPProbeURL    = "https://api.ipify.org"
	cfLatencySamples    = 3 // 真延迟采样次数,取最快 2 个平均(去掉首包冷启动)
)

type Result struct {
	DownMbps  float64
	LatencyMs int64
	Bytes     int64
	Duration  time.Duration
	EgressIP  string
}

type Options struct {
	TestURL         string
	TestDuration    time.Duration
	TestBytes       int64
	Timeout         time.Duration
	Threads         int
	LatencyOnly     bool // true 仅测真连接延迟(Cloudflare 204 多采样)不跑大文件下载
	LatencyTimeout  time.Duration
	SkipEgressIP    bool
	FailFast        bool
	ResourceKind    string // "outbound" or "endpoint" (optional; inferred if empty)
	LatencyProbeURL string // Optional override for testing
}

// CoreStatus reports that the embedded sing-box core is always ready.
func CoreStatus() (ready bool, info string) {
	return true, "embedded sing-box " + singbox.Version()
}

// RunNodeTest runs a single-node speedtest or latency probe using an in-process embedded
// sing-box v1.14.x core bound to an ephemeral loopback port so concurrent probes never collide.
func RunNodeTest(ctx context.Context, singboxConfigJSON string, opts Options) (Result, error) {
	if opts.TestDuration <= 0 {
		opts.TestDuration = defaultTestDuration
	}
	testURL := opts.TestURL
	if testURL == "" {
		testURL = defaultTestURL
	}
	if opts.Timeout <= 0 {
		opts.Timeout = opts.TestDuration + 30*time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, opts.Timeout)
	defer cancel()

	port, err := reserveLoopbackPort()
	if err != nil {
		return Result{}, fmt.Errorf("分配本地测速端口失败: %w", err)
	}

	boxOpts, err := buildSingleNodeOptions(singboxConfigJSON, opts.ResourceKind, port)
	if err != nil {
		return Result{}, err
	}

	sbCtx := singbox.Context(ctx)
	instance, err := box.New(box.Options{
		Context: sbCtx,
		Options: boxOpts,
	})
	if err != nil {
		return Result{}, fmt.Errorf("初始化 sing-box 内核失败: %w", err)
	}
	if err := instance.Start(); err != nil {
		_ = instance.Close()
		return Result{}, fmt.Errorf("启动 sing-box 内核失败: %w", err)
	}
	defer func() {
		_ = instance.Close()
	}()

	proxyAddr := fmt.Sprintf("127.0.0.1:%d", port)
	if err := waitForPortReady(ctx, proxyAddr, 5*time.Second); err != nil {
		return Result{}, err
	}

	transport := newLoopbackProxyTransport(proxyAddr)
	defer transport.CloseIdleConnections()

	var egressIP string
	if !opts.SkipEgressIP {
		egressIP = measureEgressIP(ctx, transport)
	}

	if opts.LatencyOnly {
		probeURL := cfLatencyProbeURL
		if opts.LatencyProbeURL != "" {
			probeURL = opts.LatencyProbeURL
		}
		latency := measureLatencyMulti(ctx, transport, probeURL, cfLatencySamples, opts.LatencyTimeout, opts.FailFast)
		return Result{LatencyMs: latency, EgressIP: egressIP}, nil
	}

	probeURL := latencyProbeURL
	if opts.LatencyProbeURL != "" {
		probeURL = opts.LatencyProbeURL
	}
	latency := measureLatency(ctx, transport, probeURL)

	threads := max(opts.Threads, 1)
	n, dur, err := downloadTimed(ctx, transport, testURL, opts.TestDuration, opts.TestBytes, threads)
	if err != nil {
		return Result{LatencyMs: latency, EgressIP: egressIP}, fmt.Errorf("下载测速失败: %w", err)
	}
	mbps := 0.0
	if dur > 0 {
		mbps = float64(n) * 8 / dur.Seconds() / 1e6
	}
	return Result{DownMbps: mbps, LatencyMs: latency, Bytes: n, Duration: dur, EgressIP: egressIP}, nil
}

func buildSingleNodeOptions(rawJSON, resourceKind string, listenPort uint16) (option.Options, error) {
	trimmed := strings.TrimSpace(rawJSON)
	if trimmed == "" {
		return option.Options{}, fmt.Errorf("节点 sing-box 配置为空")
	}

	var m map[string]any
	if err := json.Unmarshal([]byte(trimmed), &m); err != nil {
		return option.Options{}, fmt.Errorf("解析节点 sing-box 配置失败: %w", err)
	}

	// Ensure tag is set to "proxy" and strip detour (single-node probe has no chain target).
	typ, _ := m["type"].(string)
	typ = strings.ToLower(strings.TrimSpace(typ))
	if typ == "" {
		return option.Options{}, fmt.Errorf("节点 sing-box 配置缺少 type")
	}
	m["tag"] = "proxy"
	delete(m, "detour")

	nodeBytes, err := json.Marshal(m)
	if err != nil {
		return option.Options{}, err
	}

	kind := singbox.NormalizeResourceKind(resourceKind, typ)
	ctx := singbox.Context(context.Background())

	listenAddr := badoption.Addr(netip.MustParseAddr("127.0.0.1"))
	mixedInbound := option.Inbound{
		Type: C.TypeMixed,
		Tag:  "mixed-in",
		Options: &option.HTTPMixedInboundOptions{
			ListenOptions: option.ListenOptions{
				Listen:     &listenAddr,
				ListenPort: listenPort,
			},
		},
	}
	directOutbound := option.Outbound{
		Type:    C.TypeDirect,
		Tag:     "direct",
		Options: &option.DirectOutboundOptions{},
	}

	boxOpts := option.Options{
		Log:      &option.LogOptions{Disabled: true},
		Inbounds: []option.Inbound{mixedInbound},
		Route: &option.RouteOptions{
			Final: "proxy",
		},
	}

	if kind == singbox.ResourceKindEndpoint {
		ep, err := sbjson.UnmarshalExtendedContext[option.Endpoint](ctx, nodeBytes)
		if err != nil {
			return option.Options{}, fmt.Errorf("解析 sing-box endpoint 失败: %w", err)
		}
		boxOpts.Outbounds = []option.Outbound{directOutbound}
		boxOpts.Endpoints = []option.Endpoint{ep}
	} else {
		ob, err := sbjson.UnmarshalExtendedContext[option.Outbound](ctx, nodeBytes)
		if err != nil {
			return option.Options{}, fmt.Errorf("解析 sing-box outbound 失败: %w", err)
		}
		if typ == C.TypeDirect {
			boxOpts.Outbounds = []option.Outbound{ob}
		} else {
			boxOpts.Outbounds = []option.Outbound{ob, directOutbound}
		}
	}

	return boxOpts, nil
}

func reserveLoopbackPort() (uint16, error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	port := uint16(ln.Addr().(*net.TCPAddr).Port)
	_ = ln.Close()
	return port, nil
}

func waitForPortReady(ctx context.Context, addr string, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		c, err := (&net.Dialer{Timeout: 200 * time.Millisecond}).DialContext(ctx, "tcp", addr)
		if err == nil {
			_ = c.Close()
			return nil
		}
		time.Sleep(50 * time.Millisecond)
	}
	return fmt.Errorf("sing-box 本地入站启动超时 (%s)", addr)
}

func newLoopbackProxyTransport(proxyAddr string) *http.Transport {
	proxyURL, _ := url.Parse("http://" + proxyAddr)
	return &http.Transport{
		Proxy:              http.ProxyURL(proxyURL),
		ReadBufferSize:     1 << 20,
		WriteBufferSize:    64 << 10,
		DisableCompression: true,
		ForceAttemptHTTP2:  false,
		TLSNextProto:       map[string]func(string, *tls.Conn) http.RoundTripper{},
		MaxIdleConns:       64,
		IdleConnTimeout:    30 * time.Second,
	}
}

var bigCopyBufPool = sync.Pool{
	New: func() any { b := make([]byte, 1<<20); return &b },
}

func measureLatency(ctx context.Context, transport *http.Transport, probeURL string) int64 {
	client := &http.Client{Transport: transport, Timeout: 10 * time.Second}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, probeURL, nil)
	if err != nil {
		return -1
	}
	start := time.Now()
	resp, err := client.Do(req)
	if err != nil {
		return -1
	}
	_, _ = io.Copy(io.Discard, resp.Body)
	_ = resp.Body.Close()
	ms := time.Since(start).Milliseconds()
	if ms == 0 {
		return 1
	}
	return ms
}

func measureLatencyMulti(ctx context.Context, transport *http.Transport, probeURL string, samples int, timeout time.Duration, failFast bool) int64 {
	if samples <= 0 {
		samples = cfLatencySamples
	}
	if timeout <= 0 {
		timeout = 8 * time.Second
	}
	client := &http.Client{Transport: transport, Timeout: timeout}
	probes := make([]int64, 0, samples)
	for i := 0; i < samples; i++ {
		if ctx.Err() != nil {
			break
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, probeURL, nil)
		if err != nil {
			continue
		}
		start := time.Now()
		resp, err := client.Do(req)
		if err != nil {
			if failFast && len(probes) == 0 {
				return -1
			}
			continue
		}
		_, _ = io.Copy(io.Discard, resp.Body)
		_ = resp.Body.Close()
		ms := time.Since(start).Milliseconds()
		if ms == 0 {
			ms = 1
		}
		probes = append(probes, ms)
	}
	if len(probes) == 0 {
		return -1
	}
	slices.Sort(probes)
	keep := min(len(probes), 2)
	var sum int64
	for i := range keep {
		sum += probes[i]
	}
	return sum / int64(keep)
}

func measureEgressIP(ctx context.Context, transport *http.Transport) string {
	client := &http.Client{Transport: transport, Timeout: 8 * time.Second}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, egressIPProbeURL, nil)
	if err != nil {
		return ""
	}
	resp, err := client.Do(req)
	if err != nil {
		return ""
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return ""
	}
	buf, err := io.ReadAll(io.LimitReader(resp.Body, 64))
	if err != nil {
		return ""
	}
	ip := strings.TrimSpace(string(buf))
	if len(ip) < 3 || len(ip) > 45 || (!strings.Contains(ip, ".") && !strings.Contains(ip, ":")) {
		return ""
	}
	return ip
}

func downloadTimed(ctx context.Context, transport *http.Transport, dlURL string, dur time.Duration, maxBytes int64, threads int) (int64, time.Duration, error) {
	dlCtx, cancel := context.WithTimeout(ctx, dur)
	defer cancel()

	if threads <= 1 {
		return downloadSingle(dlCtx, transport, dlURL, maxBytes)
	}

	var wg sync.WaitGroup
	results := make([]int64, threads)
	errs := make([]error, threads)
	start := time.Now()
	for i := range threads {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			n, _, e := downloadSingle(dlCtx, transport, dlURL, maxBytes)
			results[idx] = n
			errs[idx] = e
		}(i)
	}
	wg.Wait()
	elapsed := time.Since(start)

	var total int64
	var firstErr error
	for i := range threads {
		total += results[i]
		if errs[i] != nil && firstErr == nil {
			firstErr = errs[i]
		}
	}
	if total > 0 {
		return total, elapsed, nil
	}
	return 0, elapsed, firstErr
}

func downloadSingle(ctx context.Context, transport *http.Transport, dlURL string, maxBytes int64) (int64, time.Duration, error) {
	client := &http.Client{Transport: transport}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, dlURL, nil)
	if err != nil {
		return 0, 0, err
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 pandas-house-speedtest/1.0")
	req.Header.Set("Accept-Encoding", "identity")
	start := time.Now()
	resp, err := client.Do(req)
	if err != nil {
		return 0, 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		return 0, 0, fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	var reader io.Reader = resp.Body
	if maxBytes > 0 {
		reader = io.LimitReader(resp.Body, maxBytes)
	}
	buf := bigCopyBufPool.Get().(*[]byte)
	defer bigCopyBufPool.Put(buf)
	n, cerr := io.CopyBuffer(io.Discard, reader, *buf)
	elapsed := time.Since(start)
	if ctx.Err() == context.DeadlineExceeded || cerr == nil {
		return n, elapsed, nil
	}
	return n, elapsed, cerr
}
