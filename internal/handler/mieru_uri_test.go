package handler

import "testing"

// mierus:// is a Clash/mihomo-only protocol unsupported by sing-box v1.14.
// ParseV2raySubscription rejects subscriptions containing only unsupported URIs,
// while skipping unsupported URIs and returning canonical sing-box configs for supported protocols.
func TestParseMieruShareURIRejectedBySingbox(t *testing.T) {
	raw := "mierus://r2RYIiZSxS:GuoNTOfndr@116.126.122.66?handshake-mode=HANDSHAKE_NO_WAIT&mtu=1400&multiplexing=MULTIPLEXING_OFF&port=11211&profile=default&protocol=TCP"

	if _, err := ParseV2raySubscription(raw); err == nil {
		t.Fatalf("expected unsupported mierus:// URI to be rejected for canonical sing-box parsing")
	}
}

func TestParseV2raySubscriptionSkipsUnsupportedAndParsesCanonicalSingbox(t *testing.T) {
	content := "mierus://alice:s3cret@example.com?port=2999&profile=home&protocol=UDP\nss://YWVzLTEyOC1nY206dGVzdA@1.2.3.4:8388#ss\n"
	nodes, err := ParseV2raySubscription(content)
	if err != nil {
		t.Fatalf("解析订阅失败: %v", err)
	}
	if len(nodes) != 1 {
		t.Fatalf("expected 1 valid sing-box node, got %d: %#v", len(nodes), nodes)
	}
	ss := nodes[0]
	if ss["type"] != "shadowsocks" || ss["tag"] != "ss" || ss["server"] != "1.2.3.4" || ss["server_port"] != float64(8388) {
		t.Errorf("canonical sing-box shadowsocks fields mismatch: %#v", ss)
	}
}
