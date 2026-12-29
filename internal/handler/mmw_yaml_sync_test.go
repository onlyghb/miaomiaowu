package handler

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

func mustParseYAMLNode(t *testing.T, src string) *yaml.Node {
	t.Helper()
	var root yaml.Node
	if err := yaml.Unmarshal([]byte(src), &root); err != nil {
		t.Fatalf("failed to parse yaml: %v\n%s", err, src)
	}
	return &root
}

func decodeYAMLNode(t *testing.T, root *yaml.Node) map[string]any {
	t.Helper()
	var out map[string]any
	if err := root.Decode(&out); err != nil {
		t.Fatalf("failed to decode yaml node: %v", err)
	}
	return out
}

func findGroupByName(t *testing.T, doc map[string]any, name string) map[string]any {
	t.Helper()
	groups, ok := doc["proxy-groups"].([]any)
	if !ok {
		t.Fatalf("proxy-groups missing or not a slice: %T", doc["proxy-groups"])
	}
	for _, g := range groups {
		gm, ok := g.(map[string]any)
		if !ok {
			continue
		}
		if gm["name"] == name {
			return gm
		}
	}
	return nil
}

func toStringSlice(t *testing.T, v any) []string {
	t.Helper()
	raw, ok := v.([]any)
	if !ok {
		t.Fatalf("expected []any, got %T", v)
	}
	res := make([]string, 0, len(raw))
	for _, item := range raw {
		s, ok := item.(string)
		if !ok {
			t.Fatalf("expected string element, got %T", item)
		}
		res = append(res, s)
	}
	return res
}

func proxyNamesFromDoc(t *testing.T, doc map[string]any) []string {
	t.Helper()
	raw, ok := doc["proxies"].([]any)
	if !ok {
		t.Fatalf("proxies missing or not a slice: %T", doc["proxies"])
	}
	names := make([]string, 0, len(raw))
	for _, item := range raw {
		m, ok := item.(map[string]any)
		if !ok {
			t.Fatalf("proxy entry not a map: %T", item)
		}
		name, _ := m["name"].(string)
		names = append(names, name)
	}
	return names
}

