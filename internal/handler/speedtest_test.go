package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSpeedTestCoreStatusRoutes(t *testing.T) {
	h := NewSpeedTestHandler(nil)

	t.Run("core-status returns 200", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/admin/speedtest/core-status", nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("GET /api/admin/speedtest/core-status status = %d, want %d; body = %s", rec.Code, http.StatusOK, rec.Body.String())
		}
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if body["core"] != "sing-box" {
			t.Fatalf("core = %v, want sing-box", body["core"])
		}
	})

	t.Run("legacy mihomo-status returns 404", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/admin/speedtest/mihomo-status", nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusNotFound {
			t.Fatalf("GET /api/admin/speedtest/mihomo-status status = %d, want %d; body = %s", rec.Code, http.StatusNotFound, rec.Body.String())
		}
	})
}
