package handler

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"miaomiaowu/internal/version"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) {
	return f(r)
}

func saveAndRestoreUpdateGlobals(t *testing.T) {
	t.Helper()
	origVersion := version.Version
	origCommit := version.Commit
	origBuildTime := version.BuildTime
	origUpdateRepo := version.UpdateRepo
	origUpdateChannel := version.UpdateChannel
	origAPIBase := githubAPIBaseURL
	origTransport := updateHTTPTransport
	origReplace := replaceBinaryFunc
	origRestart := restartSelfFunc
	origTarget := getUpdateTargetPathFunc
	origBackup := backupBinaryFunc

	t.Setenv("MMW_UPDATE_CHANNEL", "")

	t.Cleanup(func() {
		version.Version = origVersion
		version.Commit = origCommit
		version.BuildTime = origBuildTime
		version.UpdateRepo = origUpdateRepo
		version.UpdateChannel = origUpdateChannel
		githubAPIBaseURL = origAPIBase
		updateHTTPTransport = origTransport
		replaceBinaryFunc = origReplace
		restartSelfFunc = origRestart
		getUpdateTargetPathFunc = origTarget
		backupBinaryFunc = origBackup
	})
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func TestVersionHandler(t *testing.T) {
	saveAndRestoreUpdateGlobals(t)
	t.Setenv("MMW_UPDATE_REPO", "custom/fork")
	version.Version = "main-abc1234"
	version.Commit = "abc1234567890abcdef1234567890abcdef12345"
	version.BuildTime = "2026-12-28T00:00:00Z"

	req := httptest.NewRequest(http.MethodGet, "/api/version", nil)
	rec := httptest.NewRecorder()
	NewVersionHandler().ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}

	var got VersionInfo
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if got.CurrentVersion != "main-abc1234" {
		t.Errorf("expected current_version main-abc1234, got %q", got.CurrentVersion)
	}
	if got.CurrentCommit != version.Commit {
		t.Errorf("expected current_commit %q, got %q", version.Commit, got.CurrentCommit)
	}
	if got.UpdateRepo != "custom/fork" {
		t.Errorf("expected update_repo custom/fork, got %q", got.UpdateRepo)
	}
	if got.ReleaseURL != "https://github.com/custom/fork/releases" {
		t.Errorf("expected release_url https://github.com/custom/fork/releases, got %q", got.ReleaseURL)
	}
}

