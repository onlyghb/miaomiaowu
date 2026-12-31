package singbox

import (
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"

	"github.com/MMWOrg/mmwX-plugins/proxyparser/substore"
)

func TestConvertSingboxToClashProxy_AllProtocols(t *testing.T) {
	tests := []struct {
		name     string
		sb       map[string]any
		wantType string
		check    func(t *testing.T, got map[string]any)
	}{
		{
			name: "shadowsocks with obfs and uot",
			sb: map[string]any{
				"type":         "shadowsocks",
				"tag":          "HK-SS",
				"server":       "1.2.3.4",
				"server_port":  8388,
				"method":       "2022-blake3-aes-128-gcm",
				"password":     "secret",
				"plugin":       "obfs-local",
				"plugin_opts":  "obfs=http;obfs-host=bing.com",
				"udp_over_tcp": map[string]any{"enabled": true, "version": 2},
			},
			wantType: "ss",
			check: func(t *testing.T, got map[string]any) {
				if got["cipher"] != "2022-blake3-aes-128-gcm" || got["password"] != "secret" {
					t.Errorf("unexpected ss credentials: %+v", got)
				}
				if got["plugin"] != "obfs" {
					t.Errorf("expected plugin=obfs, got %v", got["plugin"])
				}
				opts, _ := got["plugin-opts"].(map[string]any)
				if opts["mode"] != "http" || opts["host"] != "bing.com" {
					t.Errorf("unexpected plugin-opts: %+v", opts)
				}
				if got["udp-over-tcp"] != true || got["udp-over-tcp-version"] != 2 {
					t.Errorf("unexpected uot: %+v", got)
				}
			},
		},
		{
			name: "vless reality utls vision",
			sb: map[string]any{
				"type":        "vless",
				"tag":         "JP-Reality",
				"server":      "jp.example.com",
				"server_port": 443,
				"uuid":        "11111111-2222-3333-4444-555555555555",
				"flow":        "xtls-rprx-vision",
				"tls": map[string]any{
					"enabled":     true,
					"server_name": "www.microsoft.com",
					"utls":        map[string]any{"enabled": true, "fingerprint": "chrome"},
					"reality": map[string]any{
						"enabled":    true,
						"public_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
						"short_id":   "a1b2c3d4",
					},
				},
			},
			wantType: "vless",
			check: func(t *testing.T, got map[string]any) {
				if got["tls"] != true || got["servername"] != "www.microsoft.com" || got["flow"] != "xtls-rprx-vision" {
					t.Errorf("unexpected vless fields: %+v", got)
				}
				if got["client-fingerprint"] != "chrome" {
					t.Errorf("expected client-fingerprint=chrome, got %v", got["client-fingerprint"])
				}
				ro, _ := got["reality-opts"].(map[string]any)
				if ro["public-key"] != "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" || ro["short-id"] != "a1b2c3d4" {
					t.Errorf("unexpected reality-opts: %+v", ro)
				}
				if _, has := ro["support-x25519mlkem768"]; has {
					t.Errorf("unexpected support-x25519mlkem768 when curve_preferences unset: %+v", ro)
				}
			},
		},
		{
			name: "vless reality with curve_preferences X25519MLKEM768",
			sb: map[string]any{
				"type":        "vless",
				"tag":         "JP-Reality-MLKEM",
				"server":      "jp.example.com",
				"server_port": 443,
				"uuid":        "11111111-2222-3333-4444-555555555555",
				"flow":        "xtls-rprx-vision",
				"tls": map[string]any{
					"enabled":           true,
					"server_name":       "www.microsoft.com",
					"curve_preferences": []any{"X25519", "X25519MLKEM768"},
					"utls":              map[string]any{"enabled": true, "fingerprint": "chrome"},
					"reality": map[string]any{
						"enabled":    true,
						"public_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
						"short_id":   "a1b2c3d4",
					},
				},
			},
			wantType: "vless",
			check: func(t *testing.T, got map[string]any) {
				ro, _ := got["reality-opts"].(map[string]any)
				if ro["public-key"] != "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" || ro["short-id"] != "a1b2c3d4" {
					t.Errorf("unexpected reality-opts: %+v", ro)
				}
				if ro["support-x25519mlkem768"] != true {
					t.Errorf("expected reality-opts.support-x25519mlkem768=true, got %+v", ro)
				}
			},
		},
		{
			name: "vmess ws tls",
			sb: map[string]any{
				"type":        "vmess",
				"tag":         "US-VMess",
				"server":      "us.example.com",
				"server_port": 443,
				"uuid":        "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
				"alter_id":    0,
				"security":    "auto",
				"tls": map[string]any{
					"enabled":     true,
					"server_name": "us.example.com",
					"insecure":    true,
				},
				"transport": map[string]any{
					"type":                   "ws",
					"path":                   "/ws",
					"headers":                map[string]any{"Host": "cdn.example.com"},
					"max_early_data":         2048,
					"early_data_header_name": "Sec-WebSocket-Protocol",
				},
			},
			wantType: "vmess",
			check: func(t *testing.T, got map[string]any) {
				if got["network"] != "ws" || got["tls"] != true || got["skip-cert-verify"] != true {
					t.Errorf("unexpected vmess ws fields: %+v", got)
				}
				ws, _ := got["ws-opts"].(map[string]any)
				if ws["path"] != "/ws" || ws["max-early-data"] != 2048 {
					t.Errorf("unexpected ws-opts: %+v", ws)
				}
			},
		},
		{
			name: "trojan grpc",
			sb: map[string]any{
				"type":        "trojan",
				"tag":         "SG-Trojan",
				"server":      "sg.example.com",
				"server_port": 443,
				"password":    "trojan-pass",
				"tls":         map[string]any{"enabled": true, "server_name": "sg.example.com"},
				"transport":   map[string]any{"type": "grpc", "service_name": "grpc-svc"},
			},
			wantType: "trojan",
			check: func(t *testing.T, got map[string]any) {
				if got["sni"] != "sg.example.com" || got["network"] != "grpc" {
					t.Errorf("unexpected trojan fields: %+v", got)
				}
				grpcOpts, _ := got["grpc-opts"].(map[string]any)
				if grpcOpts["grpc-service-name"] != "grpc-svc" {
					t.Errorf("unexpected grpc-opts: %+v", grpcOpts)
				}
			},
		},
		{
			name: "hysteria2 port hopping and obfs",
			sb: map[string]any{
				"type":         "hysteria2",
				"tag":          "HY2-Node",
				"server":       "hy2.example.com",
				"server_port":  443,
				"server_ports": []any{"20000:30000", "40000:40000"},
				"hop_interval": "30s",
				"up_mbps":      50,
				"down_mbps":    200,
				"password":     "hy2-pw",
				"obfs":         map[string]any{"type": "salamander", "password": "obfs-pw"},
				"tls":          map[string]any{"enabled": true, "server_name": "hy2.example.com", "alpn": []any{"h3"}},
			},
			wantType: "hysteria2",
			check: func(t *testing.T, got map[string]any) {
				if got["ports"] != "20000-30000,40000" {
					t.Errorf("ports = %v, want 20000-30000,40000", got["ports"])
				}
				if got["hop-interval"] != "30" || got["obfs"] != "salamander" || got["obfs-password"] != "obfs-pw" {
					t.Errorf("unexpected hy2 fields: %+v", got)
				}
			},
		},
		{
			name: "tuic v5",
			sb: map[string]any{
				"type":               "tuic",
				"tag":                "TUIC-Node",
				"server":             "tuic.example.com",
				"server_port":        443,
				"uuid":               "11111111-1111-1111-1111-111111111111",
				"password":           "tuic-pw",
				"congestion_control": "bbr",
				"zero_rtt_handshake": true,
				"tls":                map[string]any{"enabled": true, "server_name": "tuic.example.com", "alpn": []any{"h3"}},
			},
			wantType: "tuic",
			check: func(t *testing.T, got map[string]any) {
				if got["congestion-controller"] != "bbr" || got["reduce-rtt"] != true || got["version"] != 5 {
					t.Errorf("unexpected tuic fields: %+v", got)
				}
			},
		},
		{
			name: "anytls with reality",
			sb: map[string]any{
				"type":                        "anytls",
				"tag":                         "AnyTLS-Node",
				"server":                      "any.example.com",
				"server_port":                 443,
				"password":                    "any-pw",
				"idle_session_check_interval": "30s",
				"idle_session_timeout":        "60s",
				"min_idle_session":            5,
				"tls": map[string]any{
					"enabled":     true,
					"server_name": "any.example.com",
				},
			},
			wantType: "anytls",
			check: func(t *testing.T, got map[string]any) {
				if got["idle-session-check-interval"] != 30 || got["idle-session-timeout"] != 60 || got["min-idle-session"] != 5 {
					t.Errorf("unexpected anytls fields: %+v", got)
				}
			},
		},
		{
			name: "wireguard 1.14 endpoint",
			sb: map[string]any{
				"type":        "wireguard",
				"tag":         "WG-EP",
				"address":     []any{"10.0.0.2/32", "fd00::2/128"},
				"private_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
				"mtu":         1280,
				"peers": []any{
					map[string]any{
						"address":                       "wg.example.com",
						"port":                          51820,
						"public_key":                    "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=",
						"pre_shared_key":                "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=",
						"allowed_ips":                   []any{"0.0.0.0/0", "::/0"},
						"reserved":                      []any{1, 2, 3},
						"persistent_keepalive_interval": 25,
					},
				},
			},
			wantType: "wireguard",
			check: func(t *testing.T, got map[string]any) {
				if got["server"] != "wg.example.com" || got["port"] != 51820 {
					t.Errorf("unexpected wg server/port: %+v", got)
				}
				if got["ip"] != "10.0.0.2" || got["ipv6"] != "fd00::2" {
					t.Errorf("expected bare IPv4/IPv6 without CIDR, got ip=%v ipv6=%v", got["ip"], got["ipv6"])
				}
				if got["public-key"] != "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=" || got["pre-shared-key"] != "CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC=" {
					t.Errorf("unexpected wg keys: %+v", got)
				}
				if got["persistent-keepalive"] != 25 || got["mtu"] != 1280 {
					t.Errorf("unexpected wg keepalive/mtu: %+v", got)
				}
			},
		},
		{
			name: "snell v4 with obfs and detour",
			sb: map[string]any{
				"type":        "snell",
				"tag":         "Snell-Node",
				"server":      "snell.example.com",
				"server_port": 6160,
				"psk":         "psk-secret",
				"version":     4,
				"obfs_mode":   "http",
				"obfs_host":   "bing.com",
				"detour":      "Relay-Group",
			},
			wantType: "snell",
			check: func(t *testing.T, got map[string]any) {
				if got["psk"] != "psk-secret" || got["version"] != 4 || got["dialer-proxy"] != "Relay-Group" {
					t.Errorf("unexpected snell fields: %+v", got)
				}
				obfs, _ := got["obfs-opts"].(map[string]any)
				if obfs["mode"] != "http" || obfs["host"] != "bing.com" {
					t.Errorf("unexpected obfs-opts: %+v", obfs)
				}
			},
		},
		{
			name: "httpupgrade transport",
			sb: map[string]any{
				"type":        "vless",
				"tag":         "VLESS-HU",
				"server":      "hu.example.com",
				"server_port": 443,
				"uuid":        "11111111-2222-3333-4444-555555555555",
				"tls":         map[string]any{"enabled": true, "server_name": "hu.example.com"},
				"transport":   map[string]any{"type": "httpupgrade", "path": "/hu", "host": "cdn.example.com"},
			},
			wantType: "vless",
			check: func(t *testing.T, got map[string]any) {
				ws, _ := got["ws-opts"].(map[string]any)
				if got["network"] != "ws" || ws["v2ray-http-upgrade"] != true || ws["path"] != "/hu" {
					t.Errorf("unexpected httpupgrade fields: %+v", got)
				}
			},
		},
	}

	var allClashProxies []substore.Proxy
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ConvertSingboxToClashProxy(tc.sb)
			if err != nil {
				t.Fatalf("ConvertSingboxToClashProxy failed: %v", err)
			}
			if got["type"] != tc.wantType {
				t.Fatalf("type = %v, want %q", got["type"], tc.wantType)
			}
			tc.check(t, got)
			allClashProxies = append(allClashProxies, substore.Proxy(got))
		})
	}

	// Verify converted proxies cleanly feed into ClashMeta, Shadowrocket, V2Ray, and URI producers!
	cmOut, err := substore.NewClashMetaProducer().Produce(allClashProxies, "", &substore.ProduceOptions{})
	if err != nil || !strings.Contains(cmOut.(string), "JP-Reality") || !strings.Contains(cmOut.(string), "WG-EP") {
		t.Fatalf("ClashMetaProducer failed or dropped expected nodes: err=%v out=%v", err, cmOut)
	}

	srOut, err := substore.NewShadowrocketProducer().Produce(allClashProxies, "", &substore.ProduceOptions{})
	if err != nil || !strings.Contains(srOut.(string), "JP-Reality") || !strings.Contains(srOut.(string), "HY2-Node") {
		t.Fatalf("ShadowrocketProducer failed or dropped expected nodes: err=%v out=%v", err, srOut)
	}

	v2Out, err := substore.NewV2RayProducer().Produce(allClashProxies, "", &substore.ProduceOptions{})
	if err != nil {
		t.Fatalf("V2RayProducer failed: %v", err)
	}
	decoded, err := base64.StdEncoding.DecodeString(v2Out.(string))
	if err != nil {
		t.Fatalf("base64 decode v2ray output: %v", err)
	}
	uriText := string(decoded)
	for _, prefix := range []string{"ss://", "vless://", "vmess://", "trojan://", "hysteria2://", "tuic://", "anytls://", "wireguard://"} {
		if !strings.Contains(uriText, prefix) {
			t.Errorf("expected V2Ray/URI output to contain %q, got:\n%s", prefix, uriText)
		}
	}
}

