package handler

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestResolveClientTypeMultiClientWithSingboxDefault(t *testing.T) {
	cases := map[string]string{
		"sing-box":     "sing-box",
		"singbox":      "sing-box",
		"clash":        "clash",
		"mihomo":       "clash",
		"meowx":        "clash",
		"clashmeta":    "clashmeta",
		"shadowrocket": "shadowrocket",
		"sr":           "shadowrocket",
		"v2ray":        "v2ray",
		"v2rayn":       "v2ray",
		"uri":          "uri",
		"stash":        "stash",
		"surge":        "surge",
		"loon":         "loon",
		"qx":           "qx",
		"":             "sing-box",
		"auto":         "sing-box",
	}
	for raw, want := range cases {
		r := httptest.NewRequest(http.MethodGet, "/sub?t="+url.QueryEscape(raw), nil)
		if got := resolveClientType(r); got != want {
			t.Errorf("t=%q: got %q, want %q", raw, got, want)
		}
	}

	autoUACases := map[string]string{
		"SFI/1.14.0 (sing-box)":                   "sing-box",
		"Shadowrocket/2199 CFNetwork/1496.0.7":    "shadowrocket",
		"ClashVerge/v2.2.0":                       "clash",
		"mihomo/1.19.0":                           "clash",
		"FlClash/v0.8.8":                          "clash",
		"Stash/2.5.0 Clash/1.9.0":                 "stash",
		"Surge Mac/5.5.0":                         "surgemac",
		"Surge iOS/5.8.0":                         "surge",
		"Loon/3.2.0":                              "loon",
		"Quantumult%20X/1.4.0":                    "qx",
		"v2rayN/6.42":                             "v2ray",
		"v2rayNG/1.8.19":                          "v2ray",
		"Mozilla/5.0 (Macintosh) Safari/605.1.15": "sing-box",
		"curl/8.0":                                "sing-box",
	}
	for ua, want := range autoUACases {
		for _, path := range []string{"/sub?t=auto", "/sub"} {
			r := httptest.NewRequest(http.MethodGet, path, nil)
			r.Header.Set("User-Agent", ua)
			if got := resolveClientType(r); got != want {
				t.Errorf("%s with UA %q: got %q, want %q", path, ua, got, want)
			}
		}
	}
}

func TestDetectClientTypeFromUAFamilies(t *testing.T) {
	cases := map[string]string{
		"SFA/1.9.3 (sing-box 1.9.3)":           "sing-box",
		"SFI/1.11.0 (sing-box)":                "sing-box",
		"SFM/1.11.0":                           "sing-box",
		"SFT/1.14.0":                           "sing-box",
		"sing-box/1.14.12":                     "sing-box",
		"Karing/1.1.0":                         "sing-box",
		"Shadowrocket/2199 CFNetwork/1496.0.7": "shadowrocket",
		"Stash/2.5.0 Clash/1.9.0":              "stash",
		"Surge Mac/5.5.0":                      "surgemac",
		"Surge/5.8.0":                          "surge",
		"Loon/3.2.0":                           "loon",
		"Quantumult%20X/1.4.0":                 "qx",
		"Egern/1.20.0":                         "egern",
		"Surfboard/2.25.0":                     "surfboard",
		"v2rayN/6.42":                          "v2ray",
		"v2rayNG/1.8.19":                       "v2ray",
		"V2rayU/4.2.6":                         "v2ray",
		"v2rayA/2.2.5":                         "v2ray",
		"v2ray/5.16.1":                         "v2ray",
		"V2Box/5.0":                            "v2ray",
		"Happ/3.26.1":                          "v2ray",
		"NekoBox/1.3.0":                        "v2ray",
		"Hiddify/2.0.5":                        "v2ray",
		"mihomo/1.19.0":                        "clash",
		"Clash.Meta/1.18.0":                    "clash",
		"clash-verge/v2.2.0":                   "clash",
		"FlClash/v0.8.8":                       "clash",
		"curl/8.0":                             "",
		"Mozilla/5.0":                          "",
		"":                                     "",
	}
	for ua, want := range cases {
		if got := detectClientTypeFromUA(ua); got != want {
			t.Errorf("UA %q: got %q, want %q", ua, got, want)
		}
	}
}

func TestNormalizeClientTypeParityWithResolveClientType(t *testing.T) {
	cases := map[string]string{
		"":             "sing-box",
		"   ":          "sing-box",
		"auto":         "sing-box",
		"AUTO":         "sing-box",
		"singbox":      "sing-box",
		"SING-BOX":     "sing-box",
		"  singbox  ":  "sing-box",
		"clash":        "clash",
		"MiHoMo":       "clash",
		"meowx":        "clash",
		"clashmeta":    "clashmeta",
		"CLASH-META":   "clashmeta",
		"shadowrocket": "shadowrocket",
		"SR":           "shadowrocket",
		"v2ray":        "v2ray",
		"V2RayN":       "v2ray",
		"Surge":        "surge",
		"LOON":         "loon",
		"CustomClient": "customclient",
	}

	for raw, want := range cases {
		gotNorm := normalizeClientType(raw)
		if gotNorm != want {
			t.Errorf("normalizeClientType(%q) = %q, want %q", raw, gotNorm, want)
		}
		req := httptest.NewRequest(http.MethodGet, "/sub?t="+url.QueryEscape(raw), nil)
		gotResolved := resolveClientType(req)
		if gotResolved != gotNorm {
			t.Errorf("parity mismatch for %q: resolveClientType=%q, normalizeClientType=%q", raw, gotResolved, gotNorm)
		}
	}
}
