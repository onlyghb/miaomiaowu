package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/logger"
	"miaomiaowu/internal/storage"
)

func TestDebugEndpointsRequireAdmin(t *testing.T) {
	t.Chdir(t.TempDir())
	t.Cleanup(func() {
		logger.DisableDebug()
	})

	repo := relayTestRepo(t)
	ctx := context.Background()

	if err := repo.CreateUser(ctx, "admin", "", "", "hash", storage.RoleAdmin, ""); err != nil {
		t.Fatalf("create admin: %v", err)
	}
	if err := repo.CreateUser(ctx, "alice", "", "", "hash", storage.RoleUser, ""); err != nil {
		t.Fatalf("create non-admin user: %v", err)
	}

	tokenStore := auth.NewTokenStore(time.Hour)
	adminToken, _, err := tokenStore.IssueWithTTL("admin", time.Hour)
	if err != nil {
		t.Fatalf("issue admin token: %v", err)
	}
	userToken, _, err := tokenStore.IssueWithTTL("alice", time.Hour)
	if err != nil {
		t.Fatalf("issue user token: %v", err)
	}

	h := auth.RequireAdmin(tokenStore, auth.NewRepositoryAdapter(repo), NewDebugHandler(repo))

	doReq := func(method, path, token string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, nil)
		if token != "" {
			req.Header.Set(auth.AuthHeader, token)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	endpoints := []struct {
		name   string
		method string
		path   string
	}{
		{name: "status", method: http.MethodGet, path: "/api/user/debug/status"},
		{name: "enable", method: http.MethodPost, path: "/api/user/debug/enable"},
		{name: "disable", method: http.MethodPost, path: "/api/user/debug/disable"},
		{name: "tail", method: http.MethodGet, path: "/api/user/debug/tail?lines=50"},
		{name: "download", method: http.MethodGet, path: "/api/user/debug/download?file=log_test.txt"},
	}

	// 1. Unauthenticated requests must receive 401 Unauthorized on all five endpoints.
	for _, ep := range endpoints {
		t.Run("unauthenticated_"+ep.name, func(t *testing.T) {
			rec := doReq(ep.method, ep.path, "")
			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("expected 401 for unauthenticated %s %s, got %d: %s", ep.method, ep.path, rec.Code, rec.Body.String())
			}
		})
	}

	// 2. Non-admin requests must receive 403 Forbidden on all five endpoints and not mutate state.
	for _, ep := range endpoints {
		t.Run("non_admin_"+ep.name, func(t *testing.T) {
			rec := doReq(ep.method, ep.path, userToken)
			if rec.Code != http.StatusForbidden {
				t.Fatalf("expected 403 for non-admin %s %s, got %d: %s", ep.method, ep.path, rec.Code, rec.Body.String())
			}
		})
	}

	// Verify non-admin enable attempt did not enable global debug logging.
	rec := doReq(http.MethodGet, "/api/user/debug/status", adminToken)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for admin status, got %d: %s", rec.Code, rec.Body.String())
	}
	var statusResp struct {
		Enabled bool `json:"enabled"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &statusResp); err != nil {
		t.Fatalf("unmarshal initial status: %v", err)
	}
	if statusResp.Enabled {
		t.Fatalf("expected debug logging to remain disabled after non-admin enable attempt")
	}

	// 3. Admin can enable debug logging.
	rec = doReq(http.MethodPost, "/api/user/debug/enable", adminToken)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for admin enable, got %d: %s", rec.Code, rec.Body.String())
	}
	var enableResp struct {
		Status  string `json:"status"`
		LogPath string `json:"log_path"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &enableResp); err != nil {
		t.Fatalf("unmarshal enable response: %v", err)
	}
	if enableResp.Status != "enabled" || enableResp.LogPath == "" {
		t.Fatalf("unexpected enable response: %+v", enableResp)
	}

	// Admin status reflects enabled state.
	rec = doReq(http.MethodGet, "/api/user/debug/status", adminToken)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for admin status while enabled, got %d: %s", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &statusResp); err != nil {
		t.Fatalf("unmarshal enabled status: %v", err)
	}
	if !statusResp.Enabled {
		t.Fatalf("expected debug logging to be enabled for admin")
	}

	// Admin can tail live debug logs.
	rec = doReq(http.MethodGet, "/api/user/debug/tail?lines=50", adminToken)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for admin tail, got %d: %s", rec.Code, rec.Body.String())
	}
	var tailResp struct {
		Lines     string `json:"lines"`
		TotalSize int64  `json:"total_size"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &tailResp); err != nil {
		t.Fatalf("unmarshal tail response: %v", err)
	}
	if tailResp.TotalSize <= 0 || !strings.Contains(tailResp.Lines, "[Debug日志] 已开启") {
		t.Fatalf("expected tail response to contain debug log output, got %+v", tailResp)
	}

	// Non-admin is still blocked from tailing, disabling, or downloading the active admin log file.
	logFilename := filepath.Base(enableResp.LogPath)
	for _, ep := range []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/api/user/debug/tail?lines=50"},
		{http.MethodPost, "/api/user/debug/disable"},
		{http.MethodGet, "/api/user/debug/download?file=" + logFilename},
	} {
		rec = doReq(ep.method, ep.path, userToken)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("expected 403 for non-admin %s %s while debug enabled, got %d: %s", ep.method, ep.path, rec.Code, rec.Body.String())
		}
	}

	// Admin can disable debug logging and receive a download URL.
	rec = doReq(http.MethodPost, "/api/user/debug/disable", adminToken)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for admin disable, got %d: %s", rec.Code, rec.Body.String())
	}
	var disableResp struct {
		Status      string `json:"status"`
		DownloadURL string `json:"download_url"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &disableResp); err != nil {
		t.Fatalf("unmarshal disable response: %v", err)
	}
	if disableResp.Status != "disabled" || !strings.HasPrefix(disableResp.DownloadURL, "/api/user/debug/download?file=") {
		t.Fatalf("unexpected disable response: %+v", disableResp)
	}

	// Admin can download the generated debug log file.
	rec = doReq(http.MethodGet, disableResp.DownloadURL, adminToken)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 for admin download, got %d: %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "[Debug日志] 已开启") {
		t.Fatalf("expected downloaded debug log to contain log entry, got %q", rec.Body.String())
	}
}