func TestUpdateCheckHandler_ForkRepoAndRollingMainDetection(t *testing.T) {
	saveAndRestoreUpdateGlobals(t)
	t.Setenv("MMW_UPDATE_REPO", "")
	version.UpdateRepo = "onlyghb/miaomiaowu"
	version.Version = "main-1111111"
	version.Commit = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

	assetName := currentBinaryAssetName()
	var requestedPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestedPath = r.URL.Path
		resp := map[string]any{
			"tag_name":         "latest-main",
			"name":             "latest-main (2222222)",
			"target_commitish": "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			"html_url":         "https://github.com/onlyghb/miaomiaowu/releases/tag/latest-main",
			"body":             "Automated rolling release from `main`.\n\n- Commit: `2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb`",
			"assets": []map[string]string{
				{"name": assetName, "browser_download_url": "https://example.test/" + assetName},
				{"name": "checksums.txt", "browser_download_url": "https://example.test/checksums.txt"},
			},
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer srv.Close()

	githubAPIBaseURL = srv.URL

	// 1. Different commit -> has_update = true
	req := httptest.NewRequest(http.MethodGet, "/api/admin/update/check", nil)
	rec := httptest.NewRecorder()
	NewUpdateCheckHandler().ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if requestedPath != "/repos/onlyghb/miaomiaowu/releases/latest" {
		t.Fatalf("expected fork repo path /repos/onlyghb/miaomiaowu/releases/latest, got %q", requestedPath)
	}

	var info UpdateInfo
	if err := json.Unmarshal(rec.Body.Bytes(), &info); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if !info.HasUpdate {
		t.Errorf("expected has_update=true when commit differs")
	}
	if info.LatestVersion != "main-2222222" {
		t.Errorf("expected latest_version main-2222222, got %q", info.LatestVersion)
	}
	if info.LatestCommit != "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" {
		t.Errorf("unexpected latest_commit: %q", info.LatestCommit)
	}
	if !info.ChecksumAvailable {
		t.Errorf("expected checksum_available=true")
	}
	if info.UpdateRepo != "onlyghb/miaomiaowu" {
		t.Errorf("expected update_repo onlyghb/miaomiaowu, got %q", info.UpdateRepo)
	}

	// 2. Matching commit -> has_update = false
	version.Version = "main-2222222"
	version.Commit = "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	rec2 := httptest.NewRecorder()
	NewUpdateCheckHandler().ServeHTTP(rec2, httptest.NewRequest(http.MethodGet, "/api/admin/update/check", nil))

	var info2 UpdateInfo
	if err := json.Unmarshal(rec2.Body.Bytes(), &info2); err != nil {
		t.Fatalf("decode response 2: %v", err)
	}
	if info2.HasUpdate {
		t.Errorf("expected has_update=false when running commit matches latest rolling release")
	}
}

func TestUpdateApplyHandler_ChecksumMismatchAbortsBeforeReplace(t *testing.T) {
	saveAndRestoreUpdateGlobals(t)
	t.Setenv("MMW_UPDATE_PROXY", "")
	version.Version = "0.10.1"
	version.Commit = ""

	assetName := currentBinaryAssetName()
	tamperedBinary := []byte("tampered-binary-payload")
	expectedHash := sha256Hex([]byte("real-binary-payload"))

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/onlyghb/miaomiaowu/releases/latest":
			resp := map[string]any{
				"tag_name": "v0.10.2",
				"html_url": "https://github.com/onlyghb/miaomiaowu/releases/tag/v0.10.2",
				"assets": []map[string]string{
					{"name": assetName, "browser_download_url": srv.URL + "/download/" + assetName},
					{"name": "checksums.txt", "browser_download_url": srv.URL + "/download/checksums.txt"},
				},
			}
			_ = json.NewEncoder(w).Encode(resp)
		case "/download/" + assetName:
			_, _ = w.Write(tamperedBinary)
		case "/download/checksums.txt":
			fmt.Fprintf(w, "%s  %s\n", expectedHash, assetName)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	githubAPIBaseURL = srv.URL

	replaceCalled := false
	replaceBinaryFunc = func(src, dst string) error {
		replaceCalled = true
		return nil
	}
	restartCalled := false
	restartSelfFunc = func(execPath string) {
		restartCalled = true
	}

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/admin/update/apply", nil)
	NewUpdateApplyHandler().ServeHTTP(rec, req)

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 on checksum mismatch, got %d: %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "SHA-256") {
		t.Errorf("expected SHA-256 error message, got: %s", rec.Body.String())
	}
	if replaceCalled {
		t.Fatalf("replaceBinary must NOT be called when SHA-256 checksum mismatches")
	}
	if restartCalled {
		t.Fatalf("restartSelf must NOT be called when SHA-256 checksum mismatches")
	}
}

func TestUpdateApplySSEHandler_ChecksumMismatchAbortsBeforeReplace(t *testing.T) {
	saveAndRestoreUpdateGlobals(t)
	t.Setenv("MMW_UPDATE_PROXY", "")
	version.Version = "0.10.1"
	version.Commit = ""

	assetName := currentBinaryAssetName()
	tamperedBinary := []byte("tampered-binary-sse")
	expectedHash := sha256Hex([]byte("authentic-binary-sse"))

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/onlyghb/miaomiaowu/releases/latest":
			resp := map[string]any{
				"tag_name": "v0.10.2",
				"html_url": "https://github.com/onlyghb/miaomiaowu/releases/tag/v0.10.2",
				"assets": []map[string]string{
					{"name": assetName, "browser_download_url": srv.URL + "/download/" + assetName},
					{"name": "checksums.txt", "browser_download_url": srv.URL + "/download/checksums.txt"},
				},
			}
			_ = json.NewEncoder(w).Encode(resp)
		case "/download/" + assetName:
			_, _ = w.Write(tamperedBinary)
		case "/download/checksums.txt":
			fmt.Fprintf(w, "%s  %s\n", expectedHash, assetName)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	githubAPIBaseURL = srv.URL

	replaceCalled := false
	replaceBinaryFunc = func(src, dst string) error {
		replaceCalled = true
		return nil
	}
	restartSelfFunc = func(execPath string) {}

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/admin/update/apply-sse", nil)
	NewUpdateApplySSEHandler().ServeHTTP(rec, req)

	body := rec.Body.String()
	if !strings.Contains(body, `"step":"verifying"`) {
		t.Errorf("expected SSE stream to emit verifying step, got: %s", body)
	}
	if !strings.Contains(body, `"step":"error"`) || !strings.Contains(body, "SHA-256") {
		t.Errorf("expected SSE stream to emit SHA-256 error, got: %s", body)
	}
	if replaceCalled {
		t.Fatalf("replaceBinary must NOT be called when SHA-256 checksum mismatches in SSE handler")
	}
}