func TestExtractNodesFromSingboxConfig(t *testing.T) {
	cfg := map[string]any{
		"outbounds": []any{
			map[string]any{"type": "selector", "tag": "PROXY", "outbounds": []any{"HK", "Landing"}},
			map[string]any{"type": "urltest", "tag": "Relay", "outbounds": []any{"HK"}, "interval": "5m"},
			map[string]any{"type": "direct", "tag": "DIRECT"},
			map[string]any{"type": "shadowsocks", "tag": "HK", "server": "1.1.1.1", "server_port": 443, "method": "aes-128-gcm", "password": "p"},
			map[string]any{"type": "shadowsocks", "tag": "Landing", "server": "2.2.2.2", "server_port": 443, "method": "aes-128-gcm", "password": "p", "detour": "Relay"},
		},
		"endpoints": []any{
			map[string]any{"type": "wireguard", "tag": "WG", "address": []any{"10.0.0.2/32"}, "private_key": "k", "peers": []any{map[string]any{"address": "3.3.3.3", "port": 51820, "public_key": "pk"}}},
		},
	}
	raw, _ := json.Marshal(cfg)
	nodes, relays, ok := ExtractNodesFromSingboxConfig(raw)
	if !ok {
		t.Fatal("expected ok=true for sing-box JSON")
	}
	if len(nodes) != 3 {
		t.Fatalf("expected 3 proxy nodes (HK, Landing, WG), got %d: %+v", len(nodes), nodes)
	}
	if len(relays) != 1 || relays[0]["name"] != "Relay" {
		t.Fatalf("expected 1 relay group 'Relay', got %+v", relays)
	}

	if _, _, ok := ExtractNodesFromSingboxConfig([]byte("proxies:\n  - name: a\n")); ok {
		t.Fatal("expected ok=false for Clash YAML")
	}
}
