package handler

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"miaomiaowu/internal/storage"
)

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

		gotSub, err := os.ReadFile(filepath.Join(workDir, "subscribes", "sub1.yaml"))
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