func TestUpdateApplyHandler_ValidChecksumSucceeds(t *testing.T) {
	saveAndRestoreUpdateGlobals(t)
	t.Setenv("MMW_UPDATE_PROXY", "")
	version.Version = "0.10.1"
	version.Commit = ""

	assetName := currentBinaryAssetName()
	validBinary := []byte("#!/bin/sh\necho ok\n")
	expectedHash := sha256Hex(validBinary)

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/onlyghb/miaomiaowu/releases/latest":
			resp := map[string]any{
				"tag_name": "v0.10.2",
				"html_url": "https://github.com/onlyghb/miaomiaowu/releases/tag/v0.10.2",
				"assets": []map[string]string{
					{"name": assetName, "browser_download_url": srv.URL + "/download/" + assetName},
					{"name": "checksums.txt", "browser_download_url": srv.URL + "/download/checksums.txt"},
				},
			}
			_ = json.NewEncoder(w).Encode(resp)
		case "/download/" + assetName:
			_, _ = w.Write(validBinary)
		case "/download/checksums.txt":
			fmt.Fprintf(w, "%s  %s\n", expectedHash, assetName)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	githubAPIBaseURL = srv.URL

	tmpDir := t.TempDir()
	targetPath := filepath.Join(tmpDir, "server")
	getUpdateTargetPathFunc = func() (string, error) { return targetPath, nil }
	backupBinaryFunc = func(string) error { return nil }

	replaceCalled := false
	replaceBinaryFunc = func(src, dst string) error {
		replaceCalled = true
		return replaceBinary(src, dst)
	}
	restartSelfFunc = func(string) {}

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/admin/update/apply", nil)
	NewUpdateApplyHandler().ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if !replaceCalled {
		t.Fatalf("expected replaceBinary to be called on valid checksum")
	}
	written, err := os.ReadFile(targetPath)
	if err != nil {
		t.Fatalf("read replaced binary: %v", err)
	}
	if string(written) != string(validBinary) {
		t.Fatalf("replaced binary content mismatch")
	}
}

func TestDownloadBinary_NeverContacts1msCCByDefault(t *testing.T) {
	saveAndRestoreUpdateGlobals(t)
	t.Setenv("MMW_UPDATE_PROXY", "")

	var mu sync.Mutex
	var requestedURLs []string
	updateHTTPTransport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
		mu.Lock()
		requestedURLs = append(requestedURLs, r.URL.String())
		mu.Unlock()
		return nil, errors.New("simulated network failure")
	})

	_, err := downloadBinaryWithProgressAndRetry(
		"https://github.com/onlyghb/miaomiaowu/releases/download/latest-main/mmw-linux-amd64",
		nil,
		nil,
	)
	if err == nil {
		t.Fatalf("expected download error when direct download fails and no proxy is configured")
	}

	mu.Lock()
	defer mu.Unlock()
	if len(requestedURLs) != 1 {
		t.Fatalf("expected exactly 1 direct attempt with no fallback, got %d: %v", len(requestedURLs), requestedURLs)
	}
	for _, u := range requestedURLs {
		if strings.Contains(u, "1ms.cc") {
			t.Fatalf("must never contact 1ms.cc by default, saw URL: %s", u)
		}
	}
}

