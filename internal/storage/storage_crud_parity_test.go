package storage

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"miaomiaowu/internal/singbox"
)

func TestGetNodeByID_NormalizationAndNotFound(t *testing.T) {
	ctx := context.Background()

	// Nil repository returns ErrNodeNotFound.
	var nilRepo *TrafficRepository
	if _, err := nilRepo.GetNodeByID(ctx, 1); !errors.Is(err, ErrNodeNotFound) {
		t.Fatalf("nil repo GetNodeByID err = %v, want ErrNodeNotFound", err)
	}

	repo := newTestRepo(t)

	// Missing node returns ErrNodeNotFound.
	if _, err := repo.GetNodeByID(ctx, 99999); !errors.Is(err, ErrNodeNotFound) {
		t.Fatalf("missing GetNodeByID err = %v, want ErrNodeNotFound", err)
	}

	// Insert legacy rows with empty resource_kind = '' (COALESCE does not replace empty string).
	outboundRes, err := repo.db.ExecContext(ctx,
		`INSERT INTO nodes (username, raw_url, node_name, protocol, parsed_config, singbox_config, resource_kind, enabled, tag, tags, original_server, relay_group_name, relay_group_node_ids, probe_enabled)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		"alice", "vmess://legacy", "Legacy-VMess", "vmess", "{}", `{"type":"vmess"}`, "", 1, "hk", `["hk","vip"]`, "1.2.3.4", "relay-a", `[10,20]`, 1,
	)
	if err != nil {
		t.Fatalf("insert legacy outbound node: %v", err)
	}
	outboundID, err := outboundRes.LastInsertId()
	if err != nil {
		t.Fatalf("outbound last insert id: %v", err)
	}

	endpointRes, err := repo.db.ExecContext(ctx,
		`INSERT INTO nodes (username, raw_url, node_name, protocol, parsed_config, singbox_config, resource_kind, enabled, tag, tags)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		"alice", "", "Legacy-WG", "wireguard", "{}", `{"type":"wireguard"}`, "", 0, "wg", `[]`,
	)
	if err != nil {
		t.Fatalf("insert legacy endpoint node: %v", err)
	}
	endpointID, err := endpointRes.LastInsertId()
	if err != nil {
		t.Fatalf("endpoint last insert id: %v", err)
	}

	gotOutbound, err := repo.GetNodeByID(ctx, outboundID)
	if err != nil {
		t.Fatalf("GetNodeByID(outbound): %v", err)
	}
	if gotOutbound.ResourceKind != singbox.ResourceKindOutbound {
		t.Fatalf("GetNodeByID(outbound).ResourceKind = %q, want %q", gotOutbound.ResourceKind, singbox.ResourceKindOutbound)
	}
	if !gotOutbound.Enabled || !gotOutbound.ProbeEnabled {
		t.Fatalf("GetNodeByID(outbound) booleans = (enabled=%v, probe=%v), want (true, true)", gotOutbound.Enabled, gotOutbound.ProbeEnabled)
	}
	if !reflect.DeepEqual(gotOutbound.Tags, []string{"hk", "vip"}) {
		t.Fatalf("GetNodeByID(outbound).Tags = %v, want [hk vip]", gotOutbound.Tags)
	}
	if gotOutbound.RelayGroupName != "relay-a" || !reflect.DeepEqual(gotOutbound.RelayGroupNodeIDs, []int64{10, 20}) {
		t.Fatalf("GetNodeByID(outbound) relay = (%q, %v), want (relay-a, [10 20])", gotOutbound.RelayGroupName, gotOutbound.RelayGroupNodeIDs)
	}

	gotEndpoint, err := repo.GetNodeByID(ctx, endpointID)
	if err != nil {
		t.Fatalf("GetNodeByID(endpoint): %v", err)
	}
	if gotEndpoint.ResourceKind != singbox.ResourceKindEndpoint {
		t.Fatalf("GetNodeByID(endpoint).ResourceKind = %q, want %q", gotEndpoint.ResourceKind, singbox.ResourceKindEndpoint)
	}
	if gotEndpoint.Enabled || gotEndpoint.ProbeEnabled {
		t.Fatalf("GetNodeByID(endpoint) booleans = (enabled=%v, probe=%v), want (false, false)", gotEndpoint.Enabled, gotEndpoint.ProbeEnabled)
	}
	if !reflect.DeepEqual(gotEndpoint.Tags, []string{"wg"}) {
		t.Fatalf("GetNodeByID(endpoint).Tags = %v, want [wg]", gotEndpoint.Tags)
	}

	// Verify parity with GetNode and ListNodes.
	byGetNode, err := repo.GetNode(ctx, endpointID, "alice")
	if err != nil {
		t.Fatalf("GetNode(endpoint): %v", err)
	}
	if gotEndpoint.ResourceKind != byGetNode.ResourceKind {
		t.Fatalf("ResourceKind drift between GetNodeByID (%q) and GetNode (%q)", gotEndpoint.ResourceKind, byGetNode.ResourceKind)
	}

	listed, err := repo.ListNodes(ctx, "alice")
	if err != nil {
		t.Fatalf("ListNodes: %v", err)
	}
	byID := make(map[int64]Node, len(listed))
	for _, n := range listed {
		byID[n.ID] = n
	}
	if byID[outboundID].ResourceKind != gotOutbound.ResourceKind {
		t.Fatalf("ResourceKind drift for outbound: ListNodes=%q GetNodeByID=%q", byID[outboundID].ResourceKind, gotOutbound.ResourceKind)
	}
	if byID[endpointID].ResourceKind != gotEndpoint.ResourceKind {
		t.Fatalf("ResourceKind drift for endpoint: ListNodes=%q GetNodeByID=%q", byID[endpointID].ResourceKind, gotEndpoint.ResourceKind)
	}
}

