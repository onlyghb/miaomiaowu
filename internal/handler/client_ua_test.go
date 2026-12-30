package handler

import (
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
)

func TestResolveClientTypeSingboxAndV2Ray(t *testing.T) {
	cases := map[string]string{
		"sing-box": "sing-box",
		"singbox":  "sing-box",
		"v2ray":    "v2ray",
		"uri":      "uri",
		"":         "sing-box",
		"auto":     "sing-box",
	}
	for raw, want := range cases {
		r := httptest.NewRequest(http.MethodGet, "/sub?t="+url.QueryEscape(raw), nil)
		if got := resolveClientType(r); got != want {
			t.Errorf("t=%q: got %q, want %q", raw, got, want)
		}
	}
	r := httptest.NewRequest(http.MethodGet, "/sub?t=auto", nil)
	r.Header.Set("User-Agent", "v2rayNG/1.8.19")
	if got := resolveClientType(r); got != "v2ray" {
		t.Errorf("t=auto with v2rayNG UA: got %q, want v2ray", got)
	}
}

func TestDetectClientTypeFromUAFamilies(t *testing.T) {
	cases := map[string]string{
		"SFA/1.9.3 (sing-box 1.9.3)": "sing-box",
		"SFI/1.11.0 (sing-box)":      "sing-box",
		"SFM/1.11.0":                 "sing-box",
		"sing-box/1.11.0":            "sing-box",
		"v2rayN/6.42":                "v2ray",
		"v2rayNG/1.8.19":             "v2ray",
		"V2rayU/4.2.6":               "v2ray",
		"v2rayA/2.2.5":               "v2ray",
		"v2ray/5.16.1":               "v2ray",
		"Happ/3.26.1":                "v2ray",
		"curl/8.0":                   "",
		"":                           "",
	}
	for ua, want := range cases {
		if got := detectClientTypeFromUA(ua); got != want {
			t.Errorf("UA %q: got %q, want %q", ua, got, want)
		}
	}
}
