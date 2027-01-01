package validator

import (
	"fmt"
	"net"
	"strings"
	"testing"
)

func TestValidateSingboxConfig_ValidAndNoPortBinding(t *testing.T) {
	// Occupy a loopback port first; if validation tried to bind this port, it would fail!
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	defer ln.Close()
	port := ln.Addr().(*net.TCPAddr).Port

	cfg := fmt.Sprintf(`{
  "log": { "level": "warn" },
  "inbounds": [
    { "type": "mixed", "tag": "mixed-in", "listen": "127.0.0.1", "listen_port": %d }
  ],
  "outbounds": [
    { "type": "selector", "tag": "proxy", "outbounds": ["ss-1", "wg-ep", "direct"] },
    { "type": "shadowsocks", "tag": "ss-1", "server": "1.2.3.4", "server_port": 8388, "method": "aes-128-gcm", "password": "secret" },
    { "type": "direct", "tag": "direct" }
  ],
  "endpoints": [
    {
      "type": "wireguard",
      "tag": "wg-ep",
      "address": ["10.0.0.2/32"],
      "private_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      "peers": [
        { "address": "1.2.3.4", "port": 51820, "public_key": "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=", "allowed_ips": ["0.0.0.0/0"] }
      ]
    }
  ],
  "route": {
    "final": "proxy"
  }
}`, port)

	res := ValidateSingboxConfig([]byte(cfg))
	if !res.Valid {
		t.Fatalf("expected valid config, got issues: %+v", res.Issues)
	}
}

func TestValidateSingboxConfig_InvalidCases(t *testing.T) {
	cases := []struct {
		name string
		cfg  string
	}{
		{
			name: "empty config",
			cfg:  "",
		},
		{
			name: "malformed json",
			cfg:  "{not valid json",
		},
		{
			name: "unknown top-level field",
			cfg:  `{"unknown_top_level": true, "outbounds": [{"type": "direct", "tag": "direct"}]}`,
		},
		{
			name: "dangling selector outbound reference",
			cfg:  `{"outbounds": [{"type": "selector", "tag": "proxy", "outbounds": ["does-not-exist"]}]}`,
		},
		{
			name: "removed wireguard outbound rejected",
			cfg:  `{"outbounds": [{"type": "wireguard", "tag": "wg"}]}`,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			res := ValidateSingboxConfig([]byte(tc.cfg))
			if res.Valid {
				t.Fatalf("expected invalid config for %s, got valid", tc.name)
			}
			if len(res.Issues) == 0 {
				t.Fatalf("expected at least one validation issue")
			}
		})
	}
}

func TestValidateSingboxConfig_PureGo114Features(t *testing.T) {
	staticKey := "-----BEGIN OpenVPN Static key V1-----\\n" +
		strings.Repeat("0123456789abcdef0123456789abcdef\\n", 16) +
		"-----END OpenVPN Static key V1-----"

	cases := []struct {
		name string
		cfg  string
	}{
		{
			name: "experimental clash_api",
			cfg: `{
				"outbounds": [{"type": "direct", "tag": "direct"}],
				"experimental": {"clash_api": {"external_controller": "127.0.0.1:9090"}}
			}`,
		},
		{
			name: "openconnect endpoint",
			cfg: `{
				"outbounds": [{"type": "direct", "tag": "direct"}],
				"endpoints": [{"type": "openconnect", "tag": "oc-ep", "server": "https://1.2.3.4:443"}]
			}`,
		},
		{
			name: "openvpn-client endpoint",
			cfg: fmt.Sprintf(`{
				"outbounds": [{"type": "direct", "tag": "direct"}],
				"endpoints": [{
					"type": "openvpn-client",
					"tag": "ovpn-cli",
					"mode": "static_key",
					"cipher": "AES-256-CBC",
					"server": "1.2.3.4",
					"server_port": 1194,
					"address": ["10.8.0.2/24"],
					"peer_address": "10.8.0.1",
					"static_key": ["%s"]
				}]
			}`, staticKey),
		},
		{
			name: "openvpn-server endpoint",
			cfg: fmt.Sprintf(`{
				"outbounds": [{"type": "direct", "tag": "direct"}],
				"endpoints": [{
					"type": "openvpn-server",
					"tag": "ovpn-srv",
					"mode": "static_key",
					"cipher": "AES-256-CBC",
					"listen": "127.0.0.1",
					"listen_port": 1194,
					"remote": "127.0.0.1",
					"remote_port": 1195,
					"address": ["10.8.0.1/24"],
					"peer_address": "10.8.0.2",
					"static_key": ["%s"]
				}]
			}`, staticKey),
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			res := ValidateSingboxConfig([]byte(tc.cfg))
			if !res.Valid {
				t.Fatalf("expected valid config for %s, got issues: %+v", tc.name, res.Issues)
			}
			for _, issue := range res.Issues {
				if issue.Level == ErrorLevel {
					t.Fatalf("unexpected error issue for %s: %+v", tc.name, issue)
				}
			}
		})
	}
}