func TestUpdateNode(t *testing.T) {
	repo := newTestRepo(t)
	ctx := context.Background()
	const user = "alice"

	// ID <= 0 check must precede write preparation validation.
	if _, err := repo.UpdateNode(ctx, Node{ID: 0}); err == nil || err.Error() != "node id is required" {
		t.Fatalf("UpdateNode(ID=0) err = %v, want 'node id is required'", err)
	}

	target := mustCreateNode(t, repo, Node{
		Username:      user,
		NodeName:      "Target",
		Protocol:      "trojan",
		SingboxConfig: `{"type":"trojan"}`,
		Enabled:       true,
	})
	relayMember := mustCreateNode(t, repo, Node{
		Username:      user,
		NodeName:      "RelayMember",
		Protocol:      "trojan",
		SingboxConfig: `{"type":"trojan"}`,
		Enabled:       true,
	})
	node := mustCreateNode(t, repo, Node{
		Username:      user,
		NodeName:      "Origin",
		Protocol:      "vmess",
		SingboxConfig: `{"type":"vmess"}`,
		Enabled:       false,
	})

	// Update with whitespace, uppercase protocol, empty SingboxConfig & Tag defaults,
	// and both RelayGroupNodeIDs + ChainProxyNodeID set (relay group takes precedence).
	chainID := target.ID
	updated, err := repo.UpdateNode(ctx, Node{
		ID:                node.ID,
		Username:          "  " + user + "  ",
		RawURL:            "  wireguard://example  ",
		NodeName:          "  Updated-WG  ",
		Protocol:          "  WireGuard  ",
		SingboxConfig:     "",
		Tag:               "   ",
		Enabled:           true,
		ChainProxyNodeID:  &chainID,
		RelayGroupName:    "group-1",
		RelayGroupNodeIDs: []int64{relayMember.ID},
	})
	if err != nil {
		t.Fatalf("UpdateNode(relay precedence): %v", err)
	}
	if updated.NodeName != "Updated-WG" || updated.RawURL != "wireguard://example" || updated.Protocol != "wireguard" {
		t.Fatalf("trimmed/normalized fields mismatch: %+v", updated)
	}
	if updated.ResourceKind != singbox.ResourceKindEndpoint {
		t.Fatalf("ResourceKind = %q, want %q", updated.ResourceKind, singbox.ResourceKindEndpoint)
	}
	if updated.SingboxConfig != "{}" {
		t.Fatalf("SingboxConfig = %q, want {}", updated.SingboxConfig)
	}
	if updated.Tag != "手动输入" || !reflect.DeepEqual(updated.Tags, []string{"手动输入"}) {
		t.Fatalf("default tag/tags mismatch: tag=%q tags=%v", updated.Tag, updated.Tags)
	}
	if !updated.Enabled {
		t.Fatalf("Enabled = false, want true")
	}
	if updated.ChainProxyNodeID != nil {
		t.Fatalf("ChainProxyNodeID = %v, want nil when RelayGroupNodeIDs is set", *updated.ChainProxyNodeID)
	}
	if updated.RelayGroupName != "group-1" || !reflect.DeepEqual(updated.RelayGroupNodeIDs, []int64{relayMember.ID}) {
		t.Fatalf("relay group mismatch: name=%q ids=%v", updated.RelayGroupName, updated.RelayGroupNodeIDs)
	}

	// Switch to ChainProxyNodeID without RelayGroupNodeIDs -> clears RelayGroupName.
	updated2, err := repo.UpdateNode(ctx, Node{
		ID:               node.ID,
		Username:         user,
		RawURL:           "vmess://updated",
		NodeName:         "Updated-VMess",
		Protocol:         "vmess",
		SingboxConfig:    `{"type":"vmess"}`,
		Tags:             []string{"jp", "fast"},
		Enabled:          false,
		ChainProxyNodeID: &chainID,
		RelayGroupName:   "stale-group",
	})
	if err != nil {
		t.Fatalf("UpdateNode(chain proxy): %v", err)
	}
	if updated2.ChainProxyNodeID == nil || *updated2.ChainProxyNodeID != chainID {
		t.Fatalf("ChainProxyNodeID = %v, want %d", updated2.ChainProxyNodeID, chainID)
	}
	if updated2.RelayGroupName != "" || len(updated2.RelayGroupNodeIDs) != 0 {
		t.Fatalf("expected relay group cleared, got name=%q ids=%v", updated2.RelayGroupName, updated2.RelayGroupNodeIDs)
	}
	if updated2.Tag != "jp" || !reflect.DeepEqual(updated2.Tags, []string{"jp", "fast"}) {
		t.Fatalf("tags sync mismatch: tag=%q tags=%v", updated2.Tag, updated2.Tags)
	}

	// Non-existent ID or mismatched username returns ErrNodeNotFound.
	if _, err := repo.UpdateNode(ctx, Node{
		ID:            99999,
		Username:      user,
		RawURL:        "vmess://x",
		NodeName:      "Missing",
		Protocol:      "vmess",
		SingboxConfig: `{"type":"vmess"}`,
	}); !errors.Is(err, ErrNodeNotFound) {
		t.Fatalf("UpdateNode(missing) err = %v, want ErrNodeNotFound", err)
	}
	if _, err := repo.UpdateNode(ctx, Node{
		ID:            node.ID,
		Username:      "bob",
		RawURL:        "vmess://x",
		NodeName:      "WrongUser",
		Protocol:      "vmess",
		SingboxConfig: `{"type":"vmess"}`,
	}); !errors.Is(err, ErrNodeNotFound) {
		t.Fatalf("UpdateNode(wrong user) err = %v, want ErrNodeNotFound", err)
	}
}

