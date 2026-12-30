package validator

import (
	"fmt"
	"net"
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
