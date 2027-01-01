package singbox

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestValidateNodeJSON_OutboundsAndEndpoints(t *testing.T) {
	tests := []struct {
		name         string
		raw          string
		kind         string
		wantKind     string
		wantProtocol string
		wantErr      bool
	}{
		{
			name:         "valid shadowsocks outbound",
			raw:          `{"type":"shadowsocks","tag":"ss-1","server":"1.2.3.4","server_port":8388,"method":"aes-128-gcm","password":"secret"}`,
			wantKind:     ResourceKindOutbound,
			wantProtocol: "shadowsocks",
		},
		{
			name:         "valid vless reality outbound",
			raw:          `{"type":"vless","tag":"vless-1","server":"example.com","server_port":443,"uuid":"11111111-1111-1111-1111-111111111111","tls":{"enabled":true,"server_name":"www.microsoft.com","utls":{"enabled":true,"fingerprint":"chrome"},"reality":{"enabled":true,"public_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","short_id":"0123456789abcdef"}}}`,
			wantKind:     ResourceKindOutbound,
			wantProtocol: "vless",
		},
		{
			name:         "valid hysteria2 outbound",
			raw:          `{"type":"hysteria2","tag":"hy2-1","server":"example.com","server_port":443,"password":"secret","tls":{"enabled":true,"server_name":"example.com"}}`,
			wantKind:     ResourceKindOutbound,
			wantProtocol: "hysteria2",
		},
		{
			name:         "valid snell outbound",
			raw:          `{"type":"snell","tag":"snell-1","server":"example.com","server_port":443,"psk":"secret","version":4}`,
			wantKind:     ResourceKindOutbound,
			wantProtocol: "snell",
		},
		{
			name:         "valid wireguard endpoint",
			raw:          `{"type":"wireguard","tag":"wg-ep","address":["10.0.0.2/32"],"private_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","peers":[{"address":"1.2.3.4","port":51820,"public_key":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=","allowed_ips":["0.0.0.0/0"]}]}`,
			wantKind:     ResourceKindEndpoint,
			wantProtocol: "wireguard",
		},
		{
			name:         "valid tailscale endpoint",
			raw:          `{"type":"tailscale","tag":"ts-ep","auth_key":"tskey-auth-123","hostname":"mmw-node"}`,
			wantKind:     ResourceKindEndpoint,
			wantProtocol: "tailscale",
		},
		{
			name:         "valid openconnect endpoint",
			raw:          `{"type":"openconnect","tag":"oc-ep","server":"https://1.2.3.4:443"}`,
			wantKind:     ResourceKindEndpoint,
			wantProtocol: "openconnect",
		},
		{
			name:         "valid openvpn-client endpoint",
			raw:          `{"type":"openvpn-client","tag":"ovpn-cli","server":"1.2.3.4","server_port":1194}`,
			wantKind:     ResourceKindEndpoint,
			wantProtocol: "openvpn-client",
		},
		{
			name:         "valid openvpn-server endpoint",
			raw:          `{"type":"openvpn-server","tag":"ovpn-srv","listen":"127.0.0.1","listen_port":1194,"address":["10.8.0.1/24"]}`,
			wantKind:     ResourceKindEndpoint,
			wantProtocol: "openvpn-server",
		},
		{
			name:    "invalid unknown field rejected",
			raw:     `{"type":"shadowsocks","tag":"bad-ss","server":"1.2.3.4","server_port":8388,"method":"aes-128-gcm","password":"secret","bogus_field":123}`,
			wantErr: true,
		},
		{
			name:    "missing tag rejected",
			raw:     `{"type":"shadowsocks","server":"1.2.3.4","server_port":8388,"method":"aes-128-gcm","password":"secret"}`,
			wantErr: true,
		},
		{
			name:    "unknown outbound type rejected",
			raw:     `{"type":"nonexistent_proto","tag":"bad-proto","server":"1.2.3.4","server_port":443}`,
			wantErr: true,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := ValidateNodeJSON(tc.raw, tc.kind)
			if tc.wantErr {
				if err == nil {
					t.Fatalf("expected error, got valid result: %+v", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if got.ResourceKind != tc.wantKind {
				t.Fatalf("ResourceKind = %q, want %q", got.ResourceKind, tc.wantKind)
			}
			if got.Protocol != tc.wantProtocol {
				t.Fatalf("Protocol = %q, want %q", got.Protocol, tc.wantProtocol)
			}
			var decoded map[string]any
			if err := json.Unmarshal([]byte(got.CanonicalJSON), &decoded); err != nil {
				t.Fatalf("CanonicalJSON not valid JSON: %v", err)
			}
		})
	}
}

func TestConvertClashProxyToSingbox(t *testing.T) {
	ssClash := map[string]any{
		"name":     "HK-01",
		"type":     "ss",
		"server":   "1.2.3.4",
		"port":     8388,
		"cipher":   "aes-128-gcm",
		"password": "secret",
	}
	sb, kind, err := ConvertClashProxyToSingbox(ssClash)
	if err != nil {
		t.Fatalf("ConvertClashProxyToSingbox(ss) failed: %v", err)
	}
	if kind != ResourceKindOutbound {
		t.Fatalf("kind = %q, want outbound", kind)
	}
	if sb["type"] != "shadowsocks" || sb["tag"] != "HK-01" {
		t.Fatalf("unexpected converted ss: %+v", sb)
	}

	wgClash := map[string]any{
		"name":        "WG-01",
		"type":        "wireguard",
		"server":      "1.2.3.4",
		"port":        51820,
		"ip":          "10.0.0.2/32",
		"private-key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
		"public-key":  "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=",
	}
	wgSB, wgKind, err := ConvertClashProxyToSingbox(wgClash)
	if err != nil {
		t.Fatalf("ConvertClashProxyToSingbox(wireguard) failed: %v", err)
	}
	if wgKind != ResourceKindEndpoint {
		t.Fatalf("wgKind = %q, want endpoint", wgKind)
	}
	if wgSB["type"] != "wireguard" || wgSB["tag"] != "WG-01" {
		t.Fatalf("unexpected converted wg: %+v", wgSB)
	}
}

func TestParseURI_NativeSingbox(t *testing.T) {
	nodes, err := ParseSubscription("ss://YWVzLTEyOC1nY206c2VjcmV0@1.2.3.4:8388#MySS")
	if err != nil {
		t.Fatalf("ParseSubscription failed: %v", err)
	}
	if len(nodes) != 1 {
		t.Fatalf("expected 1 parsed node, got %d: %+v", len(nodes), nodes)
	}
	pn := nodes[0]
	if pn.Protocol != "shadowsocks" || pn.Tag != "MySS" || pn.ResourceKind != ResourceKindOutbound {
		t.Fatalf("unexpected parsed node: %+v", pn)
	}
	if !strings.Contains(pn.ConfigJSON, `"server_port":8388`) {
		t.Fatalf("expected canonical sing-box JSON, got: %s", pn.ConfigJSON)
	}
}

func TestIsEndpointType_AllSingbox114Endpoints(t *testing.T) {
	for _, typ := range []string{"wireguard", "tailscale", "openconnect", "openvpn-client", "openvpn-server"} {
		if !IsEndpointType(typ) {
			t.Errorf("IsEndpointType(%q) = false, want true", typ)
		}
		if got := NormalizeResourceKind(ResourceKindOutbound, typ); got != ResourceKindEndpoint {
			t.Errorf("NormalizeResourceKind(outbound, %q) = %q, want endpoint", typ, got)
		}
	}
	for _, typ := range []string{"vless", "shadowsocks", "naive", "direct"} {
		if IsEndpointType(typ) {
			t.Errorf("IsEndpointType(%q) = true, want false", typ)
		}
	}
}

func TestParseBuildTagStubError(t *testing.T) {
	cases := []struct {
		errMsg      string
		wantOK      bool
		wantFeature string
		wantTags    string
	}{
		{
			errMsg:      "initialize outbound[0]: naive outbound is not included in this build, rebuild with -tags with_naive_outbound",
			wantOK:      true,
			wantFeature: "naive outbound",
			wantTags:    "with_naive_outbound",
		},
		{
			errMsg:      "OpenConnect is not included in this build, rebuild with -tags with_openconnect,with_gvisor for system:false",
			wantOK:      true,
			wantFeature: "OpenConnect",
			wantTags:    "with_openconnect,with_gvisor",
		},
		{
			errMsg: "missing outbound: does-not-exist",
			wantOK: false,
		},
	}
	for _, tc := range cases {
		feature, tags, ok := ParseBuildTagStubError(testErr(tc.errMsg))
		if ok != tc.wantOK || feature != tc.wantFeature || tags != tc.wantTags {
			t.Errorf("ParseBuildTagStubError(%q) = (%q, %q, %v), want (%q, %q, %v)",
				tc.errMsg, feature, tags, ok, tc.wantFeature, tc.wantTags, tc.wantOK)
		}
	}
}

type testErr string

func (e testErr) Error() string { return string(e) }
