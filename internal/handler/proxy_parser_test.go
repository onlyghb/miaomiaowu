package handler

import (
	"strings"
	"testing"

	"github.com/MMWOrg/mmwX-plugins/proxyparser/substore"
)

func TestParseVLESSURIToCanonicalSingbox(t *testing.T) {
	const uuid = "11111111-1111-1111-1111-111111111111"
	nodes, err := ParseV2raySubscription("vless://" + uuid + "@example.com:443?security=tls&sni=example.com#pinned")
	if err != nil {
		t.Fatalf("parse VLESS URI: %v", err)
	}
	if len(nodes) != 1 {
		t.Fatalf("expected 1 VLESS node, got %d: %#v", len(nodes), nodes)
	}
	node := nodes[0]
	if node["type"] != "vless" || node["tag"] != "pinned" || node["server"] != "example.com" || node["server_port"] != float64(443) || node["uuid"] != uuid {
		t.Fatalf("unexpected canonical sing-box vless node: %#v", node)
	}
	tlsMap, _ := node["tls"].(map[string]any)
	if tlsMap["enabled"] != true || tlsMap["server_name"] != "example.com" {
		t.Fatalf("unexpected canonical sing-box tls config: %#v", tlsMap)
	}
}

func TestAnyTLSStashAndQuantumultXOutput(t *testing.T) {
	proxy := substore.Proxy{
		"name": "anytls-test", "type": "anytls", "server": "example.com",
		"port": 443, "password": "secret", "sni": "example.com",
	}
	for _, target := range []struct {
		name string
		want string
	}{
		{"stash", `"type":"anytls"`},
		{"qx", "anytls=example.com:443"},
	} {
		producer, err := substore.GetDefaultFactory().GetProducer(target.name)
		if err != nil {
			t.Fatalf("get %s producer: %v", target.name, err)
		}
		result, err := producer.Produce([]substore.Proxy{proxy}, "", nil)
		if err != nil {
			t.Fatalf("produce %s: %v", target.name, err)
		}
		if !strings.Contains(result.(string), target.want) {
			t.Fatalf("%s output omitted AnyTLS node: %s", target.name, result)
		}
	}
}