func TestNodeWriteValidationParity(t *testing.T) {
	repo := newTestRepo(t)
	ctx := context.Background()

	existing := mustCreateNode(t, repo, Node{
		Username:      "alice",
		NodeName:      "Valid",
		Protocol:      "vmess",
		SingboxConfig: `{"type":"vmess"}`,
	})

	cases := []struct {
		name    string
		input   Node
		wantErr string
	}{
		{
			name:    "empty username",
			input:   Node{Username: "  ", RawURL: "vmess://a", NodeName: "n", Protocol: "vmess"},
			wantErr: "username is required",
		},
		{
			name:    "empty raw url and singbox config",
			input:   Node{Username: "alice", RawURL: "  ", SingboxConfig: "", NodeName: "n", Protocol: "vmess"},
			wantErr: "raw URL or singbox config is required",
		},
		{
			name:    "empty node name",
			input:   Node{Username: "alice", RawURL: "vmess://a", NodeName: "  ", Protocol: "vmess"},
			wantErr: "node name is required",
		},
		{
			name:    "empty protocol",
			input:   Node{Username: "alice", RawURL: "vmess://a", NodeName: "n", Protocol: "  "},
			wantErr: "protocol is required",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, createErr := repo.CreateNode(ctx, tc.input)
			if createErr == nil || createErr.Error() != tc.wantErr {
				t.Fatalf("CreateNode err = %v, want %q", createErr, tc.wantErr)
			}

			upd := tc.input
			upd.ID = existing.ID
			_, updateErr := repo.UpdateNode(ctx, upd)
			if updateErr == nil || updateErr.Error() != tc.wantErr {
				t.Fatalf("UpdateNode err = %v, want %q", updateErr, tc.wantErr)
			}
		})
	}
}

