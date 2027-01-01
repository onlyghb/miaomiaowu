package handler

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/storage"
	"miaomiaowu/internal/validator"
)

func TestMultiClientDeliveryFromDynamicSingboxNodes(t *testing.T) {
	t.Chdir(t.TempDir())
	repo := relayTestRepo(t)
	ctx := context.Background()

	if err := repo.CreateUser(ctx, "admin", "", "", "h", storage.RoleAdmin, ""); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.GetOrCreateUserToken(ctx, "admin"); err != nil {
		t.Fatal(err)
	}
	userCode, err := repo.GetEffectiveUserShortCode(ctx, "admin")
	if err != nil {
		t.Fatal(err)
	}

	relayMember := mustNode(t, repo, storage.Node{
		Username:      "admin",
		NodeName:      "HK-SS",
		Protocol:      "shadowsocks",
		SingboxConfig: `{"type":"shadowsocks","tag":"HK-SS","server":"1.1.1.1","server_port":8388,"method":"aes-128-gcm","password":"pass"}`,
		ResourceKind:  "outbound",
		Enabled:       true,
		Tags:          []string{"prod"},
	})
	mustNode(t, repo, storage.Node{
		Username:          "admin",
		NodeName:          "JP-Reality",
		Protocol:          "vless",
		SingboxConfig:     `{"type":"vless","tag":"JP-Reality","server":"jp.example.com","server_port":443,"uuid":"11111111-2222-3333-4444-555555555555","flow":"xtls-rprx-vision","tls":{"enabled":true,"server_name":"www.microsoft.com","utls":{"enabled":true,"fingerprint":"chrome"},"reality":{"enabled":true,"public_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","short_id":"a1b2"}}}`,
		ResourceKind:      "outbound",
		Enabled:           true,
		Tags:              []string{"prod"},
		RelayGroupName:    "Relay-Auto",
		RelayGroupNodeIDs: []int64{relayMember.ID},
	})
	mustNode(t, repo, storage.Node{
		Username:      "admin",
		NodeName:      "US-HY2",
		Protocol:      "hysteria2",
		SingboxConfig: `{"type":"hysteria2","tag":"US-HY2","server":"hy2.example.com","server_port":443,"password":"hy2-password","tls":{"enabled":true,"server_name":"hy2.example.com"}}`,
		ResourceKind:  "outbound",
		Enabled:       true,
		Tags:          []string{"prod"},
	})
	mustNode(t, repo, storage.Node{
		Username:      "admin",
		NodeName:      "WG-EP",
		Protocol:      "wireguard",
		SingboxConfig: `{"type":"wireguard","tag":"WG-EP","address":["10.0.0.2/32"],"private_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","peers":[{"address":"wg.example.com","port":51820,"public_key":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=","allowed_ips":["0.0.0.0/0"]}]}`,
		ResourceKind:  "endpoint",
		Enabled:       true,
		Tags:          []string{"prod"},
	})

	// Bind a sing-box template to verify sing-box uses the template while other clients still dynamically convert all nodes.
	if err := os.MkdirAll(storage.RuleTemplatesDir(), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(storage.RuleTemplatesDir(), "custom.json"), []byte(sbTestTemplate), 0o644); err != nil {
		t.Fatal(err)
	}

	sf, err := repo.CreateSubscribeFile(ctx, storage.SubscribeFile{
		Name:             "main-sub",
		Filename:         "main-sub.yaml",
		Type:             storage.SubscribeTypeCreate,
		AllNodes:         true,
		TemplateFilename: "custom.json",
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := repo.SetUserSubscriptions(ctx, "admin", []int64{sf.ID}); err != nil {
		t.Fatal(err)
	}

	shortLink := NewShortLinkHandler(repo, NewSubscriptionHandlerConcrete(repo, storage.SubscribesDir()))
	fetch := func(query, ua string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/"+sf.FileShortCode+userCode+query, nil)
		if ua != "" {
			req.Header.Set("User-Agent", ua)
		}
		rec := httptest.NewRecorder()
		if !shortLink.TryServe(rec, req) {
			t.Fatalf("short link not handled for %s", query)
		}
		if rec.Code != http.StatusOK {
			t.Fatalf("query=%q ua=%q: status=%d body=%s", query, ua, rec.Code, rec.Body.String())
		}
		return rec
	}

	t.Run("sing-box primary default for auto and unknown UA", func(t *testing.T) {
		for _, ua := range []string{"SFI/1.14.0 (sing-box 1.14.12)", "Mozilla/5.0"} {
			rec := fetch("?t=auto", ua)
			if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
				t.Fatalf("ua=%q: want application/json, got %q", ua, ct)
			}
			var doc map[string]any
			if err := json.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
				t.Fatalf("ua=%q: invalid json: %v\n%s", ua, err, rec.Body.String())
			}
			if _, ok := doc["outbounds"]; !ok {
				t.Fatalf("ua=%q: missing outbounds", ua)
			}
		}
	})

	t.Run("clash auto UA and explicit t=clash", func(t *testing.T) {
		for _, tc := range []struct{ query, ua string }{
			{"?t=auto", "ClashVerge/v2.2.0"},
			{"?t=auto", "mihomo/1.19.0"},
			{"?t=clash", "Mozilla/5.0"},
		} {
			rec := fetch(tc.query, tc.ua)
			if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/yaml") {
				t.Fatalf("%+v: want text/yaml, got %q", tc, ct)
			}
			var cfg struct {
				Proxies []map[string]any `yaml:"proxies"`
				Groups  []struct {
					Name    string   `yaml:"name"`
					Type    string   `yaml:"type"`
					Proxies []string `yaml:"proxies"`
				} `yaml:"proxy-groups"`
				Rules []string `yaml:"rules"`
			}
			if err := yaml.Unmarshal(rec.Body.Bytes(), &cfg); err != nil {
				t.Fatalf("%+v: invalid clash yaml: %v\n%s", tc, err, rec.Body.String())
			}
			if len(cfg.Proxies) != 4 {
				t.Fatalf("%+v: expected 4 proxies, got %d:\n%s", tc, len(cfg.Proxies), rec.Body.String())
			}
			if len(cfg.Groups) < 3 || len(cfg.Rules) == 0 {
				t.Fatalf("%+v: expected proxy-groups (including relay group) and rules, got groups=%+v rules=%v", tc, cfg.Groups, cfg.Rules)
			}
			foundRelay := false
			for _, g := range cfg.Groups {
				if g.Name == "Relay-Auto" && g.Type == "url-test" {
					foundRelay = true
				}
			}
			if !foundRelay {
				t.Fatalf("%+v: missing Relay-Auto group in Clash YAML:\n%s", tc, rec.Body.String())
			}
		}
	})

	t.Run("shadowrocket auto UA and explicit t=shadowrocket", func(t *testing.T) {
		for _, tc := range []struct{ query, ua string }{
			{"?t=auto", "Shadowrocket/2199 CFNetwork/1496.0.7 Darwin/23.5.0"},
			{"?t=shadowrocket", "Mozilla/5.0"},
		} {
			rec := fetch(tc.query, tc.ua)
			if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/plain") {
				t.Fatalf("%+v: want text/plain, got %q", tc, ct)
			}
			body := rec.Body.String()
			if strings.Contains(body, "[General]") || strings.Contains(body, "proxy-groups:") {
				t.Fatalf("%+v: Shadowrocket Subscribe should get node list only, not full conf:\n%s", tc, body)
			}
			var doc struct {
				Proxies []map[string]any `yaml:"proxies"`
			}
			if err := yaml.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
				t.Fatalf("%+v: invalid shadowrocket yaml: %v\n%s", tc, err, body)
			}
			if len(doc.Proxies) != 4 {
				t.Fatalf("%+v: expected 4 proxies in Shadowrocket output, got %d:\n%s", tc, len(doc.Proxies), body)
			}
		}
	})

	t.Run("v2rayN auto UA, t=v2ray base64, and t=uri plaintext", func(t *testing.T) {
		for _, tc := range []struct{ query, ua string }{
			{"?t=auto", "v2rayN/6.42"},
			{"?t=v2ray", "Mozilla/5.0"},
		} {
			rec := fetch(tc.query, tc.ua)
			if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/plain") {
				t.Fatalf("%+v: want text/plain, got %q", tc, ct)
			}
			decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(rec.Body.String()))
			if err != nil {
				t.Fatalf("%+v: invalid base64: %v\n%s", tc, err, rec.Body.String())
			}
			uriText := string(decoded)
			for _, want := range []string{"ss://", "vless://", "hysteria2://", "wireguard://"} {
				if !strings.Contains(uriText, want) {
					t.Errorf("%+v: missing %q in decoded v2ray URIs:\n%s", tc, want, uriText)
				}
			}
		}

		uriRec := fetch("?t=uri", "Mozilla/5.0")
		for _, want := range []string{"ss://", "vless://", "hysteria2://", "wireguard://"} {
			if !strings.Contains(uriRec.Body.String(), want) {
				t.Errorf("t=uri missing %q:\n%s", want, uriRec.Body.String())
			}
		}
	})
}

