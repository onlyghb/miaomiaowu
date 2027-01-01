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

func TestExportNodeURI_SupportedProtocolsAndErrors(t *testing.T) {
	repo := relayTestRepo(t)
	h := NewNodesHandler(repo, t.TempDir())
	const user = "admin"

	postExport := func(body string, authed bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/admin/nodes/export-uri", strings.NewReader(body))
		if authed {
			req = req.WithContext(auth.ContextWithUsername(context.Background(), user))
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	cases := []struct {
		name           string
		config         map[string]any
		nodeName       string
		asStringConfig bool
		wantPrefix     string
		checkURI       func(t *testing.T, uri string)
	}{
		{
			name: "shadowsocks",
			config: map[string]any{
				"type":        "shadowsocks",
				"tag":         "SS-HK-01",
				"server":      "ss.example.com",
				"server_port": 8388,
				"method":      "2022-blake3-aes-128-gcm",
				"password":    "secret-pass",
			},
			wantPrefix: "ss://",
			checkURI: func(t *testing.T, uri string) {
				if !strings.Contains(uri, "ss.example.com:8388") || !strings.Contains(uri, "#SS-HK-01") {
					t.Errorf("unexpected shadowsocks URI: %s", uri)
				}
			},
		},
		{
			name: "socks",
			config: map[string]any{
				"type":        "socks",
				"tag":         "SOCKS-01",
				"server":      "socks.example.com",
				"server_port": 1080,
				"username":    "alice",
				"password":    "bob",
			},
			wantPrefix: "socks",
			checkURI: func(t *testing.T, uri string) {
				if !strings.Contains(uri, "socks.example.com:1080") || !strings.Contains(uri, "SOCKS-01") {
					t.Errorf("unexpected socks URI: %s", uri)
				}
			},
		},
		{
			name: "vless_reality",
			config: map[string]any{
				"type":        "vless",
				"tag":         "VLESS-Reality",
				"server":      "reality.example.com",
				"server_port": 443,
				"uuid":        "11111111-1111-1111-1111-111111111111",
				"flow":        "xtls-rprx-vision",
				"tls": map[string]any{
					"enabled":     true,
					"server_name": "www.cloudflare.com",
					"utls": map[string]any{
						"enabled":     true,
						"fingerprint": "chrome",
					},
					"reality": map[string]any{
						"enabled":    true,
						"public_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
						"short_id":   "a1b2c3d4",
					},
				},
			},
			wantPrefix: "vless://",
			checkURI: func(t *testing.T, uri string) {
				for _, want := range []string{
					"11111111-1111-1111-1111-111111111111@reality.example.com:443",
					"security=reality",
					"sni=www.cloudflare.com",
					"pbk=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
					"sid=a1b2c3d4",
					"flow=xtls-rprx-vision",
					"#VLESS-Reality",
				} {
					if !strings.Contains(uri, want) {
						t.Errorf("vless reality URI missing %q: %s", want, uri)
					}
				}
			},
		},
		{
			name: "vless_ws",
			config: map[string]any{
				"type":        "vless",
				"tag":         "VLESS-WS",
				"server":      "ws.example.com",
				"server_port": 443,
				"uuid":        "22222222-2222-2222-2222-222222222222",
				"tls": map[string]any{
					"enabled":     true,
					"server_name": "ws.example.com",
				},
				"transport": map[string]any{
					"type": "ws",
					"path": "/vless-ws",
					"headers": map[string]any{
						"Host": "cdn.example.com",
					},
				},
			},
			wantPrefix: "vless://",
			checkURI: func(t *testing.T, uri string) {
				for _, want := range []string{"ws.example.com:443", "type=ws", "host=cdn.example.com", "#VLESS-WS"} {
					if !strings.Contains(uri, want) {
						t.Errorf("vless ws URI missing %q: %s", want, uri)
					}
				}
			},
		},
		{
			name: "vless_grpc",
			config: map[string]any{
				"type":        "vless",
				"tag":         "VLESS-gRPC",
				"server":      "grpc.example.com",
				"server_port": 443,
				"uuid":        "33333333-3333-3333-3333-333333333333",
				"tls": map[string]any{
					"enabled":     true,
					"server_name": "grpc.example.com",
				},
				"transport": map[string]any{
					"type":         "grpc",
					"service_name": "gun-service",
				},
			},
			wantPrefix: "vless://",
			checkURI: func(t *testing.T, uri string) {
				for _, want := range []string{"grpc.example.com:443", "type=grpc", "serviceName=gun-service", "#VLESS-gRPC"} {
					if !strings.Contains(uri, want) {
						t.Errorf("vless grpc URI missing %q: %s", want, uri)
					}
				}
			},
		},
		{
			name: "vless_httpupgrade",
			config: map[string]any{
				"type":        "vless",
				"tag":         "VLESS-HTTPUpgrade",
				"server":      "hu.example.com",
				"server_port": 443,
				"uuid":        "44444444-4444-4444-4444-444444444444",
				"tls": map[string]any{
					"enabled":     true,
					"server_name": "hu.example.com",
				},
				"transport": map[string]any{
					"type": "httpupgrade",
					"host": "hu-host.example.com",
					"path": "/upgrade",
				},
			},
			wantPrefix: "vless://",
			checkURI: func(t *testing.T, uri string) {
				for _, want := range []string{"hu.example.com:443", "type=httpupgrade", "#VLESS-HTTPUpgrade"} {
					if !strings.Contains(uri, want) {
						t.Errorf("vless httpupgrade URI missing %q: %s", want, uri)
					}
				}
			},
		},
		{
			name: "vmess",
			config: map[string]any{
				"type":        "vmess",
				"tag":         "VMess-01",
				"server":      "vmess.example.com",
				"server_port": 443,
				"uuid":        "55555555-5555-5555-5555-555555555555",
				"security":    "auto",
				"alter_id":    0,
				"tls": map[string]any{
					"enabled":     true,
					"server_name": "vmess.example.com",
				},
				"transport": map[string]any{
					"type": "ws",
					"path": "/vmess",
				},
			},
			wantPrefix: "vmess://",
			checkURI: func(t *testing.T, uri string) {
				rawB64 := strings.TrimPrefix(uri, "vmess://")
				decoded, err := base64.StdEncoding.DecodeString(rawB64)
				if err != nil {
					t.Fatalf("vmess base64 decode failed: %v (%s)", err, uri)
				}
				var payload map[string]any
				if err := json.Unmarshal(decoded, &payload); err != nil {
					t.Fatalf("vmess json decode failed: %v (%s)", err, string(decoded))
				}
				if payload["add"] != "vmess.example.com" || payload["ps"] != "VMess-01" || payload["net"] != "ws" {
					t.Errorf("unexpected vmess payload: %+v", payload)
				}
			},
		},
		{
			name: "trojan",
			config: map[string]any{
				"type":        "trojan",
				"tag":         "Trojan-01",
				"server":      "trojan.example.com",
				"server_port": 443,
				"password":    "trojan-pass",
				"tls": map[string]any{
					"enabled":     true,
					"server_name": "trojan.example.com",
				},
			},
			wantPrefix: "trojan://",
			checkURI: func(t *testing.T, uri string) {
				for _, want := range []string{"trojan-pass@trojan.example.com:443", "sni=trojan.example.com", "#Trojan-01"} {
					if !strings.Contains(uri, want) {
						t.Errorf("trojan URI missing %q: %s", want, uri)
					}
				}
			},
		},
		{
			name: "hysteria2",
			config: map[string]any{
				"type":        "hysteria2",
				"tag":         "HY2-01",
				"server":      "hy2.example.com",
				"server_port": 8443,
				"password":    "hy2-secret",
				"obfs": map[string]any{
					"type":     "salamander",
					"password": "obfs-password",
				},
				"tls": map[string]any{
					"enabled":     true,
					"server_name": "hy2.example.com",
				},
			},
			wantPrefix: "hysteria2://",
			checkURI: func(t *testing.T, uri string) {
				for _, want := range []string{"hy2-secret@hy2.example.com:8443", "obfs=salamander", "sni=hy2.example.com", "#HY2-01"} {
					if !strings.Contains(uri, want) {
						t.Errorf("hysteria2 URI missing %q: %s", want, uri)
					}
				}
			},
		},
		{
			name: "hysteria",
			config: map[string]any{
				"type":        "hysteria",
				"tag":         "HY1-01",
				"server":      "hy1.example.com",
				"server_port": 443,
				"auth_str":    "hy1-auth",
				"up_mbps":     50,
				"down_mbps":   200,
				"tls": map[string]any{
					"enabled":     true,
					"server_name": "hy1.example.com",
				},
			},
			wantPrefix: "hysteria://",
			checkURI: func(t *testing.T, uri string) {
				for _, want := range []string{"hy1.example.com:443", "auth=hy1-auth", "#HY1-01"} {
					if !strings.Contains(uri, want) {
						t.Errorf("hysteria URI missing %q: %s", want, uri)
					}
				}
			},
		},
		{
			name: "tuic",
			config: map[string]any{
				"type":               "tuic",
				"tag":                "TUIC-01",
				"server":             "tuic.example.com",
				"server_port":        8443,
				"uuid":               "66666666-6666-6666-6666-666666666666",
				"password":           "tuic-pass",
				"congestion_control": "bbr",
				"udp_relay_mode":     "native",
				"tls": map[string]any{
					"enabled":     true,
					"server_name": "tuic.example.com",
				},
			},
			wantPrefix: "tuic://",
			checkURI: func(t *testing.T, uri string) {
				for _, want := range []string{"66666666-6666-6666-6666-666666666666", "tuic.example.com:8443", "congestion_control=bbr", "#TUIC-01"} {
					if !strings.Contains(uri, want) {
						t.Errorf("tuic URI missing %q: %s", want, uri)
					}
				}
			},
		},
		{
			name: "anytls",
			config: map[string]any{
				"type":        "anytls",
				"tag":         "AnyTLS-01",
				"server":      "anytls.example.com",
				"server_port": 443,
				"password":    "anytls-pass",
				"tls": map[string]any{
					"enabled":     true,
					"server_name": "anytls.example.com",
				},
			},
			wantPrefix: "anytls://",
			checkURI: func(t *testing.T, uri string) {
				for _, want := range []string{"anytls-pass@anytls.example.com:443", "sni=anytls.example.com", "#AnyTLS-01"} {
					if !strings.Contains(uri, want) {
						t.Errorf("anytls URI missing %q: %s", want, uri)
					}
				}
			},
		},
		{
			name: "wireguard",
			config: map[string]any{
				"type":        "wireguard",
				"tag":         "WG-01",
				"address":     []string{"172.16.0.2/32", "2606:4700:110::2/128"},
				"private_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
				"peers": []map[string]any{
					{
						"address":     "wg.example.com",
						"port":        51820,
						"public_key":  "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=",
						"allowed_ips": []string{"0.0.0.0/0", "::/0"},
					},
				},
			},
			wantPrefix: "wireguard://",
			checkURI: func(t *testing.T, uri string) {
				for _, want := range []string{"wg.example.com:51820", "#WG-01"} {
					if !strings.Contains(uri, want) {
						t.Errorf("wireguard URI missing %q: %s", want, uri)
					}
				}
			},
		},
		{
			name:           "node_name_fallback_and_string_config",
			asStringConfig: true,
			nodeName:       "Fallback-Name",
			config: map[string]any{
				"type":        "trojan",
				"server":      "fallback.example.com",
				"server_port": 443,
				"password":    "pw",
				"tls":         map[string]any{"enabled": true},
			},
			wantPrefix: "trojan://",
			checkURI: func(t *testing.T, uri string) {
				if !strings.Contains(uri, "#Fallback-Name") {
					t.Errorf("expected node_name fallback in URI: %s", uri)
				}
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var payload map[string]any
			if tc.asStringConfig {
				rawCfg, _ := json.Marshal(tc.config)
				payload = map[string]any{
					"singbox_config": string(rawCfg),
					"node_name":      tc.nodeName,
				}
			} else {
				payload = map[string]any{
					"singbox_config": tc.config,
					"node_name":      tc.nodeName,
				}
			}
			body, _ := json.Marshal(payload)
			rec := postExport(string(body), true)
			if rec.Code != http.StatusOK {
				t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
			}
			var resp struct {
				URI string `json:"uri"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
				t.Fatalf("decode response: %v", err)
			}
			if !strings.HasPrefix(resp.URI, tc.wantPrefix) {
				t.Fatalf("URI = %q, want prefix %q", resp.URI, tc.wantPrefix)
			}
			tc.checkURI(t, resp.URI)
		})
	}

	t.Run("reject_tailscale", func(t *testing.T) {
		body := `{"singbox_config":{"type":"tailscale","tag":"TS-01","auth_key":"tskey-auth-123"}}`
		rec := postExport(body, true)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for tailscale, got %d: %s", rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), "tailscale") {
			t.Errorf("expected actionable error mentioning tailscale, got: %s", rec.Body.String())
		}
	})

	t.Run("reject_snell", func(t *testing.T) {
		body := `{"singbox_config":{"type":"snell","tag":"Snell-01","server":"1.2.3.4","server_port":6160,"psk":"secret","version":4}}`
		rec := postExport(body, true)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for snell, got %d: %s", rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), "snell") {
			t.Errorf("expected actionable error mentioning snell, got: %s", rec.Body.String())
		}
	})

	t.Run("reject_invalid_json", func(t *testing.T) {
		rec := postExport(`{"singbox_config":"{broken json"}`, true)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for invalid json, got %d: %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("reject_unauthenticated", func(t *testing.T) {
		rec := postExport(`{"singbox_config":{"type":"trojan","tag":"t","server":"1.1.1.1","server_port":443,"password":"p"}}`, false)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("expected 401 when unauthenticated, got %d", rec.Code)
		}
	})
}

func TestValidateNodeEndpoint(t *testing.T) {
	repo := relayTestRepo(t)
	h := NewNodesHandler(repo, t.TempDir())
	const user = "admin"

	postValidate := func(body string, authed bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/admin/nodes/validate", strings.NewReader(body))
		if authed {
			req = req.WithContext(auth.ContextWithUsername(context.Background(), user))
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	t.Run("valid_vless_with_mlkem_and_detour", func(t *testing.T) {
		cfg := map[string]any{
			"type":        "vless",
			"tag":         "VLESS-MLKEM",
			"server":      "example.com",
			"server_port": 443,
			"uuid":        "11111111-1111-1111-1111-111111111111",
			"detour":      "Relay-01",
			"tls": map[string]any{
				"enabled":           true,
				"server_name":       "www.cloudflare.com",
				"curve_preferences": []string{"X25519MLKEM768"},
				"utls":              map[string]any{"enabled": true, "fingerprint": "chrome"},
				"reality":           map[string]any{"enabled": true, "public_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "short_id": "abcd"},
			},
		}
		raw, _ := json.Marshal(map[string]any{"singbox_config": cfg, "resource_kind": "outbound"})
		rec := postValidate(string(raw), true)
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
		}
		var resp struct {
			Valid        bool   `json:"valid"`
			ResourceKind string `json:"resource_kind"`
			Protocol     string `json:"protocol"`
			Tag          string `json:"tag"`
			Error        string `json:"error"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if !resp.Valid || resp.ResourceKind != "outbound" || resp.Protocol != "vless" || resp.Tag != "VLESS-MLKEM" {
			t.Fatalf("unexpected validation response: %+v", resp)
		}
	})

	t.Run("valid_wireguard_multi_peer_endpoint", func(t *testing.T) {
		cfg := map[string]any{
			"type":        "wireguard",
			"tag":         "WG-Multi",
			"mtu":         1280,
			"system":      false,
			"listen_port": 51820,
			"address":     []string{"172.16.0.2/32"},
			"private_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
			"peers": []map[string]any{
				{"address": "1.1.1.1", "port": 51820, "public_key": "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=", "allowed_ips": []string{"0.0.0.0/0"}},
				{"address": "2.2.2.2", "port": 51821, "public_key": "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=", "allowed_ips": []string{"::/0"}},
			},
		}
		raw, _ := json.Marshal(map[string]any{"singbox_config": cfg})
		rec := postValidate(string(raw), true)
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
		}
		var resp struct {
			Valid        bool   `json:"valid"`
			ResourceKind string `json:"resource_kind"`
			Error        string `json:"error"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &resp)
		if !resp.Valid || resp.ResourceKind != "endpoint" {
			t.Fatalf("expected valid wireguard endpoint, got %+v", resp)
		}
	})

	t.Run("invalid_singbox_schema_returns_structured_error", func(t *testing.T) {
		raw := `{"singbox_config":"{\"type\":\"vless\",\"tag\":\"Bad-VLESS\",\"server\":\"1.2.3.4\",\"server_port\":443,\"nonexistent_field\":123}"}`
		rec := postValidate(raw, true)
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200 with valid=false, got %d: %s", rec.Code, rec.Body.String())
		}
		var resp struct {
			Valid bool   `json:"valid"`
			Error string `json:"error"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &resp)
		if resp.Valid || resp.Error == "" {
			t.Fatalf("expected valid=false with diagnostic error, got %+v", resp)
		}
	})

	t.Run("reject_unauthenticated", func(t *testing.T) {
		rec := postValidate(`{"singbox_config":"{}"}`, false)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("expected 401, got %d", rec.Code)
		}
	})
}
