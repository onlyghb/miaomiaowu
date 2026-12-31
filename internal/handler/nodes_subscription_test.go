package handler

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"miaomiaowu/internal/auth"
)

func TestParseFetchedSubscriptionContent(t *testing.T) {
	uriList := "ss://YWVzLTI1Ni1nY206cGFzcw==@1.2.3.4:8388#test"
	encodedURIList := base64.StdEncoding.EncodeToString([]byte(uriList))
	clashYAML := "proxies:\n  - name: test\n    type: ss\n    server: 1.2.3.4\n    port: 8388\n    cipher: aes-256-gcm\n    password: pass\n"
	singboxJSON := `{
		"outbounds": [
			{"type": "direct", "tag": "direct"},
			{"type": "shadowsocks", "tag": "SB-SS", "server": "1.2.3.4", "server_port": 8388, "method": "aes-256-gcm", "password": "pass"}
		],
		"endpoints": [
			{"type": "wireguard", "tag": "SB-WG", "address": ["10.0.0.2/32"], "private_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", "peers": [{"address": "5.6.7.8", "port": 51820, "public_key": "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=", "allowed_ips": ["0.0.0.0/0"]}]}
		]
	}`

	tests := []struct {
		name       string
		content    string
		wantFormat string
		wantCount  int
		wantErr    string
	}{
		{
			name:       "base64 URI list",
			content:    encodedURIList,
			wantFormat: "URI 列表",
			wantCount:  1,
		},
		{
			name:       "sing-box JSON outbounds and endpoints",
			content:    singboxJSON,
			wantFormat: "sing-box JSON",
			wantCount:  2,
		},
		{
			name:       "base64 sing-box JSON",
			content:    base64.StdEncoding.EncodeToString([]byte(singboxJSON)),
			wantFormat: "sing-box JSON",
			wantCount:  2,
		},
		{
			name:    "sing-box JSON without proxy nodes",
			content: `{"outbounds":[{"type":"direct","tag":"direct"}]}`,
			wantErr: "没有找到代理节点",
		},
		{
			name:       "Clash YAML",
			content:    clashYAML,
			wantFormat: "Clash YAML",
			wantCount:  1,
		},
		{
			name:       "base64 Clash YAML",
			content:    base64.StdEncoding.EncodeToString([]byte(clashYAML)),
			wantFormat: "Clash YAML",
			wantCount:  1,
		},
		{
			name:    "HTML",
			content: "<!DOCTYPE html><html><body>login</body></html>",
			wantErr: "HTML",
		},
		{
			name:    "invalid text",
			content: "not a subscription",
			wantErr: "解析订阅内容失败",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			proxies, format, err := parseFetchedSubscriptionContent([]byte(tt.content))
			if tt.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tt.wantErr) {
					t.Fatalf("error = %v, want error containing %q", err, tt.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("parseFetchedSubscriptionContent: %v", err)
			}
			if format != tt.wantFormat {
				t.Fatalf("format = %q, want %q", format, tt.wantFormat)
			}
			if len(proxies) != tt.wantCount {
				t.Fatalf("proxy count = %d, want %d", len(proxies), tt.wantCount)
			}
		})
	}
}

