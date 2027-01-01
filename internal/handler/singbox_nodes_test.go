package handler

import (
	"context"
	"fmt"
	"testing"

	"miaomiaowu/internal/singbox"
	"miaomiaowu/internal/storage"
)

func TestBuildSingboxNodeInput_ValidInvalidAndDetourPrecedence(t *testing.T) {
	nodeIDToName := map[int64]string{
		10: "Entry-Chain",
	}
	chainID := int64(10)

	t.Run("valid node sets tag deletes name and wires chain proxy", func(t *testing.T) {
		node := storage.Node{
			ID:               1,
			NodeName:         "Landing-01",
			ResourceKind:     "",
			ChainProxyNodeID: &chainID,
			SingboxConfig:    `{"type":"shadowsocks","name":"old-name","server":"1.1.1.1","server_port":443,"method":"aes-128-gcm","password":"pw"}`,
		}
		item, ok := buildSingboxNodeInput(node, nodeIDToName, singboxNodeBuildOptions{selectable: true})
		if !ok {
			t.Fatalf("expected valid node to succeed")
		}
		if item.Tag != "Landing-01" || !item.Selectable || item.ResourceKind != singbox.ResourceKindOutbound {
			t.Fatalf("unexpected item metadata: %+v", item)
		}
		if item.Data["tag"] != "Landing-01" {
			t.Errorf("expected tag Landing-01, got %v", item.Data["tag"])
		}
		if _, hasName := item.Data["name"]; hasName {
			t.Errorf("expected name field to be deleted")
		}
		if item.Data["detour"] != "Entry-Chain" {
			t.Errorf("expected detour Entry-Chain, got %v", item.Data["detour"])
		}
	})

	t.Run("relay group name takes precedence over chain proxy", func(t *testing.T) {
		node := storage.Node{
			ID:                2,
			NodeName:          "Landing-02",
			ChainProxyNodeID:  &chainID,
			RelayGroupName:    "Relay-Group-A",
			RelayGroupNodeIDs: []int64{10, 11},
			SingboxConfig:     `{"type":"shadowsocks","server":"1.1.1.1","server_port":443,"method":"aes-128-gcm","password":"pw"}`,
		}
		item, ok := buildSingboxNodeInput(node, nodeIDToName, singboxNodeBuildOptions{selectable: false})
		if !ok {
			t.Fatalf("expected valid node to succeed")
		}
		if item.Selectable {
			t.Errorf("expected Selectable=false")
		}
		if item.Data["detour"] != "Relay-Group-A" {
			t.Errorf("expected RelayGroupName to take precedence over ChainProxyNodeID, got %v", item.Data["detour"])
		}
	})

	t.Run("invalid JSON or missing type returns false", func(t *testing.T) {
		cases := []storage.Node{
			{ID: 3, NodeName: "Empty", SingboxConfig: "   "},
			{ID: 4, NodeName: "BadJSON", SingboxConfig: "{invalid"},
			{ID: 5, NodeName: "NoType", SingboxConfig: `{"server":"1.1.1.1"}`},
		}
		for _, tc := range cases {
			if _, ok := buildSingboxNodeInput(tc, nodeIDToName, singboxNodeBuildOptions{selectable: true}); ok {
				t.Errorf("expected node %q to be rejected", tc.NodeName)
			}
		}
	})
}

func TestCollectSingboxRelayGroups_DeduplicationAndBackfill(t *testing.T) {
	entryA := storage.Node{
		ID:            1,
		NodeName:      "Entry-A",
		Enabled:       true,
		SingboxConfig: `{"type":"shadowsocks","server":"1.1.1.1","server_port":443,"method":"aes-128-gcm","password":"pw"}`,
	}
	entryDisabled := storage.Node{
		ID:            2,
		NodeName:      "Entry-Disabled",
		Enabled:       false,
		SingboxConfig: `{"type":"shadowsocks","server":"1.1.1.2","server_port":443,"method":"aes-128-gcm","password":"pw"}`,
	}
	landing1 := storage.Node{
		ID:                3,
		NodeName:          "Landing-1",
		Enabled:           true,
		RelayGroupName:    "RG-1",
		RelayGroupNodeIDs: []int64{1, 2, 999},
	}
	landing2 := storage.Node{
		ID:                4,
		NodeName:          "Landing-2",
		Enabled:           true,
		RelayGroupName:    "RG-1",
		RelayGroupNodeIDs: []int64{1},
	}
	nodeByID := map[int64]storage.Node{
		1: entryA,
		2: entryDisabled,
		3: landing1,
		4: landing2,
	}
	nodeIDToName := map[int64]string{
		1: entryA.NodeName,
		2: entryDisabled.NodeName,
		3: landing1.NodeName,
		4: landing2.NodeName,
	}

	seenTags := map[string]bool{"Landing-1": true, "Landing-2": true}
	var extraNodes []singboxNodeInput
	groups := collectSingboxRelayGroups([]storage.Node{landing1, landing2}, nodeByID, collectSingboxRelayGroupsOptions{
		onMember: func(member storage.Node) {
			if !seenTags[member.NodeName] {
				if item, ok := buildSingboxNodeInput(member, nodeIDToName, singboxNodeBuildOptions{selectable: true}); ok {
					extraNodes = append(extraNodes, item)
					seenTags[member.NodeName] = true
				}
			}
		},
	})

	if len(groups) != 1 {
		t.Fatalf("expected 1 deduplicated relay group, got %d: %+v", len(groups), groups)
	}
	g := groups[0]
	if g["name"] != "RG-1" || g["type"] != "urltest" || g["url"] != defaultSingboxRelayURL || g["interval"] != 300 || g["tolerance"] != 50 {
		t.Fatalf("unexpected relay group map: %+v", g)
	}
	proxies, _ := g["proxies"].([]string)
	if len(proxies) != 1 || proxies[0] != "Entry-A" {
		t.Fatalf("expected only enabled member Entry-A, got %v", proxies)
	}
	if len(extraNodes) != 1 || extraNodes[0].Tag != "Entry-A" {
		t.Fatalf("expected unseen enabled member Entry-A to be backfilled, got %+v", extraNodes)
	}
}

