package web

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestRootIconAliasesServeEmbeddedAssets(t *testing.T) {
	h := Handler()

	cases := []struct {
		alias      string
		sourcePath string
		wantPrefix string
	}{
		{
			alias:      "/favicon.ico",
			sourcePath: "/images/favicon.ico",
			wantPrefix: "image/",
		},
		{
			alias:      "/apple-touch-icon.png",
			sourcePath: "/images/apple-touch-icon.png",
			wantPrefix: "image/png",
		},
		{
			alias:      "/apple-touch-icon-precomposed.png",
			sourcePath: "/images/apple-touch-icon.png",
			wantPrefix: "image/png",
		},
	}

	for _, tc := range cases {
		t.Run(tc.alias, func(t *testing.T) {
			srcRec := httptest.NewRecorder()
			h.ServeHTTP(srcRec, httptest.NewRequest(http.MethodGet, tc.sourcePath, nil))
			if srcRec.Code != http.StatusOK {
				t.Fatalf("GET %s status=%d, want 200", tc.sourcePath, srcRec.Code)
			}
			wantBytes := srcRec.Body.Bytes()
			if len(wantBytes) == 0 {
				t.Fatalf("GET %s returned empty body", tc.sourcePath)
			}

			getRec := httptest.NewRecorder()
			h.ServeHTTP(getRec, httptest.NewRequest(http.MethodGet, tc.alias, nil))
			if getRec.Code != http.StatusOK {
				t.Fatalf("GET %s status=%d, want 200", tc.alias, getRec.Code)
			}
			if ct := getRec.Header().Get("Content-Type"); !strings.HasPrefix(ct, tc.wantPrefix) {
				t.Fatalf("GET %s Content-Type=%q, want prefix %q", tc.alias, ct, tc.wantPrefix)
			}
			if !bytes.Equal(getRec.Body.Bytes(), wantBytes) {
				t.Fatalf("GET %s bytes mismatch with %s (got %d bytes, want %d bytes)", tc.alias, tc.sourcePath, getRec.Body.Len(), len(wantBytes))
			}

			headRec := httptest.NewRecorder()
			h.ServeHTTP(headRec, httptest.NewRequest(http.MethodHead, tc.alias, nil))
			if headRec.Code != http.StatusOK {
				t.Fatalf("HEAD %s status=%d, want 200", tc.alias, headRec.Code)
			}
			if ct := headRec.Header().Get("Content-Type"); !strings.HasPrefix(ct, tc.wantPrefix) {
				t.Fatalf("HEAD %s Content-Type=%q, want prefix %q", tc.alias, ct, tc.wantPrefix)
			}
			if headRec.Body.Len() != 0 {
				t.Fatalf("HEAD %s body length=%d, want 0", tc.alias, headRec.Body.Len())
			}
		})
	}
}

func TestRootIconAliasesRejectNonGetHead(t *testing.T) {
	h := Handler()

	for _, alias := range []string{"/favicon.ico", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"} {
		for _, method := range []string{http.MethodPost, http.MethodPut, http.MethodDelete} {
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, httptest.NewRequest(method, alias, nil))
			if rec.Code != http.StatusMethodNotAllowed {
				t.Fatalf("%s %s status=%d, want %d", method, alias, rec.Code, http.StatusMethodNotAllowed)
			}
		}
	}
}

func TestRootIconAliasesMissingReturns404NotHTML(t *testing.T) {
	withStaticFS(t, fstest.MapFS{
		"index.html": {Data: []byte("<html><body>spa</body></html>")},
	})

	h := Handler()

	for _, alias := range []string{"/favicon.ico", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, alias, nil))
		if rec.Code != http.StatusNotFound {
			t.Fatalf("GET %s with missing asset status=%d, want 404", alias, rec.Code)
		}
		if ct := rec.Header().Get("Content-Type"); strings.HasPrefix(ct, "text/html") {
			t.Fatalf("GET %s with missing asset returned HTML Content-Type=%q", alias, ct)
		}
	}

	spaRec := httptest.NewRecorder()
	h.ServeHTTP(spaRec, httptest.NewRequest(http.MethodGet, "/nodes/", nil))
	if spaRec.Code != http.StatusOK {
		t.Fatalf("GET /nodes/ status=%d, want 200", spaRec.Code)
	}
	if ct := spaRec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/html") {
		t.Fatalf("GET /nodes/ Content-Type=%q, want text/html", ct)
	}
}
