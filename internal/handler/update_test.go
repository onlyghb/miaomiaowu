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
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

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
	version.UpdateRepo = "onlyghb/pandahouse"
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
			"html_url":         "https://github.com/onlyghb/pandahouse/releases/tag/latest-main",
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
	if requestedPath != "/repos/onlyghb/pandahouse/releases/latest" {
		t.Fatalf("expected fork repo path /repos/onlyghb/pandahouse/releases/latest, got %q", requestedPath)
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
	if info.UpdateRepo != "onlyghb/pandahouse" {
		t.Errorf("expected update_repo onlyghb/pandahouse, got %q", info.UpdateRepo)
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
		case "/repos/onlyghb/pandahouse/releases/latest":
			resp := map[string]any{
				"tag_name": "v0.10.2",
				"html_url": "https://github.com/onlyghb/pandahouse/releases/tag/v0.10.2",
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
		case "/repos/onlyghb/pandahouse/releases/latest":
			resp := map[string]any{
				"tag_name": "v0.10.2",
				"html_url": "https://github.com/onlyghb/pandahouse/releases/tag/v0.10.2",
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
		case "/repos/onlyghb/pandahouse/releases/latest":
			resp := map[string]any{
				"tag_name": "v0.10.2",
				"html_url": "https://github.com/onlyghb/pandahouse/releases/tag/v0.10.2",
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
		"https://github.com/onlyghb/pandahouse/releases/download/latest-main/mmw-linux-amd64",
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
		case "/repos/onlyghb/pandahouse/releases/latest":
			resp := map[string]any{
				"tag_name": "v0.10.2",
				"html_url": "https://github.com/onlyghb/pandahouse/releases/tag/v0.10.2",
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
	version.UpdateRepo = "onlyghb/pandahouse"
	version.Version = "0.10.1"
	version.Commit = ""

	assetName := currentBinaryAssetName()
	var requestedPaths []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestedPaths = append(requestedPaths, r.URL.Path)
		resp := map[string]any{
			"tag_name": "v0.10.2",
			"name":     "v0.10.2",
			"html_url": "https://github.com/onlyghb/pandahouse/releases/tag/v0.10.2",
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
			if len(requestedPaths) != 1 || requestedPaths[0] != "/repos/onlyghb/pandahouse/releases/latest" {
				t.Fatalf("expected request to /repos/onlyghb/pandahouse/releases/latest, got %v", requestedPaths)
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
	version.UpdateRepo = "onlyghb/pandahouse"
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
			"html_url":         "https://github.com/onlyghb/pandahouse/releases/tag/latest-main",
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
	if requestedPath != "/repos/onlyghb/pandahouse/releases/tags/latest-main" {
		t.Fatalf("expected request to /repos/onlyghb/pandahouse/releases/tags/latest-main, got %q", requestedPath)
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
		case "/repos/onlyghb/pandahouse/releases/tags/latest-main":
			requestedReleasePath = r.URL.Path
			resp := map[string]any{
				"tag_name":         "latest-main",
				"name":             "latest-main (4444444)",
				"target_commitish": "4444444ddddddddddddddddddddddddddddddddd",
				"html_url":         "https://github.com/onlyghb/pandahouse/releases/tag/latest-main",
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
	if requestedReleasePath != "/repos/onlyghb/pandahouse/releases/tags/latest-main" {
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
	version.UpdateRepo = "onlyghb/pandahouse"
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
			if info.UpdateRepo != "onlyghb/pandahouse" {
				t.Errorf("expected update_repo onlyghb/pandahouse, got %q", info.UpdateRepo)
			}
			if info.UpdateChannel != channel {
				t.Errorf("expected update_channel %q, got %q", channel, info.UpdateChannel)
			}
			wantURL := "https://github.com/onlyghb/pandahouse/releases"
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
			version.UpdateRepo = "onlyghb/pandahouse"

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

func parseSSEProgressEvents(t *testing.T, body string) []UpdateProgress {
	t.Helper()
	var events []UpdateProgress
	for line := range strings.SplitSeq(body, "\n") {
		line = strings.TrimSpace(line)
		if !strings.HasPrefix(line, "data: ") {
			continue
		}
		payload := strings.TrimPrefix(line, "data: ")
		var ev UpdateProgress
		if err := json.Unmarshal([]byte(payload), &ev); err != nil {
			t.Fatalf("unmarshal SSE payload %q: %v", payload, err)
		}
		events = append(events, ev)
	}
	return events
}

func TestUpdateApplySSEHandler_ValidChecksumSucceeds(t *testing.T) {
	saveAndRestoreUpdateGlobals(t)
	t.Setenv("MMW_UPDATE_PROXY", "")
	version.Version = "0.10.1"
	version.Commit = ""

	assetName := currentBinaryAssetName()
	validBinary := []byte("#!/bin/sh\necho sse-ok\n")
	expectedHash := sha256Hex(validBinary)

	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/repos/onlyghb/pandahouse/releases/latest":
			resp := map[string]any{
				"tag_name": "v0.10.2",
				"html_url": "https://github.com/onlyghb/pandahouse/releases/tag/v0.10.2",
				"assets": []map[string]string{
					{"name": assetName, "browser_download_url": srv.URL + "/download/" + assetName},
					{"name": "checksums.txt", "browser_download_url": srv.URL + "/download/checksums.txt"},
				},
			}
			_ = json.NewEncoder(w).Encode(resp)
		case "/download/" + assetName:
			w.Header().Set("Content-Length", fmt.Sprintf("%d", len(validBinary)))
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
	backupCalled := false
	backupBinaryFunc = func(path string) error {
		backupCalled = true
		return nil
	}
	replaceCalled := false
	replaceBinaryFunc = func(src, dst string) error {
		replaceCalled = true
		return replaceBinary(src, dst)
	}
	restartCh := make(chan string, 1)
	restartSelfFunc = func(execPath string) {
		restartCh <- execPath
	}

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/admin/update/apply-sse", nil)
	NewUpdateApplySSEHandler().ServeHTTP(rec, req)

	if got := rec.Header().Get("Content-Type"); got != "text/event-stream" {
		t.Errorf("expected Content-Type text/event-stream, got %q", got)
	}
	if got := rec.Header().Get("Cache-Control"); got != "no-cache" {
		t.Errorf("expected Cache-Control no-cache, got %q", got)
	}
	if got := rec.Header().Get("Connection"); got != "keep-alive" {
		t.Errorf("expected Connection keep-alive, got %q", got)
	}
	if got := rec.Header().Get("X-Accel-Buffering"); got != "no" {
		t.Errorf("expected X-Accel-Buffering no, got %q", got)
	}

	events := parseSSEProgressEvents(t, rec.Body.String())
	if len(events) == 0 {
		t.Fatalf("expected SSE progress events, got empty body: %q", rec.Body.String())
	}

	// Verify exact step progression (collapsing consecutive downloading events).
	var stepOrder []string
	for _, ev := range events {
		if ev.Step == "error" {
			t.Fatalf("unexpected error SSE event: %+v", ev)
		}
		if len(stepOrder) == 0 || stepOrder[len(stepOrder)-1] != ev.Step {
			stepOrder = append(stepOrder, ev.Step)
		}
	}
	wantSteps := []string{"checking", "downloading", "verifying", "backing_up", "replacing", "restarting", "done"}
	if len(stepOrder) != len(wantSteps) {
		t.Fatalf("unexpected SSE step sequence: got %v, want %v (events=%+v)", stepOrder, wantSteps, events)
	}
	for i := range wantSteps {
		if stepOrder[i] != wantSteps[i] {
			t.Fatalf("step[%d] = %q, want %q (sequence=%v)", i, stepOrder[i], wantSteps[i], stepOrder)
		}
	}

	lastEvent := events[len(events)-1]
	if lastEvent.Step != "done" || lastEvent.Progress != 100 || lastEvent.Message != "更新完成" {
		t.Errorf("unexpected final SSE event: %+v", lastEvent)
	}
	if !backupCalled {
		t.Errorf("expected backupBinaryFunc to be called")
	}
	if !replaceCalled {
		t.Fatalf("expected replaceBinaryFunc to be called")
	}

	written, err := os.ReadFile(targetPath)
	if err != nil {
		t.Fatalf("read replaced binary: %v", err)
	}
	if string(written) != string(validBinary) {
		t.Fatalf("replaced binary content mismatch: got %q, want %q", string(written), string(validBinary))
	}

	if runtime.GOOS != "windows" {
		info, err := os.Stat(targetPath)
		if err != nil {
			t.Fatalf("stat replaced binary: %v", err)
		}
		if perm := info.Mode().Perm(); perm != 0755 {
			t.Errorf("expected binary permissions 0755, got %04o", perm)
		}
	}

	select {
	case gotPath := <-restartCh:
		if gotPath != targetPath {
			t.Errorf("expected restartSelfFunc(%q), got %q", targetPath, gotPath)
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for scheduleSelfRestart to invoke restartSelfFunc")
	}
}

func TestUpdateApplyHandlers_AlreadyUpToDate(t *testing.T) {
	saveAndRestoreUpdateGlobals(t)
	t.Setenv("MMW_UPDATE_PROXY", "")
	version.Version = "0.10.2"
	version.Commit = ""

	assetName := currentBinaryAssetName()
	var srv *httptest.Server
	srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/repos/onlyghb/pandahouse/releases/latest" {
			http.NotFound(w, r)
			return
		}
		resp := map[string]any{
			"tag_name": "v0.10.2",
			"html_url": "https://github.com/onlyghb/pandahouse/releases/tag/v0.10.2",
			"assets": []map[string]string{
				{"name": assetName, "browser_download_url": srv.URL + "/download/" + assetName},
				{"name": "checksums.txt", "browser_download_url": srv.URL + "/download/checksums.txt"},
			},
		}
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer srv.Close()
	githubAPIBaseURL = srv.URL

	replaceCalled := false
	replaceBinaryFunc = func(src, dst string) error {
		replaceCalled = true
		return nil
	}
	restartCalled := false
	restartSelfFunc = func(string) {
		restartCalled = true
	}

	t.Run("JSON endpoint returns 400", func(t *testing.T) {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/admin/update/apply", nil)
		NewUpdateApplyHandler().ServeHTTP(rec, req)

		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400, got %d: %s", rec.Code, rec.Body.String())
		}
		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("decode error response: %v", err)
		}
		if body["error"] != "已是最新版本" {
			t.Errorf("expected error %q, got %q", "已是最新版本", body["error"])
		}
	})

	t.Run("SSE endpoint emits error event", func(t *testing.T) {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/admin/update/apply-sse", nil)
		NewUpdateApplySSEHandler().ServeHTTP(rec, req)

		events := parseSSEProgressEvents(t, rec.Body.String())
		if len(events) != 2 {
			t.Fatalf("expected 2 SSE events (checking, error), got %d: %+v", len(events), events)
		}
		if events[0].Step != "checking" {
			t.Errorf("expected first event step checking, got %+v", events[0])
		}
		if events[1].Step != "error" || events[1].Message != "已是最新版本" {
			t.Errorf("expected second event error with %q, got %+v", "已是最新版本", events[1])
		}
	})

	if replaceCalled {
		t.Errorf("replaceBinary must NOT be called when already up to date")
	}
	if restartCalled {
		t.Errorf("restartSelf must NOT be called when already up to date")
	}
}

func TestUpdateApplyHandlers_MissingAssetURLGuards(t *testing.T) {
	assetName := currentBinaryAssetName()

	tests := []struct {
		name        string
		assets      func(baseURL string) []map[string]string
		wantMessage string
	}{
		{
			name: "missing download URL",
			assets: func(baseURL string) []map[string]string {
				return []map[string]string{
					{"name": "checksums.txt", "browser_download_url": baseURL + "/download/checksums.txt"},
				}
			},
			wantMessage: "未找到适合当前系统的下载链接",
		},
		{
			name: "missing checksum URL",
			assets: func(baseURL string) []map[string]string {
				return []map[string]string{
					{"name": assetName, "browser_download_url": baseURL + "/download/" + assetName},
				}
			},
			wantMessage: "发布中缺少 checksums.txt，无法校验文件完整性，已中止更新",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			saveAndRestoreUpdateGlobals(t)
			t.Setenv("MMW_UPDATE_PROXY", "")
			version.Version = "0.10.1"
			version.Commit = ""

			downloadCalled := false
			var srv *httptest.Server
			srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/repos/onlyghb/pandahouse/releases/latest" {
					resp := map[string]any{
						"tag_name": "v0.10.2",
						"html_url": "https://github.com/onlyghb/pandahouse/releases/tag/v0.10.2",
						"assets":   tc.assets(srv.URL),
					}
					_ = json.NewEncoder(w).Encode(resp)
					return
				}
				downloadCalled = true
				http.NotFound(w, r)
			}))
			defer srv.Close()
			githubAPIBaseURL = srv.URL

			replaceCalled := false
			replaceBinaryFunc = func(src, dst string) error {
				replaceCalled = true
				return nil
			}
			restartCalled := false
			restartSelfFunc = func(string) {
				restartCalled = true
			}

			// JSON endpoint
			jsonRec := httptest.NewRecorder()
			NewUpdateApplyHandler().ServeHTTP(jsonRec, httptest.NewRequest(http.MethodPost, "/api/admin/update/apply", nil))
			if jsonRec.Code != http.StatusInternalServerError {
				t.Fatalf("JSON endpoint: expected 500, got %d: %s", jsonRec.Code, jsonRec.Body.String())
			}
			var jsonBody map[string]string
			if err := json.Unmarshal(jsonRec.Body.Bytes(), &jsonBody); err != nil {
				t.Fatalf("JSON endpoint: decode error response: %v", err)
			}
			if jsonBody["error"] != tc.wantMessage {
				t.Errorf("JSON endpoint: expected error %q, got %q", tc.wantMessage, jsonBody["error"])
			}

			// SSE endpoint
			sseRec := httptest.NewRecorder()
			NewUpdateApplySSEHandler().ServeHTTP(sseRec, httptest.NewRequest(http.MethodGet, "/api/admin/update/apply-sse", nil))
			events := parseSSEProgressEvents(t, sseRec.Body.String())
			if len(events) != 2 {
				t.Fatalf("SSE endpoint: expected 2 events (checking, error), got %d: %+v", len(events), events)
			}
			if events[0].Step != "checking" {
				t.Errorf("SSE endpoint: expected first step checking, got %+v", events[0])
			}
			if events[1].Step != "error" || events[1].Message != tc.wantMessage {
				t.Errorf("SSE endpoint: expected error %q, got %+v", tc.wantMessage, events[1])
			}

			if downloadCalled {
				t.Errorf("download endpoint must NOT be called when guard fails")
			}
			if replaceCalled {
				t.Errorf("replaceBinary must NOT be called when guard fails")
			}
			if restartCalled {
				t.Errorf("restartSelf must NOT be called when guard fails")
			}
		})
	}
}