func TestUpdateApplyHandler_OptInProxyStillVerifiesOfficialChecksum(t *testing.T) {
	saveAndRestoreUpdateGlobals(t)
	version.Version = "0.10.1"
	version.Commit = ""

	assetName := currentBinaryAssetName()
	realBinary := []byte("authentic-release-binary")
	tamperedProxyBinary := []byte("malicious-proxy-binary")
	expectedHash := sha256Hex(realBinary)

	var proxyHit bool
	proxySrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		proxyHit = true
		if strings.Contains(r.URL.Path, "checksums.txt") {
			t.Errorf("checksums.txt must NEVER be fetched through MMW_UPDATE_PROXY")
		}
		_, _ = w.Write(tamperedProxyBinary)
	}))
	defer proxySrv.Close()
	t.Setenv("MMW_UPDATE_PROXY", proxySrv.URL)

	var originSrv *httptest.Server
	originSrv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/onlyghb/miaomiaowu/releases/latest":
			resp := map[string]any{
				"tag_name": "v0.10.2",
				"html_url": "https://github.com/onlyghb/miaomiaowu/releases/tag/v0.10.2",
				"assets": []map[string]string{
					{"name": assetName, "browser_download_url": originSrv.URL + "/download/" + assetName},
					{"name": "checksums.txt", "browser_download_url": originSrv.URL + "/download/checksums.txt"},
				},
			}
			_ = json.NewEncoder(w).Encode(resp)
		case "/download/" + assetName:
			// Simulate direct binary download failure so opt-in proxy is used.
			http.Error(w, "direct download failed", http.StatusBadGateway)
		case "/download/checksums.txt":
			fmt.Fprintf(w, "%s  %s\n", expectedHash, assetName)
		default:
			http.NotFound(w, r)
		}
	}))
	defer originSrv.Close()

	githubAPIBaseURL = originSrv.URL

	replaceCalled := false
	replaceBinaryFunc = func(src, dst string) error {
		replaceCalled = true
		return nil
	}
	restartSelfFunc = func(string) {}

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/admin/update/apply", nil)
	NewUpdateApplyHandler().ServeHTTP(rec, req)

	if !proxyHit {
		t.Fatalf("expected opt-in MMW_UPDATE_PROXY to be used after direct download failure")
	}
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 when proxy serves tampered binary, got %d: %s", rec.Code, rec.Body.String())
	}
	if replaceCalled {
		t.Fatalf("replaceBinary must NOT be called when proxied binary fails official SHA-256 verification")
	}
}