func TestMultiClientDeliveryFromStaticSingboxAndClashFiles(t *testing.T) {
	dir := t.TempDir()
	repo := relayTestRepo(t)
	ctx := context.Background()
	if err := repo.CreateUser(ctx, "admin", "", "", "h", storage.RoleAdmin, ""); err != nil {
		t.Fatal(err)
	}

	subDir := filepath.Join(dir, "subscribes")
	if err := os.MkdirAll(subDir, 0o755); err != nil {
		t.Fatal(err)
	}

	// 1. Static sing-box JSON subscription file
	sbStatic, err := buildSingboxConfigFromNodes([]singboxNodeInput{
		{
			Tag:          "Static-SS",
			ResourceKind: "outbound",
			Data:         map[string]any{"type": "shadowsocks", "tag": "Static-SS", "server": "9.9.9.9", "server_port": 8388, "method": "aes-128-gcm", "password": "pw"},
			Selectable:   true,
		},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(subDir, "static_sb.yaml"), sbStatic, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CreateSubscribeFile(ctx, storage.SubscribeFile{
		Name: "static-sb", Filename: "static_sb.yaml", Type: storage.SubscribeTypeUpload,
	}); err != nil {
		t.Fatal(err)
	}

	// 2. Static Clash YAML file with proxy-groups + snell v6 (should be filtered for clash, kept for sing-box)
	clashStatic := `proxies:
  - {name: Static-HK, type: ss, server: 8.8.8.8, port: 443, cipher: aes-128-gcm, password: pw}
  - {name: Snell-V6, type: snell, server: 7.7.7.7, port: 443, psk: k, version: 6}
proxy-groups:
  - {name: Custom-Group, type: select, proxies: [Static-HK, Snell-V6]}
rules:
  - MATCH,Custom-Group
`
	if err := os.WriteFile(filepath.Join(subDir, "static_clash.yaml"), []byte(clashStatic), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CreateSubscribeFile(ctx, storage.SubscribeFile{
		Name: "static-clash", Filename: "static_clash.yaml", Type: storage.SubscribeTypeUpload,
	}); err != nil {
		t.Fatal(err)
	}

	h := NewSubscriptionHandlerConcrete(repo, subDir)
	call := func(filename, tParam string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/?filename="+filename+"&t="+tParam, nil)
		req = req.WithContext(auth.ContextWithUsername(ctx, "admin"))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s t=%s: status=%d body=%s", filename, tParam, rec.Code, rec.Body.String())
		}
		return rec
	}

	// Static sing-box JSON -> sing-box, clash, shadowrocket, v2ray all work
	sbRec := call("static_sb.yaml", "sing-box")
	if res := validator.ValidateSingboxConfig(sbRec.Body.Bytes()); !res.Valid {
		t.Fatalf("static sing-box output invalid: %+v", res.Issues)
	}
	clashFromSB := call("static_sb.yaml", "clash")
	if !strings.Contains(clashFromSB.Body.String(), "Static-SS") || !strings.Contains(clashFromSB.Body.String(), "proxy-groups:") {
		t.Fatalf("clash from static sing-box missing expected content:\n%s", clashFromSB.Body.String())
	}
	srFromSB := call("static_sb.yaml", "shadowrocket")
	if !strings.Contains(srFromSB.Body.String(), "Static-SS") {
		t.Fatalf("shadowrocket from static sing-box missing Static-SS:\n%s", srFromSB.Body.String())
	}
	v2FromSB := call("static_sb.yaml", "v2ray")
	decoded, err := base64.StdEncoding.DecodeString(strings.TrimSpace(v2FromSB.Body.String()))
	if err != nil || !strings.Contains(string(decoded), "ss://") {
		t.Fatalf("v2ray from static sing-box invalid: err=%v decoded=%q", err, string(decoded))
	}

	// Static Clash YAML -> clash preserves Custom-Group and strips Snell v6; sing-box gets valid 1.14 config
	clashPreserved := call("static_clash.yaml", "clash")
	if !strings.Contains(clashPreserved.Body.String(), "Custom-Group") {
		t.Fatalf("static clash YAML should preserve Custom-Group:\n%s", clashPreserved.Body.String())
	}
	if strings.Contains(clashPreserved.Body.String(), "Snell-V6") {
		t.Fatalf("static clash YAML should strip Snell v6 for mihomo safety:\n%s", clashPreserved.Body.String())
	}
	srFromClash := call("static_clash.yaml", "shadowrocket")
	if !strings.Contains(srFromClash.Body.String(), "Static-HK") || !strings.Contains(srFromClash.Body.String(), "Snell-V6") {
		t.Fatalf("shadowrocket should keep Static-HK and Snell-V6:\n%s", srFromClash.Body.String())
	}
	sbFromClash := call("static_clash.yaml", "sing-box")
	if !strings.Contains(sbFromClash.Body.String(), "Static-HK") || !strings.Contains(sbFromClash.Body.String(), `"$schema"`) {
		t.Fatalf("sing-box from static clash invalid:\n%s", sbFromClash.Body.String())
	}
}
