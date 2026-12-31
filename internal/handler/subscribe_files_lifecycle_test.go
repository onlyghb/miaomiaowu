package handler

import (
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

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/storage"
)

const validSingboxSubscriptionJSON = `{
	"outbounds": [
		{"type": "direct", "tag": "direct"},
		{"type": "shadowsocks", "tag": "HK-01", "server": "1.2.3.4", "server_port": 8388, "method": "aes-256-gcm", "password": "secret"}
	]
}`

const invalidSingboxSubscriptionJSON = `{
	"outbounds": [
		{"type": "unknown-protocol", "tag": "broken"}
	]
}`

const validLegacyClashYAML = "proxies:\n  - name: HK-01\n    type: ss\n    server: 1.2.3.4\n    port: 8388\n    cipher: aes-256-gcm\n    password: secret\n"

func TestSubscribeFilesImportSingboxAndLegacyYAML(t *testing.T) {
	t.Chdir(t.TempDir())
	SetSSRFAllowList("127.0.0.1")
	t.Cleanup(func() { SetSSRFAllowList("") })

	repo := relayTestRepo(t)
	h := NewSubscribeFilesHandler(repo)

	t.Run("valid sing-box JSON defaults to .json and sing-box UA", func(t *testing.T) {
		receivedUA := make(chan string, 1)
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			receivedUA <- r.Header.Get("User-Agent")
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(validSingboxSubscriptionJSON))
		}))
		defer upstream.Close()

		body := `{"name":"sb-import","url":"` + upstream.URL + `","filename":"sb-no-ext"}`
		req := httptest.NewRequest(http.MethodPost, "/api/admin/subscribe-files/import", strings.NewReader(body))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusCreated {
			t.Fatalf("import status = %d, body = %s", rec.Code, rec.Body.String())
		}
		if gotUA := <-receivedUA; gotUA != defaultSingboxFetchUserAgent {
			t.Fatalf("import User-Agent = %q, want %q", gotUA, defaultSingboxFetchUserAgent)
		}
		var resp struct {
			File subscribeFileDTO `json:"file"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatal(err)
		}
		if resp.File.Filename != "sb-no-ext.json" {
			t.Fatalf("filename = %q, want %q", resp.File.Filename, "sb-no-ext.json")
		}
		if _, err := os.Stat(filepath.Join("subscribes", "sb-no-ext.json")); err != nil {
			t.Fatalf("expected .json file on disk: %v", err)
		}
	})

	t.Run("invalid sing-box JSON is rejected", func(t *testing.T) {
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_, _ = w.Write([]byte(invalidSingboxSubscriptionJSON))
		}))
		defer upstream.Close()

		body := `{"name":"sb-bad","url":"` + upstream.URL + `","filename":"bad.json"}`
		req := httptest.NewRequest(http.MethodPost, "/api/admin/subscribe-files/import", strings.NewReader(body))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusBadRequest {
			t.Fatalf("invalid sing-box import status = %d, want 400; body = %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("legacy Clash YAML preserves .yaml and custom UA override", func(t *testing.T) {
		receivedUA := make(chan string, 1)
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			receivedUA <- r.Header.Get("User-Agent")
			_, _ = w.Write([]byte(validLegacyClashYAML))
		}))
		defer upstream.Close()

		body := `{"name":"yaml-import","url":"` + upstream.URL + `","filename":"legacy","user_agent":"clash-meta/2.4.0"}`
		req := httptest.NewRequest(http.MethodPost, "/api/admin/subscribe-files/import", strings.NewReader(body))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusCreated {
			t.Fatalf("yaml import status = %d, body = %s", rec.Code, rec.Body.String())
		}
		if gotUA := <-receivedUA; gotUA != "clash-meta/2.4.0" {
			t.Fatalf("custom User-Agent = %q, want %q", gotUA, "clash-meta/2.4.0")
		}
		var resp struct {
			File subscribeFileDTO `json:"file"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatal(err)
		}
		if resp.File.Filename != "legacy.yaml" {
			t.Fatalf("filename = %q, want %q", resp.File.Filename, "legacy.yaml")
		}
	})
}

