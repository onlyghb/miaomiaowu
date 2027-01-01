package handler

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"miaomiaowu/internal/storage"
)

func TestBackupArchiveAndRestoreIncludesRuleTemplatesAndSubscribes(t *testing.T) {
	srcWorkdir := t.TempDir()
	t.Chdir(srcWorkdir)

	if err := os.MkdirAll(storage.SubscribesDir(), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(storage.RuleTemplatesDir(), 0o755); err != nil {
		t.Fatal(err)
	}

	repo, err := storage.NewTrafficRepository(filepath.Join(storage.DataDir(), "traffic.db"))
	if err != nil {
		t.Fatalf("NewTrafficRepository: %v", err)
	}
	t.Cleanup(func() { _ = repo.Close() })

	if err := os.WriteFile(filepath.Join(storage.SubscribesDir(), "main.json"), []byte(`{"outbounds":[]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(storage.RuleTemplatesDir(), "custom-1.14.json"), []byte(`{"route":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}

	archive, err := BuildBackupArchive(context.Background(), repo)
	if err != nil {
		t.Fatalf("BuildBackupArchive: %v", err)
	}
	defer archive.Close()

	// Verify zip entries include traffic.db, subscribes, and rule_templates without duplicates.
	zr, err := zip.OpenReader(archive.File.Name())
	if err != nil {
		t.Fatalf("zip.OpenReader: %v", err)
	}
	entries := make(map[string]int)
	for _, f := range zr.File {
		entries[f.Name]++
	}
	_ = zr.Close()

	for _, want := range []string{
		"data/traffic.db",
		"data/subscribes/main.json",
		"data/rule_templates/custom-1.14.json",
	} {
		if entries[want] != 1 {
			t.Fatalf("zip entry %q count = %d, want 1 (entries=%v)", want, entries[want], entries)
		}
	}

	// Restore into a fresh working directory.
	dstWorkdir := t.TempDir()
	t.Chdir(dstWorkdir)

	if err := extractBackup(archive.File.Name()); err != nil {
		t.Fatalf("extractBackup: %v", err)
	}

	if _, err := os.Stat(filepath.Join(storage.DataDir(), "traffic.db")); err != nil {
		t.Fatalf("restored traffic.db missing: %v", err)
	}
	gotSub, err := os.ReadFile(filepath.Join(storage.SubscribesDir(), "main.json"))
	if err != nil || string(gotSub) != `{"outbounds":[]}` {
		t.Fatalf("restored subscribes/main.json = (%q, %v)", string(gotSub), err)
	}
	gotTpl, err := os.ReadFile(filepath.Join(storage.RuleTemplatesDir(), "custom-1.14.json"))
	if err != nil || string(gotTpl) != `{"route":{}}` {
		t.Fatalf("restored rule_templates/custom-1.14.json = (%q, %v)", string(gotTpl), err)
	}
}

func TestExtractBackupLegacyFormatAndTraversalProtection(t *testing.T) {
	workdir := t.TempDir()
	t.Chdir(workdir)

	zipPath := filepath.Join(t.TempDir(), "legacy-backup.zip")
	zf, err := os.Create(zipPath)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(zf)
	writeEntry := func(name, content string) {
		t.Helper()
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("create zip entry %s: %v", name, err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatalf("write zip entry %s: %v", name, err)
		}
	}

	writeEntry("data/traffic.db", "sqlite-bytes")
	writeEntry("subscribes/legacy.yaml", "proxies: []")
	writeEntry("rule_templates/legacy-tpl.json", `{"log":{}}`)
	// Malicious traversal entries must be ignored.
	writeEntry("../escape.txt", "evil")
	writeEntry("data/../../escape2.txt", "evil")
	writeEntry("subscribes/../escape3.txt", "evil")
	writeEntry("/etc/passwd", "evil")
	writeEntry(`data\win-evil.txt`, "evil")

	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := zf.Close(); err != nil {
		t.Fatal(err)
	}

	if err := extractBackup(zipPath); err != nil {
		t.Fatalf("extractBackup legacy: %v", err)
	}

	gotDB, err := os.ReadFile(filepath.Join(storage.DataDir(), "traffic.db"))
	if err != nil || string(gotDB) != "sqlite-bytes" {
		t.Fatalf("restored data/traffic.db = (%q, %v)", string(gotDB), err)
	}
	gotSub, err := os.ReadFile(filepath.Join(storage.SubscribesDir(), "legacy.yaml"))
	if err != nil || string(gotSub) != "proxies: []" {
		t.Fatalf("legacy subscribes/ should restore into data/subscribes/: (%q, %v)", string(gotSub), err)
	}
	gotTpl, err := os.ReadFile(filepath.Join(storage.RuleTemplatesDir(), "legacy-tpl.json"))
	if err != nil || string(gotTpl) != `{"log":{}}` {
		t.Fatalf("legacy rule_templates/ should restore into data/rule_templates/: (%q, %v)", string(gotTpl), err)
	}

	// Ensure no traversal files were written.
	for _, forbidden := range []string{
		filepath.Join(workdir, "escape.txt"),
		filepath.Join(workdir, "escape2.txt"),
		filepath.Join(workdir, "escape3.txt"),
		filepath.Join(storage.DataDir(), "escape3.txt"),
	} {
		if _, err := os.Stat(forbidden); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("forbidden traversal path %s exists (err=%v)", forbidden, err)
		}
	}
}

func TestExtractBackupRejectsInvalidArchive(t *testing.T) {
	t.Chdir(t.TempDir())

	zipPath := filepath.Join(t.TempDir(), "invalid.zip")
	zf, err := os.Create(zipPath)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(zf)
	w, err := zw.Create("other/readme.txt")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = w.Write([]byte("hello"))
	_ = zw.Close()
	_ = zf.Close()

	if err := extractBackup(zipPath); err == nil {
		t.Fatal("expected error for archive without data, subscribes, or rule_templates")
	}
}

func buildMultipartBackupRequest(t *testing.T, fieldName, filename string, content []byte) *http.Request {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	if fieldName != "" {
		part, err := writer.CreateFormFile(fieldName, filename)
		if err != nil {
			t.Fatalf("create form file: %v", err)
		}
		if _, err := part.Write(content); err != nil {
			t.Fatalf("write form file: %v", err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatalf("close multipart writer: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/admin/backup/restore", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	return req
}

func buildZipBytes(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	for name, content := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("create zip entry %s: %v", name, err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatalf("write zip entry %s: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("close zip writer: %v", err)
	}
	return buf.Bytes()
}

func decodeJSONMap(t *testing.T, rec *httptest.ResponseRecorder) map[string]string {
	t.Helper()
	var out map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("unmarshal json response (%q): %v", rec.Body.String(), err)
	}
	return out
}

func TestBackupRestoreHandler(t *testing.T) {
	t.Run("rejects non-POST", func(t *testing.T) {
		repo := relayTestRepo(t)
		h := NewBackupRestoreHandler(repo)

		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/admin/backup/restore", nil))

		if rec.Code != http.StatusMethodNotAllowed {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusMethodNotAllowed)
		}
		resp := decodeJSONMap(t, rec)
		if resp["error"] != "only POST is supported" {
			t.Fatalf("error = %q, want %q", resp["error"], "only POST is supported")
		}
	})

	t.Run("rejects missing backup field", func(t *testing.T) {
		repo := relayTestRepo(t)
		h := NewBackupRestoreHandler(repo)

		req := buildMultipartBackupRequest(t, "other", "other.zip", []byte("ignored"))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status = %d, want %d, body = %s", rec.Code, http.StatusBadRequest, rec.Body.String())
		}
		resp := decodeJSONMap(t, rec)
		if !strings.Contains(resp["error"], "failed to read backup file") {
			t.Fatalf("error = %q, want substring %q", resp["error"], "failed to read backup file")
		}
	})

	t.Run("rejects invalid zip", func(t *testing.T) {
		t.Chdir(t.TempDir())
		repo := relayTestRepo(t)
		h := NewBackupRestoreHandler(repo)

		req := buildMultipartBackupRequest(t, "backup", "corrupt.zip", []byte("not-a-zip"))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want %d, body = %s", rec.Code, http.StatusInternalServerError, rec.Body.String())
		}
		resp := decodeJSONMap(t, rec)
		if !strings.Contains(resp["error"], "failed to extract backup") {
			t.Fatalf("error = %q, want substring %q", resp["error"], "failed to extract backup")
		}
	})

	t.Run("rejects zip missing data and subscribes", func(t *testing.T) {
		t.Chdir(t.TempDir())
		repo := relayTestRepo(t)
		h := NewBackupRestoreHandler(repo)

		zipBytes := buildZipBytes(t, map[string]string{
			"other/readme.txt": "hello",
		})
		req := buildMultipartBackupRequest(t, "backup", "invalid-layout.zip", zipBytes)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusInternalServerError {
			t.Fatalf("status = %d, want %d, body = %s", rec.Code, http.StatusInternalServerError, rec.Body.String())
		}
		resp := decodeJSONMap(t, rec)
		if !strings.Contains(resp["error"], "备份文件格式无效") {
			t.Fatalf("error = %q, want substring %q", resp["error"], "备份文件格式无效")
		}
	})

	t.Run("extracts valid zip in isolated working directory", func(t *testing.T) {
		workDir := t.TempDir()
		t.Chdir(workDir)
		repo := relayTestRepo(t)
		h := NewBackupRestoreHandler(repo)

		zipBytes := buildZipBytes(t, map[string]string{
			"data/config.txt":      "db-content",
			"subscribes/sub1.yaml": "proxies: []",
		})
		req := buildMultipartBackupRequest(t, "backup", "backup.zip", zipBytes)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d, body = %s", rec.Code, http.StatusOK, rec.Body.String())
		}
		resp := decodeJSONMap(t, rec)
		if resp["message"] != "备份恢复成功，请重启服务或刷新页面" {
			t.Fatalf("message = %q", resp["message"])
		}

		gotData, err := os.ReadFile(filepath.Join(workDir, "data", "config.txt"))
		if err != nil {
			t.Fatalf("read extracted data file: %v", err)
		}
		if string(gotData) != "db-content" {
			t.Fatalf("data/config.txt = %q, want %q", string(gotData), "db-content")
		}

		gotSub, err := os.ReadFile(filepath.Join(workDir, storage.SubscribesDir(), "sub1.yaml"))
		if err != nil {
			t.Fatalf("read extracted subscribe file: %v", err)
		}
		if string(gotSub) != "proxies: []" {
			t.Fatalf("subscribes/sub1.yaml = %q, want %q", string(gotSub), "proxies: []")
		}
	})
}

func TestSetupRestoreBackupHandler(t *testing.T) {
	t.Run("rejects non-POST", func(t *testing.T) {
		repo := relayTestRepo(t)
		h := NewSetupRestoreBackupHandler(repo)

		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/setup/restore-backup", nil))

		if rec.Code != http.StatusMethodNotAllowed {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusMethodNotAllowed)
		}
	})

	t.Run("rejects when users already exist before reading body", func(t *testing.T) {
		t.Chdir(t.TempDir())
		repo := relayTestRepo(t)
		if err := repo.CreateUser(context.Background(), "admin", "", "", "hash", storage.RoleAdmin, ""); err != nil {
			t.Fatalf("create user: %v", err)
		}
		h := NewSetupRestoreBackupHandler(repo)

		// Even with an empty/non-multipart body, the user-count guard must return 403 first.
		req := httptest.NewRequest(http.MethodPost, "/api/setup/restore-backup", nil)
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want %d, body = %s", rec.Code, http.StatusForbidden, rec.Body.String())
		}
		resp := decodeJSONMap(t, rec)
		if resp["error"] != "系统已初始化，无法使用此接口恢复备份" {
			t.Fatalf("error = %q", resp["error"])
		}
	})

	t.Run("restores valid zip when no users exist", func(t *testing.T) {
		workDir := t.TempDir()
		t.Chdir(workDir)
		repo := relayTestRepo(t)
		h := NewSetupRestoreBackupHandler(repo)

		zipBytes := buildZipBytes(t, map[string]string{
			"data/seed.txt": "setup-seed",
		})
		req := buildMultipartBackupRequest(t, "backup", "setup.zip", zipBytes)
		req.URL.Path = "/api/setup/restore-backup"
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d, body = %s", rec.Code, http.StatusOK, rec.Body.String())
		}
		resp := decodeJSONMap(t, rec)
		if resp["message"] != "备份恢复成功，请刷新页面后登录" {
			t.Fatalf("message = %q", resp["message"])
		}

		gotData, err := os.ReadFile(filepath.Join(workDir, "data", "seed.txt"))
		if err != nil {
			t.Fatalf("read extracted data file: %v", err)
		}
		if string(gotData) != "setup-seed" {
			t.Fatalf("data/seed.txt = %q, want %q", string(gotData), "setup-seed")
		}
	})
}
