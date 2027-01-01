package speedtest

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestCoreStatus(t *testing.T) {
	ready, info := CoreStatus()
	if !ready {
		t.Fatal("expected embedded sing-box core to be ready")
	}
	if !strings.Contains(info, "sing-box") {
		t.Fatalf("unexpected core info: %q", info)
	}
}

func TestRunNodeTest_EmbeddedSingboxConcurrent(t *testing.T) {
	payload := bytes.Repeat([]byte("A"), 256*1024)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/204" {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(payload)
	}))
	defer srv.Close()

	directCfg := `{"type":"direct","tag":"test-direct"}`

	// Run 2 concurrent probes to prove ephemeral loopback ports do not collide.
	var wg sync.WaitGroup
	errs := make([]error, 2)
	results := make([]Result, 2)

	for i := range 2 {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			res, err := RunNodeTest(context.Background(), directCfg, Options{
				TestURL:         srv.URL + "/dl",
				LatencyProbeURL: srv.URL + "/204",
				TestDuration:    3 * time.Second,
				SkipEgressIP:    true,
				LatencyOnly:     idx == 1,
			})
			results[idx] = res
			errs[idx] = err
		}(i)
	}
	wg.Wait()

	for i, err := range errs {
		if err != nil {
			t.Fatalf("probe %d failed: %v", i, err)
		}
		if results[i].LatencyMs <= 0 {
			t.Fatalf("probe %d expected positive latency, got %d", i, results[i].LatencyMs)
		}
	}
	if results[0].Bytes < int64(len(payload)) {
		t.Fatalf("expected downloaded bytes >= %d, got %d", len(payload), results[0].Bytes)
	}
}

func TestRunNodeTest_InvalidConfig(t *testing.T) {
	_, err := RunNodeTest(context.Background(), `{"type":"unknown_proto","tag":"bad"}`, Options{
		LatencyOnly:  true,
		SkipEgressIP: true,
	})
	if err == nil {
		t.Fatal("expected error for invalid sing-box outbound config")
	}
}

func TestRunNodeTest_NaiveStubErrorFriendlyMessage(t *testing.T) {
	naiveCfg := `{"type":"naive","tag":"naive-1","server":"1.2.3.4","server_port":443,"username":"u","password":"p","tls":{"enabled":true,"server_name":"example.com"}}`
	_, err := RunNodeTest(context.Background(), naiveCfg, Options{
		LatencyOnly:  true,
		SkipEgressIP: true,
	})
	if err == nil {
		t.Fatal("expected stub error for naive outbound on zero-CGO build")
	}
	if !strings.Contains(err.Error(), "with_naive_outbound") || !strings.Contains(strings.ToLower(err.Error()), "naive") {
		t.Fatalf("expected user-friendly error naming naive and with_naive_outbound, got: %v", err)
	}
}

// startLocalHTTPConnectProxy starts a minimal local HTTP proxy (supporting both HTTP forwarding
// and HTTPS/TCP CONNECT tunneling) and counts how many connections passed through it.
func startLocalHTTPConnectProxy(t *testing.T) (host string, port int, hits *atomic.Int64, closeFn func()) {
	t.Helper()
	var counter atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		counter.Add(1)
		if r.Method == http.MethodConnect {
			dst, err := net.DialTimeout("tcp", r.Host, 3*time.Second)
			if err != nil {
				http.Error(w, err.Error(), http.StatusBadGateway)
				return
			}
			hj, ok := w.(http.Hijacker)
			if !ok {
				_ = dst.Close()
				http.Error(w, "hijack unsupported", http.StatusInternalServerError)
				return
			}
			clientConn, _, err := hj.Hijack()
			if err != nil {
				_ = dst.Close()
				return
			}
			_, _ = clientConn.Write([]byte("HTTP/1.1 200 Connection Established\r\n\r\n"))
			go func() {
				defer dst.Close()
				defer clientConn.Close()
				_, _ = io.Copy(dst, clientConn)
			}()
			go func() {
				defer dst.Close()
				defer clientConn.Close()
				_, _ = io.Copy(clientConn, dst)
			}()
			return
		}
		outReq := r.Clone(r.Context())
		outReq.RequestURI = ""
		resp, err := http.DefaultTransport.RoundTrip(outReq)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		for k, vv := range resp.Header {
			for _, v := range vv {
				w.Header().Add(k, v)
			}
		}
		w.WriteHeader(resp.StatusCode)
		_, _ = io.Copy(w, resp.Body)
	}))
	addr := srv.Listener.Addr().(*net.TCPAddr)
	return addr.IP.String(), addr.Port, &counter, srv.Close
}

