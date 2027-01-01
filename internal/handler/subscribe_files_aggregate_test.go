package handler

import (
	"context"
	"testing"

	"miaomiaowu/internal/storage"
)

func TestBuildAggregateConfigContent_UntemplatedPipeline(t *testing.T) {
	ctx := context.Background()

	t.Run("chain detours, urltest relay groups with extra members, and probe-removed nodes", func(t *testing.T) {
		repo := newProxyCompleteTestRepo(t)

		relayChain := mustNode(t, repo, storage.Node{
			Username: "admin", NodeName: "Relay-Chain", Protocol: "shadowsocks", ParsedConfig: "{}", Enabled: true, Tags: []string{"prod"},
			SingboxConfig: `{"type":"shadowsocks","tag":"Relay-Chain","server":"1.1.1.1","server_port":443,"method":"aes-128-gcm","password":"p"}`,
		})
		mustNode(t, repo, storage.Node{
			Username: "admin", NodeName: "Landing-Chain", Protocol: "shadowsocks", ParsedConfig: "{}", Enabled: true, Tags: []string{"prod"},
			ChainProxyNodeID: &relayChain.ID,
			SingboxConfig:    `{"type":"shadowsocks","tag":"Landing-Chain","server":"2.2.2.2","server_port":443,"method":"aes-128-gcm","password":"p"}`,
		})

		// Extra relay member node does NOT have the "prod" tag, but should still be pulled in by collectSingboxRelayGroups.
		relayMember := mustNode(t, repo, storage.Node{
			Username: "admin", NodeName: "Relay-Member", Protocol: "shadowsocks", ParsedConfig: "{}", Enabled: true, Tags: []string{"relay-only"},
			SingboxConfig: `{"type":"shadowsocks","tag":"Relay-Member","server":"3.3.3.3","server_port":443,"method":"aes-128-gcm","password":"p"}`,
		})
		mustNode(t, repo, storage.Node{
			Username: "admin", NodeName: "Landing-Group", Protocol: "shadowsocks", ParsedConfig: "{}", Enabled: true, Tags: []string{"prod"},
			RelayGroupName:    "auto-relay",
			RelayGroupNodeIDs: []int64{relayMember.ID},
			SingboxConfig:     `{"type":"shadowsocks","tag":"Landing-Group","server":"4.4.4.4","server_port":443,"method":"aes-128-gcm","password":"p"}`,
		})

		removedNode := mustNode(t, repo, storage.Node{
			Username: "admin", NodeName: "Removed-Node", Protocol: "shadowsocks", ParsedConfig: "{}", Enabled: true, Tags: []string{"prod"},
			SingboxConfig: `{"type":"shadowsocks","tag":"Removed-Node","server":"5.5.5.5","server_port":443,"method":"aes-128-gcm","password":"p"}`,
		})
		probeStore := NewNodeProbeStore(0)
		SetNodeProbeStore(probeStore)
		t.Cleanup(func() { SetNodeProbeStore(nil) })
		probeStore.Record(removedNode.ID, 0, false, "master")
		probeStore.MarkRemoved(removedNode.ID, removedNode.NodeName, true)

		out, err := buildAggregateConfigContent(ctx, repo, "admin", []string{"prod"}, "")
		if err != nil {
			t.Fatalf("buildAggregateConfigContent: %v", err)
		}

		doc := parseSBTestDoc(t, string(out))

		landingChain := sbFind(doc, "Landing-Chain")
		if landingChain == nil {
			t.Fatalf("expected Landing-Chain outbound, got:\n%s", out)
		}
		if got, _ := landingChain["detour"].(string); got != "Relay-Chain" {
			t.Fatalf("Landing-Chain detour = %q, want %q", got, "Relay-Chain")
		}

		landingGroup := sbFind(doc, "Landing-Group")
		if landingGroup == nil {
			t.Fatalf("expected Landing-Group outbound, got:\n%s", out)
		}
		if got, _ := landingGroup["detour"].(string); got != "auto-relay" {
			t.Fatalf("Landing-Group detour = %q, want %q", got, "auto-relay")
		}

		relayGroup := sbFind(doc, "auto-relay")
		if relayGroup == nil {
			t.Fatalf("expected urltest relay group auto-relay, got:\n%s", out)
		}
		if got, _ := relayGroup["type"].(string); got != "urltest" {
			t.Fatalf("auto-relay type = %q, want %q", got, "urltest")
		}
		if sbFind(doc, "Relay-Member") == nil {
			t.Fatalf("expected extra relay member Relay-Member to be included, got:\n%s", out)
		}

		if sbFind(doc, "Removed-Node") != nil {
			t.Fatalf("probe-removed node must be excluded, got:\n%s", out)
		}
	})

	t.Run("invalid node rejection with placeholder fallback", func(t *testing.T) {
		repo := newProxyCompleteTestRepo(t)
		createProxyCompleteTestNode(t, repo, "Broken", `{"server":"5.6.7.8"}`)

		out, err := buildAggregateConfigContent(ctx, repo, "admin", []string{"test"}, "")
		if err != nil {
			t.Fatalf("buildAggregateConfigContent: %v", err)
		}
		doc := parseSBTestDoc(t, string(out))
		if sbFind(doc, noAvailableNodeName) == nil || sbFind(doc, "Broken") != nil {
			t.Fatalf("expected only placeholder outbound when all matching nodes are invalid, got:\n%s", out)
		}

		createProxyCompleteTestNode(t, repo, "Valid-HK", `{"tag":"Valid-HK","type":"shadowsocks","server":"1.2.3.4","server_port":443,"method":"aes-128-gcm","password":"a"}`)
		out, err = buildAggregateConfigContent(ctx, repo, "admin", []string{"test"}, "")
		if err != nil {
			t.Fatalf("buildAggregateConfigContent: %v", err)
		}
		doc = parseSBTestDoc(t, string(out))
		if sbFind(doc, "Valid-HK") == nil || sbFind(doc, "Broken") != nil || sbFind(doc, noAvailableNodeName) != nil {
			t.Fatalf("expected only Valid-HK without Broken or placeholder, got:\n%s", out)
		}
	})

	t.Run("public CA unpinning is applied", func(t *testing.T) {
		repo := newProxyCompleteTestRepo(t)
		prevNoPin := caCertNoPinEnabled.Load()
		certProbeTrustMu.Lock()
		savedTrust := certProbeTrust
		certProbeTrust = map[string]bool{}
		certProbeTrustMu.Unlock()
		caCertNoPinEnabled.Store(true)
		t.Cleanup(func() {
			caCertNoPinEnabled.Store(prevNoPin)
			certProbeTrustMu.Lock()
			certProbeTrust = savedTrust
			certProbeTrustMu.Unlock()
			invalidateCertTrustIndex()
		})

		recordCertProbeTrust("1.1.1.1", 443, "ca.example.com", true)
		saveCertProbeTrust(ctx, repo)
		invalidateCertTrustIndex()

		mustNode(t, repo, storage.Node{
			Username: "admin", NodeName: "CA-Hy2", Protocol: "hysteria2", ParsedConfig: "{}", Enabled: true, Tags: []string{"ca"},
			SingboxConfig: `{"type":"hysteria2","tag":"CA-Hy2","server":"1.1.1.1","server_port":443,"password":"pw","tls":{"enabled":true,"server_name":"ca.example.com","insecure":true}}`,
		})

		out, err := buildAggregateConfigContent(ctx, repo, "admin", []string{"ca"}, "")
		if err != nil {
			t.Fatalf("buildAggregateConfigContent: %v", err)
		}
		doc := parseSBTestDoc(t, string(out))
		hy2 := sbFind(doc, "CA-Hy2")
		if hy2 == nil {
			t.Fatalf("expected CA-Hy2 outbound, got:\n%s", out)
		}
		tlsMap, _ := hy2["tls"].(map[string]any)
		if insecure, _ := tlsMap["insecure"].(bool); insecure {
			t.Fatalf("expected tls.insecure=false after unpinning, got %v", tlsMap)
		}
	})

	t.Run("empty tags returns placeholder only", func(t *testing.T) {
		repo := newProxyCompleteTestRepo(t)
		createProxyCompleteTestNode(t, repo, "HK-Enabled", `{"tag":"HK-Enabled","type":"shadowsocks","server":"1.2.3.4","server_port":443,"method":"aes-128-gcm","password":"a"}`)

		for _, tags := range [][]string{nil, {}} {
			out, err := buildAggregateConfigContent(ctx, repo, "admin", tags, "")
			if err != nil {
				t.Fatalf("buildAggregateConfigContent(tags=%v): %v", tags, err)
			}
			doc := parseSBTestDoc(t, string(out))
			if sbFind(doc, noAvailableNodeName) == nil || sbFind(doc, "HK-Enabled") != nil {
				t.Fatalf("empty tags (%v) should emit placeholder only, got:\n%s", tags, out)
			}
		}
	})
}
