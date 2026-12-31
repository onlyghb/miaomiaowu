package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

func sampleSingboxVLESSRealityProxy() map[string]any {
	return map[string]any{
		"type":        "vless",
		"tag":         "JP-Reality",
		"server":      "jp.example.com",
		"server_port": 443,
		"uuid":        "11111111-2222-3333-4444-555555555555",
		"flow":        "xtls-rprx-vision",
		"tls": map[string]any{
			"enabled":           true,
			"server_name":       "www.microsoft.com",
			"curve_preferences": []any{"X25519MLKEM768"},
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
	}
}

func sampleLegacyClashSSProxy() map[string]any {
	return map[string]any{
		"name":     "HK-Legacy",
		"type":     "ss",
		"server":   "1.1.1.1",
		"port":     8388,
		"cipher":   "aes-128-gcm",
		"password": "secret",
	}
}

func TestTempSubscriptionAccess_SingboxDefaultForSingboxClients(t *testing.T) {
	SetBlockUnknownSubscriptionUA(false)
	t.Cleanup(func() { SetBlockUnknownSubscriptionUA(false) })

	h := NewTempSubscriptionAccessHandler(nil)
	userAgents := []string{
		"sing-box/1.14.0",
		"SFI/1.14.0 (iOS)",
		"SFM/1.14.0 (macOS)",
		"SFA/1.14.0 (Android)",
	}

	for _, ua := range userAgents {
		t.Run(ua, func(t *testing.T) {
			sub := tempSubStore.CreateFor("", []any{
				sampleSingboxVLESSRealityProxy(),
				sampleLegacyClashSSProxy(),
			}, 1, 60)

			req := httptest.NewRequest(http.MethodGet, "/t/"+sub.ID, nil)
			req.Header.Set("User-Agent", ua)
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)

			if rec.Code != http.StatusOK {
				t.Fatalf("UA %q: expected 200, got %d: %s", ua, rec.Code, rec.Body.String())
			}
			if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
				t.Fatalf("UA %q: expected application/json Content-Type, got %q", ua, ct)
			}

			var cfg map[string]any
			if err := json.Unmarshal(rec.Body.Bytes(), &cfg); err != nil {
				t.Fatalf("UA %q: response is not valid JSON: %v\n%s", ua, err, rec.Body.String())
			}
			if cfg["$schema"] != "https://sing-box.sagernet.org/schema/1.14.json" {
				t.Fatalf("UA %q: expected sing-box 1.14 $schema, got %v", ua, cfg["$schema"])
			}

			outbounds, _ := cfg["outbounds"].([]any)
			foundTags := map[string]bool{}
			for _, item := range outbounds {
				if m, ok := item.(map[string]any); ok {
					if tag, _ := m["tag"].(string); tag != "" {
						foundTags[tag] = true
					}
				}
			}
			if !foundTags["JP-Reality"] || !foundTags["HK-Legacy"] {
				t.Fatalf("UA %q: expected both JP-Reality and HK-Legacy outbounds, got tags=%v", ua, foundTags)
			}
		})
	}
}

func TestTempSubscriptionAccess_ClashYAMLFallback(t *testing.T) {
	SetBlockUnknownSubscriptionUA(false)
	t.Cleanup(func() { SetBlockUnknownSubscriptionUA(false) })

	h := NewTempSubscriptionAccessHandler(nil)
	cases := []struct {
		name  string
		query string
		ua    string
	}{
		{name: "explicit_query_t_clash", query: "?t=clash", ua: "sing-box/1.14.0"},
		{name: "explicit_query_t_clashmeta", query: "?t=clashmeta", ua: "SFI/1.14.0"},
		{name: "mihomo_user_agent", query: "", ua: "mihomo/1.19.0"},
		{name: "clash_meta_android_ua", query: "", ua: "ClashMetaForAndroid/2.10.0"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			sub := tempSubStore.CreateFor("", []any{
				sampleSingboxVLESSRealityProxy(),
				sampleLegacyClashSSProxy(),
			}, 1, 60)

			req := httptest.NewRequest(http.MethodGet, "/t/"+sub.ID+tc.query, nil)
			req.Header.Set("User-Agent", tc.ua)
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, req)

			if rec.Code != http.StatusOK {
				t.Fatalf("%s: expected 200, got %d: %s", tc.name, rec.Code, rec.Body.String())
			}
			if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/plain") {
				t.Fatalf("%s: expected text/plain Content-Type, got %q", tc.name, ct)
			}

			var parsed struct {
				Proxies []map[string]any `yaml:"proxies"`
			}
			if err := yaml.Unmarshal(rec.Body.Bytes(), &parsed); err != nil {
				t.Fatalf("%s: invalid YAML: %v\n%s", tc.name, err, rec.Body.String())
			}
			if len(parsed.Proxies) != 2 {
				t.Fatalf("%s: expected 2 proxies, got %d: %+v", tc.name, len(parsed.Proxies), parsed.Proxies)
			}

			if parsed.Proxies[0]["name"] != "JP-Reality" || parsed.Proxies[0]["type"] != "vless" {
				t.Fatalf("%s: unexpected converted sing-box proxy: %+v", tc.name, parsed.Proxies[0])
			}
			ro, _ := parsed.Proxies[0]["reality-opts"].(map[string]any)
			if ro["support-x25519mlkem768"] != true {
				t.Fatalf("%s: expected reality-opts.support-x25519mlkem768=true, got %+v", tc.name, ro)
			}
			if parsed.Proxies[1]["name"] != "HK-Legacy" || parsed.Proxies[1]["type"] != "ss" {
				t.Fatalf("%s: unexpected legacy clash proxy: %+v", tc.name, parsed.Proxies[1])
			}
		})
	}
}