func TestRunNodeTest_MultiHopDetourChain(t *testing.T) {
	targetSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer targetSrv.Close()

	entryHost, entryPort, entryHits, closeEntry := startLocalHTTPConnectProxy(t)
	defer closeEntry()
	landingHost, landingPort, landingHits, closeLanding := startLocalHTTPConnectProxy(t)
	defer closeLanding()

	entryCfg := fmt.Sprintf(`{"type":"http","tag":"entry-hop","server":%q,"server_port":%d}`, entryHost, entryPort)
	landingCfg := fmt.Sprintf(`{"type":"http","tag":"landing-hop","server":%q,"server_port":%d,"detour":"entry-hop"}`, landingHost, landingPort)

	res, err := RunNodeTest(context.Background(), landingCfg, Options{
		TargetTag:       "landing-hop",
		LatencyOnly:     true,
		SkipEgressIP:    true,
		LatencyProbeURL: targetSrv.URL + "/204",
		LatencyTimeout:  5 * time.Second,
		Upstreams: []UpstreamNode{
			{Tag: "entry-hop", SingboxConfig: entryCfg, ResourceKind: "outbound"},
		},
	})
	if err != nil {
		t.Fatalf("multi-hop chain probe failed: %v", err)
	}
	if res.LatencyMs <= 0 {
		t.Fatalf("expected positive latency, got %d", res.LatencyMs)
	}
	if entryHits.Load() == 0 {
		t.Fatalf("expected traffic to traverse entry-hop proxy, got 0 hits")
	}
	if landingHits.Load() == 0 {
		t.Fatalf("expected traffic to traverse landing-hop proxy, got 0 hits")
	}
}

func TestRunNodeTest_URLTestRelayGroup(t *testing.T) {
	targetSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer targetSrv.Close()

	relayHost, relayPort, relayHits, closeRelay := startLocalHTTPConnectProxy(t)
	defer closeRelay()
	landingHost, landingPort, landingHits, closeLanding := startLocalHTTPConnectProxy(t)
	defer closeLanding()

	relayMemberCfg := fmt.Sprintf(`{"type":"http","tag":"relay-a","server":%q,"server_port":%d}`, relayHost, relayPort)
	landingCfg := fmt.Sprintf(`{"type":"http","tag":"landing-relayed","server":%q,"server_port":%d,"detour":"relay-grp"}`, landingHost, landingPort)

	res, err := RunNodeTest(context.Background(), landingCfg, Options{
		TargetTag:       "landing-relayed",
		LatencyOnly:     true,
		SkipEgressIP:    true,
		LatencyProbeURL: targetSrv.URL + "/204",
		LatencyTimeout:  5 * time.Second,
		Upstreams: []UpstreamNode{
			{Tag: "relay-a", SingboxConfig: relayMemberCfg, ResourceKind: "outbound"},
		},
		RelayGroups: []RelayGroup{
			{Tag: "relay-grp", Outbounds: []string{"relay-a"}, URL: targetSrv.URL + "/204", Interval: time.Minute, Tolerance: 50},
		},
	})
	if err != nil {
		t.Fatalf("relay-group probe failed: %v", err)
	}
	if res.LatencyMs <= 0 {
		t.Fatalf("expected positive latency, got %d", res.LatencyMs)
	}
	if relayHits.Load() == 0 || landingHits.Load() == 0 {
		t.Fatalf("expected traffic through relay-a (%d) and landing (%d)", relayHits.Load(), landingHits.Load())
	}
}

func TestRunNodeTest_CycleAndMissingHopRejected(t *testing.T) {
	// Missing upstream detour target must fail fast (never stripped to direct).
	_, err := RunNodeTest(context.Background(), `{"type":"direct","tag":"landing","detour":"missing-hop"}`, Options{
		TargetTag:    "landing",
		LatencyOnly:  true,
		SkipEgressIP: true,
	})
	if err == nil || !strings.Contains(err.Error(), "missing-hop") {
		t.Fatalf("expected missing-hop error, got: %v", err)
	}

	// Cycle A -> B -> A must fail fast.
	_, err = RunNodeTest(context.Background(), `{"type":"direct","tag":"node-a","detour":"node-b"}`, Options{
		TargetTag:    "node-a",
		LatencyOnly:  true,
		SkipEgressIP: true,
		Upstreams: []UpstreamNode{
			{Tag: "node-b", SingboxConfig: `{"type":"direct","tag":"node-b","detour":"node-a"}`},
		},
	})
	if err == nil || !strings.Contains(err.Error(), "循环引用") {
		t.Fatalf("expected cycle error, got: %v", err)
	}
}

func TestRunNodeTest_DomainResolverStringAndObject(t *testing.T) {
	targetSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer targetSrv.Close()

	_, proxyPort, _, closeProxy := startLocalHTTPConnectProxy(t)
	defer closeProxy()

	cases := []struct {
		name string
		cfg  string
	}{
		{
			name: "string domain_resolver",
			cfg:  fmt.Sprintf(`{"type":"http","tag":"dr-str","server":"localhost","server_port":%d,"domain_resolver":"custom-dns-tag"}`, proxyPort),
		},
		{
			name: "object domain_resolver with strategy",
			cfg:  fmt.Sprintf(`{"type":"http","tag":"dr-obj","server":"localhost","server_port":%d,"domain_resolver":{"server":"obj-dns-tag","strategy":"prefer_ipv4"}}`, proxyPort),
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			res, err := RunNodeTest(context.Background(), tc.cfg, Options{
				LatencyOnly:     true,
				SkipEgressIP:    true,
				LatencyProbeURL: targetSrv.URL + "/204",
				LatencyTimeout:  5 * time.Second,
			})
			if err != nil {
				t.Fatalf("%s failed: %v", tc.name, err)
			}
			if res.LatencyMs <= 0 {
				t.Fatalf("%s expected positive latency, got %d", tc.name, res.LatencyMs)
			}
		})
	}
}
