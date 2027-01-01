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

// UpstreamNode represents a single upstream sing-box outbound or endpoint node required
// to satisfy a detour chain or relay group during speedtesting/probing.
type UpstreamNode struct {
	Tag           string
	SingboxConfig string
	ResourceKind  string
}

// RelayGroup represents a urltest relay group referenced by a node's detour.
type RelayGroup struct {
	Tag       string
	Outbounds []string
	URL       string
	Interval  time.Duration
	Tolerance uint16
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
	ResourceKind    string         // "outbound" or "endpoint" (optional; inferred if empty)
	TargetTag       string         // Optional explicit target node tag (defaults to config tag or "proxy")
	Upstreams       []UpstreamNode // Upstream outbound/endpoint hops referenced via detour
	RelayGroups     []RelayGroup   // Upstream urltest relay groups referenced via detour
	LatencyProbeURL string         // Optional override for testing
}

// CoreStatus reports that the embedded sing-box core is always ready.
func CoreStatus() (ready bool, info string) {
	return true, "embedded sing-box " + singbox.Version()
}

// RunNodeTest runs a single-node (or chained/relay-backed) speedtest or latency probe using an
// in-process embedded sing-box v1.14.x core bound to an ephemeral loopback port so concurrent probes never collide.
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

	boxOpts, err := buildNodeTestOptions(singboxConfigJSON, opts, port)
	if err != nil {
		return Result{}, err
	}

	sbCtx := singbox.Context(ctx)
	instance, err := box.New(box.Options{
		Context: sbCtx,
		Options: boxOpts,
	})
	if err != nil {
		if feature, tags, ok := singbox.ParseBuildTagStubError(err); ok {
			return Result{}, fmt.Errorf("当前服务端二进制未启用 %s 运行时支持（需要编译标签 -tags %s），无法执行本机测速/探测", feature, tags)
		}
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

const (
	defaultRunnerDNSTag = "__mmw_local_dns__"
	maxRunnerHopDepth   = 16
)

type parsedRunnerNode struct {
	tag          string
	typ          string
	resourceKind string
	detour       string
	raw          []byte
	data         map[string]any
}

func parseRunnerNode(rawJSON, fallbackTag, resourceKind string) (parsedRunnerNode, error) {
	trimmed := strings.TrimSpace(rawJSON)
	if trimmed == "" {
		return parsedRunnerNode{}, fmt.Errorf("节点 sing-box 配置为空")
	}

	var m map[string]any
	if err := json.Unmarshal([]byte(trimmed), &m); err != nil {
		return parsedRunnerNode{}, fmt.Errorf("解析节点 sing-box 配置失败: %w", err)
	}

	typ, _ := m["type"].(string)
	typ = strings.ToLower(strings.TrimSpace(typ))
	if typ == "" {
		return parsedRunnerNode{}, fmt.Errorf("节点 sing-box 配置缺少 type")
	}

	tag := strings.TrimSpace(fallbackTag)
	if tag == "" {
		if cfgTag, ok := m["tag"].(string); ok {
			tag = strings.TrimSpace(cfgTag)
		}
	}
	if tag == "" {
		tag = "proxy"
	}
	m["tag"] = tag
	delete(m, "name")

	detour, _ := m["detour"].(string)
	detour = strings.TrimSpace(detour)
	if detour == "" {
		delete(m, "detour")
	} else {
		m["detour"] = detour
	}

	nodeBytes, err := json.Marshal(m)
	if err != nil {
		return parsedRunnerNode{}, err
	}

	return parsedRunnerNode{
		tag:          tag,
		typ:          typ,
		resourceKind: singbox.NormalizeResourceKind(resourceKind, typ),
		detour:       detour,
		raw:          nodeBytes,
		data:         m,
	}, nil
}

func collectDomainResolverTags(v any, seen map[string]bool, out *[]string) {
	switch cur := v.(type) {
	case map[string]any:
		if dr, ok := cur["domain_resolver"]; ok {
			switch drv := dr.(type) {
			case string:
				tag := strings.TrimSpace(drv)
				if tag != "" && !seen[tag] {
					seen[tag] = true
					*out = append(*out, tag)
				}
			case map[string]any:
				if srv, ok := drv["server"].(string); ok {
					tag := strings.TrimSpace(srv)
					if tag != "" && !seen[tag] {
						seen[tag] = true
						*out = append(*out, tag)
					}
				}
			}
		}
		for _, val := range cur {
			collectDomainResolverTags(val, seen, out)
		}
	case []any:
		for _, item := range cur {
			collectDomainResolverTags(item, seen, out)
		}
	}
}

func buildNodeTestOptions(rawJSON string, opts Options, listenPort uint16) (option.Options, error) {
	target, err := parseRunnerNode(rawJSON, opts.TargetTag, opts.ResourceKind)
	if err != nil {
		return option.Options{}, err
	}

	allNodes := make([]parsedRunnerNode, 0, 1+len(opts.Upstreams))
	allNodes = append(allNodes, target)
	definedTags := map[string]bool{target.tag: true}
	detourEdges := make(map[string][]string)
	if target.detour != "" {
		detourEdges[target.tag] = []string{target.detour}
	}

	for _, up := range opts.Upstreams {
		parsed, err := parseRunnerNode(up.SingboxConfig, up.Tag, up.ResourceKind)
		if err != nil {
			return option.Options{}, fmt.Errorf("解析前置节点 %q 失败: %w", up.Tag, err)
		}
		if definedTags[parsed.tag] {
			continue
		}
		definedTags[parsed.tag] = true
		allNodes = append(allNodes, parsed)
		if parsed.detour != "" {
			detourEdges[parsed.tag] = []string{parsed.detour}
		}
	}

	relayOutbounds := make([]option.Outbound, 0, len(opts.RelayGroups))
	for _, rg := range opts.RelayGroups {
		tag := strings.TrimSpace(rg.Tag)
		if tag == "" {
			return option.Options{}, fmt.Errorf("中转组缺少 tag")
		}
		if definedTags[tag] {
			continue
		}
		if len(rg.Outbounds) == 0 {
			return option.Options{}, fmt.Errorf("中转组 %q 没有可用成员节点", tag)
		}
		members := make([]string, 0, len(rg.Outbounds))
		for _, m := range rg.Outbounds {
			m = strings.TrimSpace(m)
			if m == "" {
				continue
			}
			members = append(members, m)
		}
		if len(members) == 0 {
			return option.Options{}, fmt.Errorf("中转组 %q 没有可用成员节点", tag)
		}
		testURL := strings.TrimSpace(rg.URL)
		if testURL == "" {
			if opts.LatencyProbeURL != "" {
				testURL = opts.LatencyProbeURL
			} else {
				testURL = latencyProbeURL
			}
		}
		interval := rg.Interval
		if interval <= 0 {
			interval = 5 * time.Minute
		}
		tolerance := rg.Tolerance
		if tolerance == 0 {
			tolerance = 50
		}
		definedTags[tag] = true
		detourEdges[tag] = members
		relayOutbounds = append(relayOutbounds, option.Outbound{
			Type: C.TypeURLTest,
			Tag:  tag,
			Options: &option.URLTestOutboundOptions{
				Outbounds: members,
				URL:       testURL,
				Interval:  badoption.Duration(interval),
				Tolerance: tolerance,
			},
		})
	}

	// Ensure a non-colliding direct outbound exists if no node already defines "direct".
	needDirect := true
	directTag := "direct"
	for _, n := range allNodes {
		if n.tag == "direct" {
			if n.typ == C.TypeDirect {
				needDirect = false
			} else {
				directTag = "__mmw_direct__"
				for definedTags[directTag] {
					directTag += "_"
				}
			}
			break
		}
	}
	if needDirect {
		definedTags[directTag] = true
	}

	// Validate all detour and relay-group references exist and contain no cycles or excessive depth.
	if err := validateRunnerDetourGraph(target.tag, definedTags, detourEdges); err != nil {
		return option.Options{}, err
	}

	// Build embedded local DNS servers satisfying default_domain_resolver and every referenced domain_resolver tag.
	dnsTagSeen := map[string]bool{}
	var referencedDNSTags []string
	for _, n := range allNodes {
		collectDomainResolverTags(n.data, dnsTagSeen, &referencedDNSTags)
	}
	defaultDNSTag := defaultRunnerDNSTag
	if !dnsTagSeen[defaultDNSTag] {
		dnsTagSeen[defaultDNSTag] = true
		referencedDNSTags = append([]string{defaultDNSTag}, referencedDNSTags...)
	}
	dnsServers := make([]option.DNSServerOptions, 0, len(referencedDNSTags))
	for _, tag := range referencedDNSTags {
		dnsServers = append(dnsServers, option.DNSServerOptions{
			Type:    C.DNSTypeLocal,
			Tag:     tag,
			Options: &option.LocalDNSServerOptions{},
		})
	}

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

	var outbounds []option.Outbound
	var endpoints []option.Endpoint
	for _, n := range allNodes {
		if n.resourceKind == singbox.ResourceKindEndpoint {
			ep, err := sbjson.UnmarshalExtendedContext[option.Endpoint](ctx, n.raw)
			if err != nil {
				return option.Options{}, fmt.Errorf("解析 sing-box endpoint %q 失败: %w", n.tag, err)
			}
			endpoints = append(endpoints, ep)
		} else {
			ob, err := sbjson.UnmarshalExtendedContext[option.Outbound](ctx, n.raw)
			if err != nil {
				return option.Options{}, fmt.Errorf("解析 sing-box outbound %q 失败: %w", n.tag, err)
			}
			outbounds = append(outbounds, ob)
		}
	}
	outbounds = append(outbounds, relayOutbounds...)
	if needDirect {
		outbounds = append(outbounds, option.Outbound{
			Type:    C.TypeDirect,
			Tag:     directTag,
			Options: &option.DirectOutboundOptions{},
		})
	}

	return option.Options{
		Log: &option.LogOptions{Disabled: true},
		DNS: &option.DNSOptions{
			RawDNSOptions: option.RawDNSOptions{
				Servers: dnsServers,
				Final:   defaultDNSTag,
			},
		},
		Inbounds:  []option.Inbound{mixedInbound},
		Endpoints: endpoints,
		Outbounds: outbounds,
		Route: &option.RouteOptions{
			Final: target.tag,
			DefaultDomainResolver: &option.DomainResolveOptions{
				Server: defaultDNSTag,
			},
		},
	}, nil
}

func validateRunnerDetourGraph(startTag string, defined map[string]bool, edges map[string][]string) error {
	for src, dsts := range edges {
		for _, dst := range dsts {
			if !defined[dst] {
				return fmt.Errorf("前置出站引用无效: 节点 %q 的 detour 指向不存在的出站 %q", src, dst)
			}
		}
	}

	visiting := make(map[string]bool)
	visited := make(map[string]bool)
	var dfs func(tag string, depth int) error
	dfs = func(tag string, depth int) error {
		if depth > maxRunnerHopDepth {
			return fmt.Errorf("代理链跳数超过上限 (%d)", maxRunnerHopDepth)
		}
		if visiting[tag] {
			return fmt.Errorf("检测到代理链循环引用: %q", tag)
		}
		if visited[tag] {
			return nil
		}
		visiting[tag] = true
		for _, next := range edges[tag] {
			if err := dfs(next, depth+1); err != nil {
				return err
			}
		}
		delete(visiting, tag)
		visited[tag] = true
		return nil
	}
	return dfs(startTag, 0)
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
