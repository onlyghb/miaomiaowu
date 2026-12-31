package handler

import (
	"encoding/json"
	"testing"

	"miaomiaowu/internal/singbox"
)

// issue #116: AnyTLS + REALITY parsed directly to canonical sing-box v1.14 outbound JSON.
func TestAnyTLSRealityIssue116(t *testing.T) {
	uri := "anytls://L16Dwc8pK4fp1xeOK@38.1.2.3:20000?sni=www.example.com&fp=chrome" +
		"&security=reality&pbk=0WxD-SzAKKrjqiubZJ3o&sid=e1f7bbf1#AnyTLS-REALITY"

	nodes, err := ParseV2raySubscription(uri)
	if err != nil {
		t.Fatalf("解析 anytls URI 失败: %v", err)
	}
	if len(nodes) != 1 {
		t.Fatalf("expected 1 anytls node, got %d: %#v", len(nodes), nodes)
	}
	node := nodes[0]
	if node["type"] != "anytls" || node["tag"] != "AnyTLS-REALITY" || node["server"] != "38.1.2.3" || node["server_port"] != float64(20000) {
		t.Fatalf("unexpected anytls fields: %#v", node)
	}
	tls, ok := node["tls"].(map[string]any)
	if !ok {
		t.Fatalf("sing-box outbound 缺少 tls 块: %#v", node)
	}
	if tls["enabled"] != true || tls["server_name"] != "www.example.com" {
		t.Errorf("tls = %#v", tls)
	}
	reality, ok := tls["reality"].(map[string]any)
	if !ok {
		t.Fatalf("sing-box tls 缺少 reality: %#v", tls)
	}
	if reality["enabled"] != true || reality["public_key"] != "0WxD-SzAKKrjqiubZJ3o" || reality["short_id"] != "e1f7bbf1" {
		t.Errorf("sing-box reality = %#v", reality)
	}
	utls, ok := tls["utls"].(map[string]any)
	if !ok || utls["enabled"] != true || utls["fingerprint"] != "chrome" {
		t.Errorf("sing-box utls = %#v", utls)
	}

	raw, _ := json.Marshal(node)
	if _, err := singbox.ValidateNodeJSON(string(raw), singbox.ResourceKindOutbound); err != nil {
		t.Fatalf("canonical AnyTLS+REALITY failed sing-box validation: %v", err)
	}
}

// 普通 AnyTLS(无 REALITY)直接解析为规范 sing-box outbound。
func TestAnyTLSWithoutRealityStillDelivered(t *testing.T) {
	nodes, err := ParseV2raySubscription("anytls://pw@38.1.2.3:20000?sni=www.example.com#AnyTLS")
	if err != nil {
		t.Fatalf("解析失败: %v", err)
	}
	if len(nodes) != 1 {
		t.Fatalf("expected 1 anytls node, got %d: %#v", len(nodes), nodes)
	}
	node := nodes[0]
	if node["type"] != "anytls" || node["tag"] != "AnyTLS" {
		t.Fatalf("unexpected anytls node: %#v", node)
	}
	raw, _ := json.Marshal(node)
	if _, err := singbox.ValidateNodeJSON(string(raw), singbox.ResourceKindOutbound); err != nil {
		t.Fatalf("canonical AnyTLS failed sing-box validation: %v", err)
	}
}