func TestExternalSubscriptionWriteValidationParityAndScanning(t *testing.T) {
	repo := newTestRepo(t)
	ctx := context.Background()

	// ID <= 0 check must precede write preparation validation.
	if err := repo.UpdateExternalSubscription(ctx, ExternalSubscription{ID: 0}); err == nil || err.Error() != "subscription id is required" {
		t.Fatalf("UpdateExternalSubscription(ID=0) err = %v, want 'subscription id is required'", err)
	}

	lastSync := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
	expire := time.Date(2027, 5, 1, 10, 0, 0, 0, time.UTC)

	id, err := repo.CreateExternalSubscription(ctx, ExternalSubscription{
		Username:              " alice ",
		Name:                  " Sub A ",
		URL:                   " https://example.com/sub-a ",
		UserAgent:             "   ",
		TrafficMode:           "   ",
		AutoUpdate:            true,
		UpdateIntervalMinutes: -15,
		LastSyncAt:            &lastSync,
		Expire:                &expire,
	})
	if err != nil {
		t.Fatalf("CreateExternalSubscription: %v", err)
	}

	assertSub := func(t *testing.T, got ExternalSubscription) {
		t.Helper()
		if got.Username != "alice" || got.Name != "Sub A" || got.URL != "https://example.com/sub-a" {
			t.Fatalf("trimmed fields mismatch: %+v", got)
		}
		if got.UserAgent != DefaultExternalSubscriptionUserAgent || got.TrafficMode != "both" {
			t.Fatalf("defaults mismatch: ua=%q mode=%q", got.UserAgent, got.TrafficMode)
		}
		if !got.AutoUpdate || got.UpdateIntervalMinutes != 0 {
			t.Fatalf("autoUpdate/interval mismatch: auto=%v interval=%d", got.AutoUpdate, got.UpdateIntervalMinutes)
		}
		if got.LastSyncAt == nil || !got.LastSyncAt.UTC().Equal(lastSync) {
			t.Fatalf("LastSyncAt = %v, want %v", got.LastSyncAt, lastSync)
		}
		if got.Expire == nil || !got.Expire.UTC().Equal(expire) {
			t.Fatalf("Expire = %v, want %v", got.Expire, expire)
		}
	}

	gotByID, err := repo.GetExternalSubscription(ctx, id, "alice")
	if err != nil {
		t.Fatalf("GetExternalSubscription: %v", err)
	}
	assertSub(t, gotByID)

	gotByURL, err := repo.GetExternalSubscriptionByURL(ctx, "alice", "https://example.com/sub-a")
	if err != nil {
		t.Fatalf("GetExternalSubscriptionByURL: %v", err)
	}
	assertSub(t, gotByURL)

	listed, err := repo.ListExternalSubscriptions(ctx, "alice")
	if err != nil || len(listed) != 1 {
		t.Fatalf("ListExternalSubscriptions = (%v, %v)", listed, err)
	}
	assertSub(t, listed[0])

	all, err := repo.ListAllExternalSubscriptions(ctx)
	if err != nil || len(all) != 1 {
		t.Fatalf("ListAllExternalSubscriptions = (%v, %v)", all, err)
	}
	assertSub(t, all[0])

	// Update with defaults & negative interval clamping.
	if err := repo.UpdateExternalSubscription(ctx, ExternalSubscription{
		ID:                    id,
		Username:              " alice ",
		Name:                  " Sub A2 ",
		URL:                   " https://example.com/sub-a2 ",
		UserAgent:             "",
		TrafficMode:           "",
		AutoUpdate:            false,
		UpdateIntervalMinutes: -5,
	}); err != nil {
		t.Fatalf("UpdateExternalSubscription: %v", err)
	}
	afterUpdate, err := repo.GetExternalSubscription(ctx, id, "alice")
	if err != nil {
		t.Fatalf("GetExternalSubscription after update: %v", err)
	}
	if afterUpdate.Name != "Sub A2" || afterUpdate.URL != "https://example.com/sub-a2" ||
		afterUpdate.UserAgent != DefaultExternalSubscriptionUserAgent || afterUpdate.TrafficMode != "both" ||
		afterUpdate.AutoUpdate || afterUpdate.UpdateIntervalMinutes != 0 {
		t.Fatalf("updated fields mismatch: %+v", afterUpdate)
	}

	// Custom User-Agent values (including explicit clash-meta/2.4.0) are preserved on create, read, and update.
	customID, err := repo.CreateExternalSubscription(ctx, ExternalSubscription{
		Username:  "alice",
		Name:      "Sub Custom UA",
		URL:       "https://example.com/sub-custom",
		UserAgent: "  clash-meta/2.4.0  ",
	})
	if err != nil {
		t.Fatalf("CreateExternalSubscription custom UA: %v", err)
	}
	gotCustom, err := repo.GetExternalSubscription(ctx, customID, "alice")
	if err != nil {
		t.Fatalf("GetExternalSubscription custom UA: %v", err)
	}
	if gotCustom.UserAgent != "clash-meta/2.4.0" {
		t.Fatalf("custom UserAgent = %q, want %q", gotCustom.UserAgent, "clash-meta/2.4.0")
	}
	gotCustom.UserAgent = "my-custom-client/1.0"
	if err := repo.UpdateExternalSubscription(ctx, gotCustom); err != nil {
		t.Fatalf("UpdateExternalSubscription custom UA: %v", err)
	}
	gotCustomUpdated, err := repo.GetExternalSubscription(ctx, customID, "alice")
	if err != nil {
		t.Fatalf("GetExternalSubscription custom UA updated: %v", err)
	}
	if gotCustomUpdated.UserAgent != "my-custom-client/1.0" {
		t.Fatalf("updated custom UserAgent = %q, want %q", gotCustomUpdated.UserAgent, "my-custom-client/1.0")
	}

	cases := []struct {
		name    string
		input   ExternalSubscription
		wantErr string
	}{
		{
			name:    "empty username",
			input:   ExternalSubscription{Username: " ", Name: "n", URL: "https://example.com"},
			wantErr: "username is required",
		},
		{
			name:    "empty name",
			input:   ExternalSubscription{Username: "alice", Name: " ", URL: "https://example.com"},
			wantErr: "subscription name is required",
		},
		{
			name:    "empty url",
			input:   ExternalSubscription{Username: "alice", Name: "n", URL: " "},
			wantErr: "subscription url is required",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := repo.CreateExternalSubscription(ctx, tc.input); err == nil || err.Error() != tc.wantErr {
				t.Fatalf("CreateExternalSubscription err = %v, want %q", err, tc.wantErr)
			}

			upd := tc.input
			upd.ID = id
			if err := repo.UpdateExternalSubscription(ctx, upd); err == nil || err.Error() != tc.wantErr {
				t.Fatalf("UpdateExternalSubscription err = %v, want %q", err, tc.wantErr)
			}
		})
	}
}

