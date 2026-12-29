package main

import (
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
)

func TestParseAllowedOrigins(t *testing.T) {
	tests := []struct {
		name string
		raw  string
		want []string
	}{
		{
			name: "empty string defaults to wildcard",
			raw:  "",
			want: []string{"*"},
		},
		{
			name: "only commas and whitespace defaults to wildcard",
			raw:  " , ,  ",
			want: []string{"*"},
		},
		{
			name: "single origin trimmed",
			raw:  " https://example.com ",
			want: []string{"https://example.com"},
		},
		{
			name: "multiple origins trimmed and empty parts skipped",
			raw:  "https://a.example.com, , http://localhost:3000 ,https://b.example.com,",
			want: []string{"https://a.example.com", "http://localhost:3000", "https://b.example.com"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := parseAllowedOrigins(tt.raw)
			if !slices.Equal(got, tt.want) {
				t.Fatalf("parseAllowedOrigins(%q) = %v, want %v", tt.raw, got, tt.want)
			}
		})
	}
}

func TestWithSecurityHeaders(t *testing.T) {
	h := withSecurityHeaders(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))

	req := httptest.NewRequest(http.MethodGet, "/", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	want := map[string]string{
		"Referrer-Policy":        "no-referrer",
		"X-Content-Type-Options": "nosniff",
		"X-Frame-Options":        "SAMEORIGIN",
		"Permissions-Policy":     "camera=(), microphone=(), geolocation=()",
	}
	for k, v := range want {
		if got := rec.Header().Get(k); got != v {
			t.Errorf("header %s = %q, want %q", k, got, v)
		}
	}
}