func TestCollectWorkspacePreviewNodes_NilRepoAndTruncation(t *testing.T) {
	nilHandler := &RuleTemplatesHandler{repo: nil}
	nodes, groups, total, truncated, err := nilHandler.collectWorkspacePreviewNodes(context.Background(), "admin")
	if err != nil || len(nodes) != 0 || len(groups) != 0 || total != 0 || truncated {
		t.Fatalf("expected empty result for nil repo, got nodes=%d groups=%d total=%d truncated=%v err=%v", len(nodes), len(groups), total, truncated, err)
	}

	repo := relayTestRepo(t)
	ctx := context.Background()
	const user = "admin"
	var firstID int64
	nodeOrder := make([]int64, 0, maxTemplatePreviewNodes+3)
	for i := range maxTemplatePreviewNodes + 3 {
		name := fmt.Sprintf("Preview-%03d", i)
		node := storage.Node{
			Username:      user,
			NodeName:      name,
			Protocol:      "shadowsocks",
			ResourceKind:  singbox.ResourceKindOutbound,
			SingboxConfig: fmt.Sprintf(`{"type":"shadowsocks","tag":%q,"server":"2.2.2.2","server_port":443,"method":"aes-128-gcm","password":"pw"}`, name),
			Enabled:       true,
		}
		if i == maxTemplatePreviewNodes+2 {
			node.RelayGroupName = "Truncated-RG"
			node.RelayGroupNodeIDs = []int64{firstID}
		}
		created, err := repo.CreateNode(ctx, node)
		if err != nil {
			t.Fatalf("CreateNode %d: %v", i, err)
		}
		if i == 0 {
			firstID = created.ID
		}
		nodeOrder = append(nodeOrder, created.ID)
	}
	if err := repo.UpsertUserSettings(ctx, storage.UserSettings{
		Username:  user,
		NodeOrder: nodeOrder,
	}); err != nil {
		t.Fatalf("UpsertUserSettings: %v", err)
	}

	h := &RuleTemplatesHandler{repo: repo}
	nodes, groups, total, truncated, err = h.collectWorkspacePreviewNodes(ctx, user)
	if err != nil {
		t.Fatalf("collectWorkspacePreviewNodes: %v", err)
	}
	if !truncated || len(nodes) != maxTemplatePreviewNodes || total != maxTemplatePreviewNodes+3 {
		t.Fatalf("expected truncation %d/%d, got len=%d total=%d truncated=%v", maxTemplatePreviewNodes, maxTemplatePreviewNodes+3, len(nodes), total, truncated)
	}
	if len(groups) != 0 {
		t.Fatalf("expected relay group on truncated tail node to be omitted, got %+v", groups)
	}
}

func TestSortNodesByNodeOrder_OrderingAndStability(t *testing.T) {
	nodes := []storage.Node{
		{ID: 10, NodeName: "Unordered-1"},
		{ID: 2, NodeName: "Second"},
		{ID: 20, NodeName: "Unordered-2"},
		{ID: 1, NodeName: "First"},
		{ID: 30, NodeName: "Unordered-3"},
	}
	sortNodesByNodeOrder(nodes, []int64{1, 2})

	wantIDs := []int64{1, 2, 10, 20, 30}
	for i, want := range wantIDs {
		if nodes[i].ID != want {
			t.Fatalf("index %d: got ID %d, want %d (full=%+v)", i, nodes[i].ID, want, nodes)
		}
	}
}