func TestSubscribeFilesUploadSingboxYAMLAndRawOutput(t *testing.T) {
	t.Chdir(t.TempDir())
	repo := relayTestRepo(t)
	h := NewSubscribeFilesHandler(repo)

	upload := func(uploadName, filename, content string, rawOutput bool) *httptest.ResponseRecorder {
		t.Helper()
		var buf bytes.Buffer
		mw := multipart.NewWriter(&buf)
		fw, err := mw.CreateFormFile("file", filename)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := fw.Write([]byte(content)); err != nil {
			t.Fatal(err)
		}
		if uploadName != "" {
			_ = mw.WriteField("name", uploadName)
		}
		if rawOutput {
			_ = mw.WriteField("raw_output", "true")
		}
		if err := mw.Close(); err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, "/api/admin/subscribe-files/upload", &buf)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	// 1. Valid sing-box JSON preserves .json extension
	rec := upload("sb-upload", "my-singbox.json", validSingboxSubscriptionJSON, false)
	if rec.Code != http.StatusCreated {
		t.Fatalf("upload valid sing-box status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		File subscribeFileDTO `json:"file"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.File.Filename != "my-singbox.json" {
		t.Fatalf("uploaded filename = %q, want %q", resp.File.Filename, "my-singbox.json")
	}

	// 2. Invalid sing-box JSON is rejected when raw_output=false
	rec = upload("sb-invalid", "invalid.json", invalidSingboxSubscriptionJSON, false)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("upload invalid sing-box status = %d, want 400; body = %s", rec.Code, rec.Body.String())
	}

	// 3. raw_output=true bypasses validation and keeps arbitrary safe filename
	rec = upload("raw-conf", "custom.conf", "{not valid sing-box", true)
	if rec.Code != http.StatusCreated {
		t.Fatalf("raw_output upload status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.File.Filename != "custom.conf" || !resp.File.RawOutput {
		t.Fatalf("raw_output upload file = %+v, want custom.conf with raw_output=true", resp.File)
	}

	// 4. Legacy Clash YAML still works
	rec = upload("yaml-upload", "legacy.yaml", validLegacyClashYAML, false)
	if rec.Code != http.StatusCreated {
		t.Fatalf("yaml upload status = %d, body = %s", rec.Code, rec.Body.String())
	}
}

func TestSubscribeFilesCreateFromConfigValidatesAcrossV2AndV3(t *testing.T) {
	t.Chdir(t.TempDir())
	repo := relayTestRepo(t)
	ctx := context.Background()
	if err := repo.CreateUser(ctx, "admin", "", "", "h", storage.RoleAdmin, ""); err != nil {
		t.Fatal(err)
	}

	h := NewSubscribeFilesHandler(repo)
	postCreate := func(payload string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "/api/admin/subscribe-files/create-from-config", strings.NewReader(payload))
		req = req.WithContext(auth.ContextWithUsername(ctx, "admin"))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	for _, tmplVer := range []string{"v2", "v3"} {
		if err := repo.UpsertUserSettings(ctx, storage.UserSettings{
			Username:        "admin",
			TemplateVersion: tmplVer,
		}); err != nil {
			t.Fatalf("UpsertUserSettings(%s): %v", tmplVer, err)
		}

		// Invalid sing-box JSON must be rejected for both v2 and v3
		badPayload, _ := json.Marshal(map[string]any{
			"name":    "bad-" + tmplVer,
			"content": invalidSingboxSubscriptionJSON,
		})
		rec := postCreate(string(badPayload))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("template_version=%s: invalid sing-box status = %d, want 400; body = %s", tmplVer, rec.Code, rec.Body.String())
		}

		// Valid sing-box JSON succeeds and defaults to .json
		goodPayload, _ := json.Marshal(map[string]any{
			"name":    "good-" + tmplVer,
			"content": validSingboxSubscriptionJSON,
		})
		rec = postCreate(string(goodPayload))
		if rec.Code != http.StatusCreated {
			t.Fatalf("template_version=%s: valid sing-box status = %d, body = %s", tmplVer, rec.Code, rec.Body.String())
		}
		var resp struct {
			File subscribeFileDTO `json:"file"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatal(err)
		}
		wantFilename := "good-" + tmplVer + ".json"
		if resp.File.Filename != wantFilename {
			t.Fatalf("template_version=%s: filename = %q, want %q", tmplVer, resp.File.Filename, wantFilename)
		}
	}

	// Legacy YAML still works and defaults to .yaml
	yamlPayload, _ := json.Marshal(map[string]any{
		"name":    "legacy-config",
		"content": validLegacyClashYAML,
	})
	rec := postCreate(string(yamlPayload))
	if rec.Code != http.StatusCreated {
		t.Fatalf("legacy YAML create-from-config status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		File subscribeFileDTO `json:"file"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.File.Filename != "legacy-config.yaml" {
		t.Fatalf("legacy YAML filename = %q, want %q", resp.File.Filename, "legacy-config.yaml")
	}
}
