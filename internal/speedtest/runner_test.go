package speedtest

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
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