func TestTempSubscriptionAccess_BlockUnknownSubscriptionUA(t *testing.T) {
	SetBlockUnknownSubscriptionUA(true)
	t.Cleanup(func() { SetBlockUnknownSubscriptionUA(false) })

	h := NewTempSubscriptionAccessHandler(nil)
	sub := tempSubStore.CreateFor("", []any{sampleSingboxVLESSRealityProxy()}, 1, 60)

	// Unknown UA must be rejected with 403 and must NOT consume max_access=1
	blockedReq := httptest.NewRequest(http.MethodGet, "/t/"+sub.ID, nil)
	blockedReq.Header.Set("User-Agent", "Mozilla/5.0")
	blockedRec := httptest.NewRecorder()
	h.ServeHTTP(blockedRec, blockedReq)
	if blockedRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for unknown UA when blocking enabled, got %d: %s", blockedRec.Code, blockedRec.Body.String())
	}

	// Known sing-box UA should still succeed because max_access was not consumed
	allowedReq := httptest.NewRequest(http.MethodGet, "/t/"+sub.ID, nil)
	allowedReq.Header.Set("User-Agent", "sing-box/1.14.0")
	allowedRec := httptest.NewRecorder()
	h.ServeHTTP(allowedRec, allowedReq)
	if allowedRec.Code != http.StatusOK {
		t.Fatalf("expected 200 after blocked unknown UA (max_access preserved), got %d: %s", allowedRec.Code, allowedRec.Body.String())
	}
}

func TestTempSubscriptionAccess_SkipsMalformedAndErrorsIfNoneValid(t *testing.T) {
	SetBlockUnknownSubscriptionUA(false)
	t.Cleanup(func() { SetBlockUnknownSubscriptionUA(false) })

	h := NewTempSubscriptionAccessHandler(nil)

	// Mix of malformed/empty entries and one valid node -> succeeds
	subMixed := tempSubStore.CreateFor("", []any{
		nil,
		"not-a-map",
		map[string]any{},
		map[string]any{"type": "vless", "tag": "bad-vless", "unknown_field": true},
		sampleSingboxVLESSRealityProxy(),
	}, 1, 60)
	req := httptest.NewRequest(http.MethodGet, "/t/"+subMixed.ID, nil)
	req.Header.Set("User-Agent", "SFA/1.14.0")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 when at least one valid node remains, got %d: %s", rec.Code, rec.Body.String())
	}

	// Only malformed/empty entries -> HTTP 500 (sing-box)
	subEmpty := tempSubStore.CreateFor("", []any{
		nil,
		"bad",
		map[string]any{},
		map[string]any{"type": "vless", "tag": "bad-vless", "unknown_field": true},
	}, 1, 60)
	req500 := httptest.NewRequest(http.MethodGet, "/t/"+subEmpty.ID, nil)
	req500.Header.Set("User-Agent", "sing-box/1.14.0")
	rec500 := httptest.NewRecorder()
	h.ServeHTTP(rec500, req500)
	if rec500.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 when no valid sing-box nodes remain, got %d: %s", rec500.Code, rec500.Body.String())
	}

	// Only malformed/empty entries -> HTTP 500 (clash)
	subEmptyClash := tempSubStore.CreateFor("", []any{
		nil,
		map[string]any{},
		map[string]any{"type": "selector", "tag": "not-a-proxy"},
	}, 1, 60)
	reqClash500 := httptest.NewRequest(http.MethodGet, "/t/"+subEmptyClash.ID+"?t=clash", nil)
	reqClash500.Header.Set("User-Agent", "mihomo/1.19.0")
	recClash500 := httptest.NewRecorder()
	h.ServeHTTP(recClash500, reqClash500)
	if recClash500.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500 when no valid clash proxies remain, got %d: %s", recClash500.Code, recClash500.Body.String())
	}
}
