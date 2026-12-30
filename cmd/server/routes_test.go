package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"miaomiaowu/internal/handler"
)

type stubShortLinkServer struct {
	matched bool
	calls   int
}

func (s *stubShortLinkServer) TryServe(w http.ResponseWriter, _ *http.Request) bool {
	s.calls++
	if s.matched {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("short-link-ok"))
		return true
	}
	return false
}

func TestIsShortLinkProbePath(t *testing.T) {
	tests := []struct {
		name string
		path string
		want bool
	}{
		{name: "legacy generator route", path: "/generator", want: false},
		{name: "legacy generator route with trailing slash", path: "/generator/", want: false},
		{name: "legacy subscribe-files route", path: "/subscribe-files", want: false},
		{name: "legacy subscribe-files route with trailing slash", path: "/subscribe-files/", want: false},
		{name: "reserved subscription route", path: "/subscription", want: false},
		{name: "reserved nodes route", path: "/nodes", want: false},
		{name: "reserved login route", path: "/login", want: false},
		{name: "reserved 404 route", path: "/404", want: false},
		{name: "root path", path: "/", want: false},
		{name: "single char path", path: "/a", want: false},
		{name: "temporary subscription path", path: "/t/abcd1234", want: false},
		{name: "unknown alphanumeric path", path: "/abc123", want: true},
		{name: "unknown 2-char alphanumeric path", path: "/ab", want: true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := isShortLinkProbePath(tt.path); got != tt.want {
				t.Fatalf("isShortLinkProbePath(%q) = %v, want %v", tt.path, got, tt.want)
			}
		})
	}
}

func TestRootHandlerLegacyRoutesDoNotTriggerBruteForceBan(t *testing.T) {
	shortLinks := &stubShortLinkServer{matched: false}
	tempHandler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	})
	webCalls := 0
	webHandler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		webCalls++
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("spa"))
	})

	protector := handler.NewBruteForceProtectorWithConfig(true, 5, 1440, 1440)
	protector.SetSkipLocalIP(false)
	rateLimiter := handler.NewSubscriptionRateLimiter(100, time.Minute)
	rateLimiter.SetSkipLocalIP(false)

	root := newRootHandler(shortLinks, tempHandler, protector, rateLimiter, webHandler)

	const clientIP = "203.0.113.10"
	for _, path := range []string{"/generator", "/subscribe-files"} {
		for i := 0; i < 6; i++ {
			req := httptest.NewRequest(http.MethodGet, path, nil)
			req.RemoteAddr = clientIP + ":12345"
			rec := httptest.NewRecorder()
			root.ServeHTTP(rec, req)

			if rec.Code != http.StatusOK {
				t.Fatalf("%s request #%d status = %d, want %d", path, i+1, rec.Code, http.StatusOK)
			}
		}
	}

	if shortLinks.calls != 0 {
		t.Fatalf("shortLinkHandler.TryServe called %d times for legacy routes, want 0", shortLinks.calls)
	}
	if webCalls != 12 {
		t.Fatalf("webHandler called %d times, want 12", webCalls)
	}
	if protector.IsBlocked(clientIP, "/abc123") {
		t.Fatalf("clientIP %s was unexpectedly blocked after legacy route visits", clientIP)
	}
}

func TestRootHandlerUnknownAlphanumericPathStillRecordsFailuresAndBlocks(t *testing.T) {
	shortLinks := &stubShortLinkServer{matched: false}
	tempHandler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	})
	webCalls := 0
	webHandler := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		webCalls++
		w.WriteHeader(http.StatusOK)
	})

	protector := handler.NewBruteForceProtectorWithConfig(true, 5, 1440, 1440)
	protector.SetSkipLocalIP(false)
	rateLimiter := handler.NewSubscriptionRateLimiter(100, time.Minute)
	rateLimiter.SetSkipLocalIP(false)

	root := newRootHandler(shortLinks, tempHandler, protector, rateLimiter, webHandler)

	const clientIP = "203.0.113.20"
	for i := 0; i < 5; i++ {
		req := httptest.NewRequest(http.MethodGet, "/unknown99", nil)
		req.RemoteAddr = clientIP + ":12345"
		rec := httptest.NewRecorder()
		root.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("probe #%d status = %d, want %d (SPA fallthrough before ban)", i+1, rec.Code, http.StatusOK)
		}
	}

	if shortLinks.calls != 5 {
		t.Fatalf("shortLinkHandler.TryServe called %d times, want 5", shortLinks.calls)
	}
	if !protector.IsBlocked(clientIP, "/unknown99") {
		t.Fatalf("expected clientIP %s to be blocked after 5 failed short-link probes", clientIP)
	}

	// 6th probe must be blocked with 404 without calling TryServe or webHandler.
	req := httptest.NewRequest(http.MethodGet, "/unknown99", nil)
	req.RemoteAddr = clientIP + ":12345"
	rec := httptest.NewRecorder()
	root.ServeHTTP(rec, req)

	if rec.Code != http.StatusNotFound {
		t.Fatalf("blocked probe status = %d, want %d", rec.Code, http.StatusNotFound)
	}
	if shortLinks.calls != 5 {
		t.Fatalf("shortLinkHandler.TryServe should not be called when blocked, got %d", shortLinks.calls)
	}
	if webCalls != 5 {
		t.Fatalf("webHandler should not be called when blocked, got %d", webCalls)
	}
}