func TestValidateSingboxConfig_NaiveStubWarningAndMalformedError(t *testing.T) {
	validNaive := `{
		"outbounds": [
			{
				"type": "naive",
				"tag": "naive-out",
				"server": "1.2.3.4",
				"server_port": 443,
				"username": "u",
				"password": "p",
				"tls": {"enabled": true, "server_name": "example.com"}
			},
			{"type": "direct", "tag": "direct"}
		]
	}`
	res := ValidateSingboxConfig([]byte(validNaive))
	if !res.Valid {
		t.Fatalf("expected valid naive config to pass with warning, got issues: %+v", res.Issues)
	}
	foundStubWarning := false
	for _, issue := range res.Issues {
		if issue.Level == ErrorLevel {
			t.Fatalf("did not expect error issue for valid naive config: %+v", issue)
		}
		if issue.Level == WarningLevel && strings.Contains(issue.Message, "with_naive_outbound") {
			foundStubWarning = true
		}
	}
	if !foundStubWarning {
		t.Fatalf("expected WarningLevel issue mentioning with_naive_outbound, got: %+v", res.Issues)
	}

	malformedNaive := `{
		"outbounds": [
			{"type": "naive", "tag": "naive-bad", "unknown_naive_field": true},
			{"type": "direct", "tag": "direct"}
		]
	}`
	badRes := ValidateSingboxConfig([]byte(malformedNaive))
	if badRes.Valid {
		t.Fatalf("expected malformed naive config to be invalid")
	}
	hasErr := false
	for _, issue := range badRes.Issues {
		if issue.Level == ErrorLevel {
			hasErr = true
		}
	}
	if !hasErr {
		t.Fatalf("expected ErrorLevel issue for malformed naive config, got: %+v", badRes.Issues)
	}
}

func TestValidateSingboxConfig_NativeDeprecations(t *testing.T) {
	cases := []struct {
		name     string
		cfg      string
		wantName string
	}{
		{
			name: "independent_cache in dns",
			cfg: `{
				"dns": {
					"servers": [{"type": "local", "tag": "local"}],
					"independent_cache": true
				},
				"outbounds": [{"type": "direct", "tag": "direct"}]
			}`,
			wantName: "independent-dns-cache",
		},
		{
			name: "store_rdrc in cache_file",
			cfg: `{
				"outbounds": [{"type": "direct", "tag": "direct"}],
				"experimental": {"cache_file": {"enabled": true, "store_rdrc": true}}
			}`,
			wantName: "store-rdrc",
		},
		{
			name: "outbound dns rule item",
			cfg: `{
				"dns": {
					"servers": [{"type": "local", "tag": "local"}],
					"rules": [{"outbound": "any", "server": "local"}]
				},
				"outbounds": [{"type": "direct", "tag": "direct"}]
			}`,
			wantName: "outbound-dns-rule-item",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			res := ValidateSingboxConfig([]byte(tc.cfg))
			if !res.Valid {
				t.Fatalf("expected valid config with deprecation warning for %s, got issues: %+v", tc.name, res.Issues)
			}
			found := false
			for _, issue := range res.Issues {
				if issue.Level == WarningLevel && issue.Deprecated && issue.Field == tc.wantName {
					found = true
					break
				}
			}
			if !found {
				t.Fatalf("expected WarningLevel Deprecated issue with field %q, got: %+v", tc.wantName, res.Issues)
			}
		})
	}
}