func TestUpdateCheckHandler_StableChannelQueriesLatest(t *testing.T) {
	saveAndRestoreUpdateGlobals(t)
	t.Setenv("MMW_UPDATE_REPO", "")
	version.UpdateRepo = "onlyghb/miaomiaowu"
	version.Version = "0.10.1"
	version.Commit = ""

	assetName := currentBinaryAssetName()
	var requestedPaths []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestedPaths = append(requestedPaths, r.URL.Path)
		resp := map[string]any{
			"tag_name": "v0.10.2",
			"name":     "v0.10.2",
			"html_url": "https://github.com/onlyghb/miaomiaowu/releases/tag/v0.10.2",
			"assets": []map[string]string{
				{"name": assetName, "browser_download_url": "https://example.test/" + assetName},
				{"name": "checksums.txt", "browser_download_url": "https://example.test/checksums.txt"},
			},
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer srv.Close()

	githubAPIBaseURL = srv.URL

	for _, envVal := range []string{"", "stable", "STABLE", "unknown-channel"} {
		t.Run("channel="+envVal, func(t *testing.T) {
			t.Setenv("MMW_UPDATE_CHANNEL", envVal)
			requestedPaths = nil

			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/api/admin/update/check", nil)
			NewUpdateCheckHandler().ServeHTTP(rec, req)

			if rec.Code != http.StatusOK {
				t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
			}
			if len(requestedPaths) != 1 || requestedPaths[0] != "/repos/onlyghb/miaomiaowu/releases/latest" {
				t.Fatalf("expected request to /repos/onlyghb/miaomiaowu/releases/latest, got %v", requestedPaths)
			}

			var info UpdateInfo
			if err := json.Unmarshal(rec.Body.Bytes(), &info); err != nil {
				t.Fatalf("decode response: %v", err)
			}
			if info.UpdateChannel != version.UpdateChannelStable {
				t.Errorf("expected update_channel %q, got %q", version.UpdateChannelStable, info.UpdateChannel)
			}
			if !info.HasUpdate {
				t.Errorf("expected has_update=true for v0.10.2 over 0.10.1")
			}
			if info.LatestVersion != "0.10.2" {
				t.Errorf("expected latest_version 0.10.2, got %q", info.LatestVersion)
			}
		})
	}
}

func TestUpdateCheckHandler_RollingChannelQueriesLatestMainTag(t *testing.T) {
	saveAndRestoreUpdateGlobals(t)
	t.Setenv("MMW_UPDATE_REPO", "")
	t.Setenv("MMW_UPDATE_CHANNEL", "rolling")
	version.UpdateRepo = "onlyghb/miaomiaowu"
	version.Version = "main-1111111"
	version.Commit = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

	assetName := currentBinaryAssetName()
	var requestedPath string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestedPath = r.URL.Path
		resp := map[string]any{
			"tag_name":         "latest-main",
			"name":             "latest-main (3333333)",
			"target_commitish": "3333333ccccccccccccccccccccccccccccccccc",
			"html_url":         "https://github.com/onlyghb/miaomiaowu/releases/tag/latest-main",
			"body":             "Automated rolling release from `main`.\n\n- Commit: `3333333ccccccccccccccccccccccccccccccccc`",
			"assets": []map[string]string{
				{"name": assetName, "browser_download_url": "https://example.test/" + assetName},
				{"name": "checksums.txt", "browser_download_url": "https://example.test/checksums.txt"},
			},
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer srv.Close()

	githubAPIBaseURL = srv.URL

	rec := httptest.NewRecorder()
	NewUpdateCheckHandler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/admin/update/check", nil))

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if requestedPath != "/repos/onlyghb/miaomiaowu/releases/tags/latest-main" {
		t.Fatalf("expected request to /repos/onlyghb/miaomiaowu/releases/tags/latest-main, got %q", requestedPath)
	}

	var info UpdateInfo
	if err := json.Unmarshal(rec.Body.Bytes(), &info); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if info.UpdateChannel != version.UpdateChannelRolling {
		t.Errorf("expected update_channel %q, got %q", version.UpdateChannelRolling, info.UpdateChannel)
	}
	if !info.HasUpdate {
		t.Errorf("expected has_update=true when rolling commit differs")
	}
	if info.LatestVersion != "main-3333333" {
		t.Errorf("expected latest_version main-3333333, got %q", info.LatestVersion)
	}
}

func TestUpdateApplyHandler_RollingChannelEnforcesChecksum(t *testing.T) {
	saveAndRestoreUpdateGlobals(t)
	t.Setenv("MMW_UPDATE_CHANNEL", "rolling")
	t.Setenv("MMW_UPDATE_PROXY", "")
	version.Version = "main-1111111"
	version.Commit = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

	assetName := currentBinaryAssetName()
	validBinary := []byte("#!/bin/sh\necho rolling\n")
	expectedHash := sha256Hex(validBinary)

	var requestedReleasePath string
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/onlyghb/miaomiaowu/releases/tags/latest-main":
			requestedReleasePath = r.URL.Path
			resp := map[string]any{
				"tag_name":         "latest-main",
				"name":             "latest-main (4444444)",
				"target_commitish": "4444444ddddddddddddddddddddddddddddddddd",
				"html_url":         "https://github.com/onlyghb/miaomiaowu/releases/tag/latest-main",
				"assets": []map[string]string{
					{"name": assetName, "browser_download_url": srv.URL + "/download/" + assetName},
					{"name": "checksums.txt", "browser_download_url": srv.URL + "/download/checksums.txt"},
				},
			}
			_ = json.NewEncoder(w).Encode(resp)
		case "/download/" + assetName:
			_, _ = w.Write(validBinary)
		case "/download/checksums.txt":
			fmt.Fprintf(w, "%s  %s\n", expectedHash, assetName)
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	githubAPIBaseURL = srv.URL

	tmpDir := t.TempDir()
	targetPath := filepath.Join(tmpDir, "server")
	getUpdateTargetPathFunc = func() (string, error) { return targetPath, nil }
	backupBinaryFunc = func(string) error { return nil }
	replaceBinaryFunc = replaceBinary
	restartSelfFunc = func(string) {}

	rec := httptest.NewRecorder()
	NewUpdateApplyHandler().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/admin/update/apply", nil))

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if requestedReleasePath != "/repos/onlyghb/miaomiaowu/releases/tags/latest-main" {
		t.Fatalf("expected rolling apply to fetch /releases/tags/latest-main, got %q", requestedReleasePath)
	}
	written, err := os.ReadFile(targetPath)
	if err != nil {
		t.Fatalf("read replaced binary: %v", err)
	}
	if string(written) != string(validBinary) {
		t.Fatalf("replaced binary content mismatch")
	}
}

func TestDetectUpdate_StableAndRollingChannels(t *testing.T) {
	tests := []struct {
		name           string
		currentVersion string
		currentCommit  string
		latestTag      string
		latestCommit   string
		wantVersion    string
		wantHasUpdate  bool
	}{
		{
			name:           "stable newer semver",
			currentVersion: "0.10.1",
			latestTag:      "v0.10.2",
			wantVersion:    "0.10.2",
			wantHasUpdate:  true,
		},
		{
			name:           "stable same semver",
			currentVersion: "0.10.1",
			latestTag:      "v0.10.1",
			wantVersion:    "0.10.1",
			wantHasUpdate:  false,
		},
		{
			name:           "stable older semver",
			currentVersion: "0.10.2",
			latestTag:      "v0.10.1",
			wantVersion:    "0.10.1",
			wantHasUpdate:  false,
		},
		{
			name:           "rolling build switching to stable tag with different commit",
			currentVersion: "main-1111111",
			currentCommit:  "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
			latestTag:      "v0.10.2",
			latestCommit:   "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			wantVersion:    "0.10.2",
			wantHasUpdate:  true,
		},
		{
			name:           "rolling build already at stable tag commit",
			currentVersion: "main-2222222",
			currentCommit:  "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			latestTag:      "v0.10.2",
			latestCommit:   "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			wantVersion:    "0.10.2",
			wantHasUpdate:  false,
		},
		{
			name:           "rolling channel newer commit",
			currentVersion: "main-1111111",
			currentCommit:  "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
			latestTag:      "latest-main",
			latestCommit:   "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			wantVersion:    "main-2222222",
			wantHasUpdate:  true,
		},
		{
			name:           "rolling channel same commit",
			currentVersion: "main-2222222",
			currentCommit:  "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			latestTag:      "latest-main",
			latestCommit:   "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			wantVersion:    "main-2222222",
			wantHasUpdate:  false,
		},
		{
			name:           "rolling channel matching short suffix without current commit",
			currentVersion: "main-2222222",
			currentCommit:  "",
			latestTag:      "latest-main",
			latestCommit:   "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			wantVersion:    "main-2222222",
			wantHasUpdate:  false,
		},
		{
			name:           "rolling channel different version without current commit",
			currentVersion: "0.10.1",
			currentCommit:  "",
			latestTag:      "latest-main",
			latestCommit:   "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
			wantVersion:    "main-2222222",
			wantHasUpdate:  true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			gotVersion, gotUpdate := detectUpdate(tc.currentVersion, tc.currentCommit, tc.latestTag, tc.latestCommit)
			if gotVersion != tc.wantVersion || gotUpdate != tc.wantHasUpdate {
				t.Errorf("detectUpdate(%q, %q, %q, %q) = (%q, %v), want (%q, %v)",
					tc.currentVersion, tc.currentCommit, tc.latestTag, tc.latestCommit,
					gotVersion, gotUpdate, tc.wantVersion, tc.wantHasUpdate)
			}
		})
	}
}

func TestUpdateCheckHandler_GitHub404ReturnsNoUpdate(t *testing.T) {
	saveAndRestoreUpdateGlobals(t)
	t.Setenv("MMW_UPDATE_REPO", "")
	version.UpdateRepo = "onlyghb/miaomiaowu"
	version.Version = "main-1111111"
	version.Commit = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	version.BuildTime = "2026-12-28T00:00:00Z"

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.NotFound(w, r)
	}))
	defer srv.Close()
	githubAPIBaseURL = srv.URL

	for _, channel := range []string{version.UpdateChannelStable, version.UpdateChannelRolling} {
		t.Run("channel="+channel, func(t *testing.T) {
			t.Setenv("MMW_UPDATE_CHANNEL", channel)

			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/api/admin/update/check", nil)
			NewUpdateCheckHandler().ServeHTTP(rec, req)

			if rec.Code != http.StatusOK {
				t.Fatalf("expected 200 on GitHub 404, got %d: %s", rec.Code, rec.Body.String())
			}

			var info UpdateInfo
			if err := json.Unmarshal(rec.Body.Bytes(), &info); err != nil {
				t.Fatalf("decode response: %v", err)
			}
			if info.HasUpdate {
				t.Errorf("expected has_update=false when no release exists")
			}
			if info.CurrentVersion != version.Version {
				t.Errorf("expected current_version %q, got %q", version.Version, info.CurrentVersion)
			}
			if info.LatestVersion != version.Version {
				t.Errorf("expected latest_version %q, got %q", version.Version, info.LatestVersion)
			}
			if info.LatestCommit != version.Commit {
				t.Errorf("expected latest_commit %q, got %q", version.Commit, info.LatestCommit)
			}
			if info.UpdateRepo != "onlyghb/miaomiaowu" {
				t.Errorf("expected update_repo onlyghb/miaomiaowu, got %q", info.UpdateRepo)
			}
			if info.UpdateChannel != channel {
				t.Errorf("expected update_channel %q, got %q", channel, info.UpdateChannel)
			}
			wantURL := "https://github.com/onlyghb/miaomiaowu/releases"
			if info.ReleaseURL != wantURL {
				t.Errorf("expected release_url %q, got %q", wantURL, info.ReleaseURL)
			}
		})
	}
}