func TestFetchSubscriptionDetectsBase64URIWithDefaultSingboxUA(t *testing.T) {
	const uriList = "trojan://pass@1.2.3.4:443?sni=example.com#test"
	encodedURIList := base64.StdEncoding.EncodeToString([]byte(uriList))
	receivedUA := make(chan string, 1)

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedUA <- r.Header.Get("User-Agent")
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = w.Write([]byte(encodedURIList))
	}))
	defer upstream.Close()

	repo := relayTestRepo(t)
	h := NewNodesHandler(repo, t.TempDir())
	req := httptest.NewRequest(http.MethodPost, "/api/admin/nodes/fetch-subscription", strings.NewReader(`{"url":"`+upstream.URL+`","force_node_skip_cert":true}`))
	req = req.WithContext(auth.ContextWithUsername(context.Background(), "admin"))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("fetch status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := <-receivedUA; got != defaultSingboxFetchUserAgent {
		t.Fatalf("upstream User-Agent = %q, want %q", got, defaultSingboxFetchUserAgent)
	}

	var response struct {
		Proxies []map[string]any `json:"proxies"`
		Count   int              `json:"count"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
		t.Fatalf("decode response: %v; body=%s", err, rec.Body.String())
	}
	if response.Count != 1 || len(response.Proxies) != 1 {
		t.Fatalf("response proxies=%d count=%d, want one proxy", len(response.Proxies), response.Count)
	}
	tlsMap, _ := response.Proxies[0]["tls"].(map[string]any)
	if got := tlsMap["insecure"]; got != true {
		t.Fatalf("tls.insecure = %v, want true (proxy=%#v)", got, response.Proxies[0])
	}
}

func TestFetchSubscriptionSingboxJSONAndCustomUA(t *testing.T) {
	singboxPayload := `{
		"outbounds": [
			{"type": "direct", "tag": "direct"},
			{"type": "trojan", "tag": "HK-01", "server": "1.2.3.4", "server_port": 443, "password": "secret", "tls": {"enabled": true, "server_name": "example.com"}},
			{"type": "trojan", "tag": "剩余流量: 100GB", "server": "1.2.3.4", "server_port": 443, "password": "secret", "tls": {"enabled": true, "server_name": "example.com"}}
		],
		"endpoints": [
			{"type": "wireguard", "tag": "WG-01", "address": ["10.0.0.2/32"], "private_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", "peers": [{"address": "5.6.7.8", "port": 51820, "public_key": "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=", "allowed_ips": ["0.0.0.0/0"]}]}
		]
	}`
	receivedUA := make(chan string, 1)

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedUA <- r.Header.Get("User-Agent")
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Content-Disposition", `attachment; filename="my-provider.json"`)
		_, _ = w.Write([]byte(singboxPayload))
	}))
	defer upstream.Close()

	repo := relayTestRepo(t)
	h := NewNodesHandler(repo, t.TempDir())
	req := httptest.NewRequest(
		http.MethodPost,
		"/api/admin/nodes/fetch-subscription",
		strings.NewReader(`{"url":"`+upstream.URL+`","user_agent":"custom-agent/1.0","force_node_skip_cert":true}`),
	)
	req = req.WithContext(auth.ContextWithUsername(context.Background(), "admin"))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("fetch status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := <-receivedUA; got != "custom-agent/1.0" {
		t.Fatalf("upstream User-Agent = %q, want custom override", got)
	}

	var response struct {
		Proxies       []map[string]any `json:"proxies"`
		Count         int              `json:"count"`
		FilteredCount int              `json:"filtered_count"`
		SuggestedTag  string           `json:"suggested_tag"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
		t.Fatalf("decode response: %v; body=%s", err, rec.Body.String())
	}
	if response.SuggestedTag != "my-provider" {
		t.Fatalf("suggested_tag = %q, want %q", response.SuggestedTag, "my-provider")
	}
	if response.FilteredCount != 1 {
		t.Fatalf("filtered_count = %d, want 1 (info node filtered by tag)", response.FilteredCount)
	}
	if response.Count != 2 || len(response.Proxies) != 2 {
		t.Fatalf("proxies = %d count = %d, want 2", len(response.Proxies), response.Count)
	}
	for _, p := range response.Proxies {
		if _, hasClashField := p["skip-cert-verify"]; hasClashField {
			t.Fatalf("sing-box node must not contain Clash skip-cert-verify field: %#v", p)
		}
		if p["tag"] == "HK-01" {
			tlsMap, _ := p["tls"].(map[string]any)
			if got := tlsMap["insecure"]; got != true {
				t.Fatalf("HK-01 tls.insecure = %v, want true", got)
			}
		}
	}
}