func TestSyncMMWProxyProviderYAML_UseRewriteAndURLTestGroupCreation(t *testing.T) {
	src := `proxies:
  - name: ExistingNode
    type: ss
    server: 1.1.1.1
    port: 443
proxy-groups:
  - name: ProxySelect
    type: select
    use:
      - ProviderA
    proxies:
      - DIRECT
      - 〖ProviderA〗OldStale
      - ProviderA
  - name: MultiUseGroup
    type: select
    use:
      - ProviderA
      - ProviderB
proxy-providers:
  ProviderA:
    type: http
    url: https://example.com/a.yaml
  ProviderB:
    type: http
    url: https://example.com/b.yaml
`
	root := mustParseYAMLNode(t, src)
	proxies := []any{
		map[string]any{"name": "〖ProviderA〗HK 01", "type": "ss", "server": "2.2.2.2", "port": 8388},
		map[string]any{"name": "〖ProviderA〗JP 01", "type": "ss", "server": "3.3.3.3", "port": 8388},
	}
	nodeNames := []string{"〖ProviderA〗HK 01", "〖ProviderA〗JP 01"}

	modified, err := syncMMWProxyProviderYAML(root, "ProviderA", "〖ProviderA〗", proxies, nodeNames, mmwYAMLSyncOptions{
		fallbackMatchExistingGroup: false,
		pruneStaleByPrefix:         false,
		logPrefix:                  "[代理集合模式切换]",
		logDetailedStats:           false,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !modified {
		t.Fatalf("expected modified=true")
	}

	doc := decodeYAMLNode(t, root)

	// ProxySelect should have empty use removed and proxies cleaned + ProviderA appended.
	proxySelect := findGroupByName(t, doc, "ProxySelect")
	if proxySelect == nil {
		t.Fatalf("ProxySelect group not found")
	}
	if _, hasUse := proxySelect["use"]; hasUse {
		t.Fatalf("expected empty use field to be removed from ProxySelect, got: %v", proxySelect["use"])
	}
	wantSelectProxies := []string{"DIRECT", "ProviderA"}
	if got := toStringSlice(t, proxySelect["proxies"]); !reflect.DeepEqual(got, wantSelectProxies) {
		t.Fatalf("ProxySelect proxies = %v, want %v", got, wantSelectProxies)
	}

	// MultiUseGroup should retain ProviderB in use and have proxies created with ProviderA.
	multiUse := findGroupByName(t, doc, "MultiUseGroup")
	if multiUse == nil {
		t.Fatalf("MultiUseGroup not found")
	}
	wantUse := []string{"ProviderB"}
	if got := toStringSlice(t, multiUse["use"]); !reflect.DeepEqual(got, wantUse) {
		t.Fatalf("MultiUseGroup use = %v, want %v", got, wantUse)
	}
	wantMultiProxies := []string{"ProviderA"}
	if got := toStringSlice(t, multiUse["proxies"]); !reflect.DeepEqual(got, wantMultiProxies) {
		t.Fatalf("MultiUseGroup proxies = %v, want %v", got, wantMultiProxies)
	}

	// New url-test group ProviderA should be created with expected fields.
	providerGroup := findGroupByName(t, doc, "ProviderA")
	if providerGroup == nil {
		t.Fatalf("expected new url-test group ProviderA to be created")
	}
	if providerGroup["type"] != "url-test" {
		t.Fatalf("ProviderA type = %v, want url-test", providerGroup["type"])
	}
	if providerGroup["url"] != "http://www.gstatic.com/generate_204" {
		t.Fatalf("ProviderA url = %v, want http://www.gstatic.com/generate_204", providerGroup["url"])
	}
	if providerGroup["interval"] != 300 {
		t.Fatalf("ProviderA interval = %v (%T), want 300", providerGroup["interval"], providerGroup["interval"])
	}
	if providerGroup["tolerance"] != 50 {
		t.Fatalf("ProviderA tolerance = %v (%T), want 50", providerGroup["tolerance"], providerGroup["tolerance"])
	}
	if got := toStringSlice(t, providerGroup["proxies"]); !reflect.DeepEqual(got, nodeNames) {
		t.Fatalf("ProviderA proxies = %v, want %v", got, nodeNames)
	}

	// Top-level proxies should include ExistingNode + new provider nodes.
	wantTopProxies := []string{"ExistingNode", "〖ProviderA〗HK 01", "〖ProviderA〗JP 01"}
	if got := proxyNamesFromDoc(t, doc); !reflect.DeepEqual(got, wantTopProxies) {
		t.Fatalf("top-level proxies = %v, want %v", got, wantTopProxies)
	}

	// proxy-providers should prune ProviderA and keep ProviderB.
	providers, ok := doc["proxy-providers"].(map[string]any)
	if !ok {
		t.Fatalf("expected proxy-providers to remain with ProviderB, got: %T", doc["proxy-providers"])
	}
	if _, exists := providers["ProviderA"]; exists {
		t.Fatalf("expected ProviderA to be removed from proxy-providers")
	}
	if _, exists := providers["ProviderB"]; !exists {
		t.Fatalf("expected ProviderB to remain in proxy-providers")
	}
}

func TestSyncMMWProxyProviderYAML_FallbackGroupMatchVsNoOp(t *testing.T) {
	src := `proxies:
  - name: 〖ProviderA〗OldNode
    type: ss
    server: 1.1.1.1
    port: 443
proxy-groups:
  - name: ProviderA
    type: url-test
    proxies:
      - 〖ProviderA〗OldNode
`
	proxies := []any{
		map[string]any{"name": "〖ProviderA〗NewNode", "type": "ss", "server": "2.2.2.2", "port": 443},
	}
	nodeNames := []string{"〖ProviderA〗NewNode"}

	t.Run("client-to-MMW mode skips fallback scan and is a no-op", func(t *testing.T) {
		root := mustParseYAMLNode(t, src)
		modified, err := syncMMWProxyProviderYAML(root, "ProviderA", "〖ProviderA〗", proxies, nodeNames, mmwYAMLSyncOptions{
			fallbackMatchExistingGroup: false,
			pruneStaleByPrefix:         false,
			logPrefix:                  "[代理集合模式切换]",
			logDetailedStats:           false,
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if modified {
			t.Fatalf("expected modified=false when fallbackMatchExistingGroup is false and no use reference exists")
		}
		doc := decodeYAMLNode(t, root)
		want := []string{"〖ProviderA〗OldNode"}
		if got := proxyNamesFromDoc(t, doc); !reflect.DeepEqual(got, want) {
			t.Fatalf("proxies should remain unchanged: got %v, want %v", got, want)
		}
	})

	t.Run("external sync mode matches existing same-name group", func(t *testing.T) {
		root := mustParseYAMLNode(t, src)
		modified, err := syncMMWProxyProviderYAML(root, "ProviderA", "〖ProviderA〗", proxies, nodeNames, mmwYAMLSyncOptions{
			fallbackMatchExistingGroup: true,
			pruneStaleByPrefix:         true,
			logPrefix:                  "[代理集合同步]",
			filename:                   "sub.yaml",
			logDetailedStats:           true,
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if !modified {
			t.Fatalf("expected modified=true when fallbackMatchExistingGroup is true")
		}
		doc := decodeYAMLNode(t, root)
		group := findGroupByName(t, doc, "ProviderA")
		if got := toStringSlice(t, group["proxies"]); !reflect.DeepEqual(got, nodeNames) {
			t.Fatalf("ProviderA group proxies = %v, want %v", got, nodeNames)
		}
		if got := proxyNamesFromDoc(t, doc); !reflect.DeepEqual(got, nodeNames) {
			t.Fatalf("top-level proxies = %v, want %v", got, nodeNames)
		}
	})
}

func TestSyncMMWProxyProviderYAML_PruneStaleByPrefixVsExactMatch(t *testing.T) {
	src := `proxies:
  - name: ManualNode
    type: ss
    server: 1.1.1.1
    port: 443
  - name: 〖ProviderA〗StaleNode
    type: ss
    server: 2.2.2.2
    port: 443
  - name: 〖ProviderA〗KeptNode
    type: ss
    server: 3.3.3.3
    port: 443
proxy-groups:
  - name: Select
    type: select
    use:
      - ProviderA
  - name: ProviderA
    type: url-test
    proxies:
      - ManualNode
      - 〖ProviderA〗StaleNode
      - 〖ProviderA〗KeptNode
`
	proxies := []any{
		map[string]any{"name": "〖ProviderA〗KeptNode", "type": "ss", "server": "9.9.9.9", "port": 8443},
		map[string]any{"name": "〖ProviderA〗FreshNode", "type": "ss", "server": "4.4.4.4", "port": 443},
	}
	nodeNames := []string{"〖ProviderA〗KeptNode", "〖ProviderA〗FreshNode"}

	t.Run("pruneStaleByPrefix true removes stale prefixed node from group and top-level proxies", func(t *testing.T) {
		root := mustParseYAMLNode(t, src)
		modified, err := syncMMWProxyProviderYAML(root, "ProviderA", "〖ProviderA〗", proxies, nodeNames, mmwYAMLSyncOptions{
			fallbackMatchExistingGroup: true,
			pruneStaleByPrefix:         true,
			logPrefix:                  "[代理集合同步]",
			filename:                   "sub.yaml",
			logDetailedStats:           true,
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if !modified {
			t.Fatalf("expected modified=true")
		}
		doc := decodeYAMLNode(t, root)
		group := findGroupByName(t, doc, "ProviderA")
		wantGroupProxies := []string{"ManualNode", "〖ProviderA〗KeptNode", "〖ProviderA〗FreshNode"}
		if got := toStringSlice(t, group["proxies"]); !reflect.DeepEqual(got, wantGroupProxies) {
			t.Fatalf("group proxies = %v, want %v", got, wantGroupProxies)
		}
		wantTopProxies := []string{"ManualNode", "〖ProviderA〗KeptNode", "〖ProviderA〗FreshNode"}
		if got := proxyNamesFromDoc(t, doc); !reflect.DeepEqual(got, wantTopProxies) {
			t.Fatalf("top-level proxies = %v, want %v", got, wantTopProxies)
		}
	})

	t.Run("pruneStaleByPrefix false preserves unrelated prefixed nodes and replaces only exact matches", func(t *testing.T) {
		root := mustParseYAMLNode(t, src)
		modified, err := syncMMWProxyProviderYAML(root, "ProviderA", "〖ProviderA〗", proxies, nodeNames, mmwYAMLSyncOptions{
			fallbackMatchExistingGroup: false,
			pruneStaleByPrefix:         false,
			logPrefix:                  "[代理集合模式切换]",
			logDetailedStats:           false,
		})
		if err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
		if !modified {
			t.Fatalf("expected modified=true")
		}
		doc := decodeYAMLNode(t, root)
		group := findGroupByName(t, doc, "ProviderA")
		wantGroupProxies := []string{"ManualNode", "〖ProviderA〗StaleNode", "〖ProviderA〗KeptNode", "〖ProviderA〗FreshNode"}
		if got := toStringSlice(t, group["proxies"]); !reflect.DeepEqual(got, wantGroupProxies) {
			t.Fatalf("group proxies = %v, want %v", got, wantGroupProxies)
		}
		wantTopProxies := []string{"ManualNode", "〖ProviderA〗StaleNode", "〖ProviderA〗KeptNode", "〖ProviderA〗FreshNode"}
		if got := proxyNamesFromDoc(t, doc); !reflect.DeepEqual(got, wantTopProxies) {
			t.Fatalf("top-level proxies = %v, want %v", got, wantTopProxies)
		}

		// Verify KeptNode was updated with new server config.
		rawProxies := doc["proxies"].([]any)
		for _, item := range rawProxies {
			m := item.(map[string]any)
			if m["name"] == "〖ProviderA〗KeptNode" && m["server"] != "9.9.9.9" {
				t.Fatalf("expected KeptNode server to be updated to 9.9.9.9, got %v", m["server"])
			}
		}
	})
}

func TestSyncMMWProxyProviderYAML_MissingProxiesAndRemoveEmptyProxyProviders(t *testing.T) {
	src := `proxy-groups:
  - name: Select
    type: select
    use:
      - ProviderA
`
	root := mustParseYAMLNode(t, src)
	proxies := []any{
		map[string]any{"name": "〖ProviderA〗Node1", "type": "ss", "server": "1.2.3.4", "port": 443},
	}
	nodeNames := []string{"〖ProviderA〗Node1"}

	modified, err := syncMMWProxyProviderYAML(root, "ProviderA", "〖ProviderA〗", proxies, nodeNames, mmwYAMLSyncOptions{
		fallbackMatchExistingGroup: true,
		pruneStaleByPrefix:         true,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !modified {
		t.Fatalf("expected modified=true")
	}

	// Verify proxies was prepended at the start of the root mapping.
	docContent := root.Content[0]
	if docContent.Content[0].Value != "proxies" {
		t.Fatalf("expected proxies to be prepended as first root key, got %q", docContent.Content[0].Value)
	}
	doc := decodeYAMLNode(t, root)
	if got := proxyNamesFromDoc(t, doc); !reflect.DeepEqual(got, nodeNames) {
		t.Fatalf("top-level proxies = %v, want %v", got, nodeNames)
	}

	// Verify removing the sole provider deletes the proxy-providers key entirely.
	srcWithProvider := `proxies:
  - name: Existing
    type: ss
    server: 1.1.1.1
    port: 443
proxy-groups:
  - name: Select
    type: select
    use:
      - ProviderA
proxy-providers:
  ProviderA:
    type: http
    url: https://example.com/a.yaml
`
	root2 := mustParseYAMLNode(t, srcWithProvider)
	modified2, err := syncMMWProxyProviderYAML(root2, "ProviderA", "〖ProviderA〗", proxies, nodeNames, mmwYAMLSyncOptions{
		fallbackMatchExistingGroup: false,
		pruneStaleByPrefix:         false,
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !modified2 {
		t.Fatalf("expected modified=true")
	}
	doc2 := decodeYAMLNode(t, root2)
	if _, exists := doc2["proxy-providers"]; exists {
		t.Fatalf("expected empty proxy-providers key to be deleted, got: %v", doc2["proxy-providers"])
	}
}

func TestSyncMMWProxyProviderYAML_EdgeCases(t *testing.T) {
	opts := mmwYAMLSyncOptions{fallbackMatchExistingGroup: true, pruneStaleByPrefix: true}

	t.Run("nil root node", func(t *testing.T) {
		modified, err := syncMMWProxyProviderYAML(nil, "ProviderA", "〖ProviderA〗", nil, nil, opts)
		if err != nil || modified {
			t.Fatalf("expected (false, nil), got (%v, %v)", modified, err)
		}
	})

	t.Run("empty document node", func(t *testing.T) {
		root := &yaml.Node{Kind: yaml.DocumentNode}
		modified, err := syncMMWProxyProviderYAML(root, "ProviderA", "〖ProviderA〗", nil, nil, opts)
		if err != nil || modified {
			t.Fatalf("expected (false, nil), got (%v, %v)", modified, err)
		}
	})

	t.Run("non-mapping root document", func(t *testing.T) {
		root := mustParseYAMLNode(t, "- item1\n- item2\n")
		modified, err := syncMMWProxyProviderYAML(root, "ProviderA", "〖ProviderA〗", nil, nil, opts)
		if err != nil || modified {
			t.Fatalf("expected (false, nil), got (%v, %v)", modified, err)
		}
	})

	t.Run("missing proxy-groups", func(t *testing.T) {
		root := mustParseYAMLNode(t, "proxies:\n  - name: A\n")
		modified, err := syncMMWProxyProviderYAML(root, "ProviderA", "〖ProviderA〗", nil, nil, opts)
		if err != nil || modified {
			t.Fatalf("expected (false, nil), got (%v, %v)", modified, err)
		}
	})

	t.Run("unmatched provider returns false", func(t *testing.T) {
		root := mustParseYAMLNode(t, "proxy-groups:\n  - name: Other\n    type: select\n    proxies:\n      - DIRECT\n")
		modified, err := syncMMWProxyProviderYAML(root, "ProviderA", "〖ProviderA〗", nil, nil, opts)
		if err != nil || modified {
			t.Fatalf("expected (false, nil), got (%v, %v)", modified, err)
		}
	})
}

func TestUpdateYAMLFileWithProxyProviderNodes_FileRoundTrip(t *testing.T) {
	dir := t.TempDir()
	filename := "sub.yaml"
	filePath := filepath.Join(dir, filename)

	initial := `proxies:
  - name: 〖机场〗🇭🇰 旧节点
    type: ss
    server: 1.1.1.1
    port: 443
proxy-groups:
  - name: 🚀 节点选择
    type: select
    use:
      - 机场
    proxies:
      - DIRECT
proxy-providers:
  机场:
    type: http
    url: https://example.com/sub.yaml
`
	if err := os.WriteFile(filePath, []byte(initial), 0644); err != nil {
		t.Fatalf("failed to write test file: %v", err)
	}

	proxies := []any{
		map[string]any{
			"name":   "〖机场〗🇯🇵 东京 01",
			"type":   "ss",
			"server": "8.8.8.8",
			"port":   8388,
			"cipher": "aes-256-gcm",
		},
	}
	nodeNames := []string{"〖机场〗🇯🇵 东京 01"}

	if err := updateYAMLFileWithProxyProviderNodes(dir, filename, "机场", "〖机场〗", proxies, nodeNames); err != nil {
		t.Fatalf("updateYAMLFileWithProxyProviderNodes returned error: %v", err)
	}

	contentBytes, err := os.ReadFile(filePath)
	if err != nil {
		t.Fatalf("failed to read updated file: %v", err)
	}
	content := string(contentBytes)

	// Verify 2-space indent, emoji preserved without unicode escapes, and no !!str tags.
	if strings.Contains(content, `\U0001F`) {
		t.Fatalf("expected emoji to be unescaped, got:\n%s", content)
	}
	if strings.Contains(content, "!!str") {
		t.Fatalf("expected no explicit !!str tags, got:\n%s", content)
	}
	if !strings.Contains(content, "  - name: 〖机场〗🇯🇵 东京 01\n") {
		t.Fatalf("expected 2-space indented emoji proxy name, got:\n%s", content)
	}

	// Verify parsed structure.
	doc := decodeYAMLNode(t, mustParseYAMLNode(t, content))
	if _, hasProviders := doc["proxy-providers"]; hasProviders {
		t.Fatalf("expected empty proxy-providers to be removed")
	}
	selectGroup := findGroupByName(t, doc, "🚀 节点选择")
	if selectGroup == nil {
		t.Fatalf("expected 🚀 节点选择 group")
	}
	if _, hasUse := selectGroup["use"]; hasUse {
		t.Fatalf("expected use to be removed from 🚀 节点选择")
	}
	providerGroup := findGroupByName(t, doc, "机场")
	if providerGroup == nil {
		t.Fatalf("expected url-test group 机场 to be created")
	}
	if got := toStringSlice(t, providerGroup["proxies"]); !reflect.DeepEqual(got, nodeNames) {
		t.Fatalf("机场 proxies = %v, want %v", got, nodeNames)
	}

	// Verify error wrapping on missing file and invalid YAML.
	if err := updateYAMLFileWithProxyProviderNodes(dir, "missing.yaml", "机场", "〖机场〗", proxies, nodeNames); err == nil || !strings.Contains(err.Error(), "read file:") {
		t.Fatalf("expected read file error, got: %v", err)
	}
	invalidPath := filepath.Join(dir, "invalid.yaml")
	if err := os.WriteFile(invalidPath, []byte("proxies: [\n"), 0644); err != nil {
		t.Fatalf("failed to write invalid yaml: %v", err)
	}
	if err := updateYAMLFileWithProxyProviderNodes(dir, "invalid.yaml", "机场", "〖机场〗", proxies, nodeNames); err == nil || !strings.Contains(err.Error(), "parse yaml:") {
		t.Fatalf("expected parse yaml error, got: %v", err)
	}
}