func TestSubscribeFileWriteValidationParity(t *testing.T) {
	repo := newTestRepo(t)
	ctx := context.Background()

	// ID <= 0 check must precede write preparation validation.
	if _, err := repo.UpdateSubscribeFile(ctx, SubscribeFile{ID: 0}); err == nil || err.Error() != "subscribe file id is required" {
		t.Fatalf("UpdateSubscribeFile(ID=0) err = %v, want 'subscribe file id is required'", err)
	}

	// Create with mixed-case type, whitespace, and upload type with empty URL.
	created, err := repo.CreateSubscribeFile(ctx, SubscribeFile{
		Name:        "  Upload Sub  ",
		Description: "  desc  ",
		Type:        "  UPLOAD  ",
		Filename:    "  upload.yaml  ",
		RawOutput:   true,
	})
	if err != nil {
		t.Fatalf("CreateSubscribeFile: %v", err)
	}
	if created.Name != "Upload Sub" || created.Description != "desc" || created.Type != SubscribeTypeUpload || created.Filename != "upload.yaml" {
		t.Fatalf("trimmed/normalized subscribe file mismatch: %+v", created)
	}
	if !created.RawOutput {
		t.Fatalf("CreateSubscribeFile RawOutput = false, want true")
	}

	cases := []struct {
		name    string
		input   SubscribeFile
		wantErr string
	}{
		{
			name:    "empty name",
			input:   SubscribeFile{Name: " ", Type: SubscribeTypeCreate, Filename: "a.yaml"},
			wantErr: "subscribe file name is required",
		},
		{
			name:    "invalid type",
			input:   SubscribeFile{Name: "a", Type: "unknown", Filename: "a.yaml"},
			wantErr: "invalid subscribe file type",
		},
		{
			name:    "import missing url",
			input:   SubscribeFile{Name: "a", Type: " IMPORT ", URL: " ", Filename: "a.yaml"},
			wantErr: "subscribe file url is required",
		},
		{
			name:    "empty filename",
			input:   SubscribeFile{Name: "a", Type: SubscribeTypeUpload, Filename: " "},
			wantErr: "subscribe file filename is required",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := repo.CreateSubscribeFile(ctx, tc.input); err == nil || err.Error() != tc.wantErr {
				t.Fatalf("CreateSubscribeFile err = %v, want %q", err, tc.wantErr)
			}

			upd := tc.input
			upd.ID = created.ID
			if _, err := repo.UpdateSubscribeFile(ctx, upd); err == nil || err.Error() != tc.wantErr {
				t.Fatalf("UpdateSubscribeFile err = %v, want %q", err, tc.wantErr)
			}
		})
	}
}