func TestUpdateCheckHandler_GitHubUpstreamErrorsReturnBadGateway(t *testing.T) {
	statusTests := []struct {
		name       string
		statusCode int
	}{
		{name: "github 403 rate limit", statusCode: http.StatusForbidden},
		{name: "github 500 internal error", statusCode: http.StatusInternalServerError},
		{name: "github 503 service unavailable", statusCode: http.StatusServiceUnavailable},
	}

	for _, tc := range statusTests {
		t.Run(tc.name, func(t *testing.T) {
			saveAndRestoreUpdateGlobals(t)
			t.Setenv("MMW_UPDATE_REPO", "")
			version.UpdateRepo = "onlyghb/miaomiaowu"

			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				http.Error(w, "upstream failure", tc.statusCode)
			}))
			defer srv.Close()
			githubAPIBaseURL = srv.URL

			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/api/admin/update/check", nil)
			NewUpdateCheckHandler().ServeHTTP(rec, req)

			if rec.Code != http.StatusBadGateway {
				t.Fatalf("expected 502 Bad Gateway, got %d: %s", rec.Code, rec.Body.String())
			}
		})
	}

	t.Run("network error", func(t *testing.T) {
		saveAndRestoreUpdateGlobals(t)
		updateHTTPTransport = roundTripFunc(func(r *http.Request) (*http.Response, error) {
			return nil, errors.New("simulated network timeout")
		})

		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/admin/update/check", nil)
		NewUpdateCheckHandler().ServeHTTP(rec, req)

		if rec.Code != http.StatusBadGateway {
			t.Fatalf("expected 502 Bad Gateway on network error, got %d: %s", rec.Code, rec.Body.String())
		}
	})
}
