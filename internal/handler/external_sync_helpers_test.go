package handler

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"miaomiaowu/internal/storage"
)

func TestDefaultAndLoadUserSyncSettings(t *testing.T) {
	defaults := defaultUserSyncSettings()
	if defaults.MatchRule != "node_name" || defaults.SyncScope != "saved_only" || !defaults.KeepNodeName || defaults.ForceSyncExternal || defaults.NodeNameFilter != defaultNodeNameFilterPattern {
		t.Fatalf("unexpected defaultUserSyncSettings: %+v", defaults)
	}

	repo := relayTestRepo(t)
	ctx := context.Background()

	// Missing user settings should return defaults.
	got := loadUserSyncSettings(ctx, repo, "missing-user", "", false)
	if got.MatchRule != defaults.MatchRule || got.SyncScope != defaults.SyncScope || got.KeepNodeName != defaults.KeepNodeName || got.NodeNameFilter != defaults.NodeNameFilter {
		t.Fatalf("expected fallback defaults, got %+v", got)
	}

	// Stored settings should be returned verbatim.
	stored := storage.UserSettings{
		Username:          "alice",
		MatchRule:         "type_server_port_cred",
		SyncScope:         "all",
		KeepNodeName:      false,
		ForceSyncExternal: true,
		NodeNameFilter:    "custom",
	}
	if err := repo.UpsertUserSettings(ctx, stored); err != nil {
		t.Fatalf("UpsertUserSettings: %v", err)
	}
	got = loadUserSyncSettings(ctx, repo, "alice", "[test]", true)
	if got.MatchRule != stored.MatchRule || got.SyncScope != stored.SyncScope || got.KeepNodeName != stored.KeepNodeName || got.ForceSyncExternal != stored.ForceSyncExternal || got.NodeNameFilter != stored.NodeNameFilter {
		t.Fatalf("expected stored settings %+v, got %+v", stored, got)
	}
}

func TestPersistExternalSubscriptionSyncResult(t *testing.T) {
	repo := relayTestRepo(t)
	ctx := context.Background()
	sub := storage.ExternalSubscription{
		Username: "admin",
		Name:     "Sub-1",
		URL:      "https://example.com/sub",
	}
	subID, err := repo.CreateExternalSubscription(ctx, sub)
	if err != nil {
		t.Fatalf("CreateExternalSubscription: %v", err)
	}
	sub.ID = subID

	if err := persistExternalSubscriptionSyncResult(ctx, repo, sub, 42); err != nil {
		t.Fatalf("persistExternalSubscriptionSyncResult: %v", err)
	}
	subs, err := repo.ListExternalSubscriptions(ctx, "admin")
	if err != nil || len(subs) != 1 {
		t.Fatalf("ListExternalSubscriptions: len=%d err=%v", len(subs), err)
	}
	if subs[0].NodeCount != 42 || subs[0].LastSyncAt == nil {
		t.Fatalf("expected NodeCount=42 and non-nil LastSyncAt, got %+v", subs[0])
	}
}

func TestMatchExternalNodeByEndpoint(t *testing.T) {
	makeCfg := func(typ, server string, port int, uuid string) string {
		b, _ := json.Marshal(map[string]any{
			"type": typ, "server": server, "server_port": port, "uuid": uuid,
		})
		return string(b)
	}

	existing := []storage.Node{
		{ID: 1, NodeName: "InvalidJSON", SingboxConfig: "{bad"},
		{ID: 2, NodeName: "First-VMess", SingboxConfig: makeCfg("vmess", "1.1.1.1", 443, "u1"), OriginalServer: "orig.example.com"},
		{ID: 3, NodeName: "Second-VLESS-A", SingboxConfig: makeCfg("vless", "orig.example.com", 443, "u-a")},
		{ID: 4, NodeName: "Third-VLESS-B", SingboxConfig: makeCfg("vless", "orig.example.com", 443, "u-b")},
	}

	// server_port matches first node using OriginalServer override.
	if got := matchExternalNodeByEndpoint(existing, "server_port", "", "orig.example.com", 443, ""); got == nil || got.ID != 2 {
		t.Fatalf("server_port: expected ID 2 (OriginalServer override & first-match), got %+v", got)
	}

	// type_server_port skips vmess and matches first vless.
	if got := matchExternalNodeByEndpoint(existing, "type_server_port", "vless", "orig.example.com", 443, ""); got == nil || got.ID != 3 {
		t.Fatalf("type_server_port: expected ID 3, got %+v", got)
	}

	// type_server_port_cred distinguishes by credential key.
	credB := nodeCredentialKey(map[string]any{"uuid": "u-b"})
	if got := matchExternalNodeByEndpoint(existing, "type_server_port_cred", "vless", "orig.example.com", 443, credB); got == nil || got.ID != 4 {
		t.Fatalf("type_server_port_cred: expected ID 4, got %+v", got)
	}

	// Guard checks: empty server, non-positive port, or missing type for type_* rules return nil.
	if got := matchExternalNodeByEndpoint(existing, "server_port", "", "", 443, ""); got != nil {
		t.Fatalf("expected nil for empty server, got %+v", got)
	}
	if got := matchExternalNodeByEndpoint(existing, "server_port", "", "orig.example.com", 0, ""); got != nil {
		t.Fatalf("expected nil for zero port, got %+v", got)
	}
	if got := matchExternalNodeByEndpoint(existing, "type_server_port", "", "orig.example.com", 443, ""); got != nil {
		t.Fatalf("expected nil for empty type on type_server_port, got %+v", got)
	}
}

func TestParseTrafficInfoFields_AndHeaders(t *testing.T) {
	// Integer-only mode (ParseTrafficInfoHeader) rejects floats and ignores expire=0.
	up, down, total, exp := ParseTrafficInfoHeader("upload=100; download=200.5; total=1000; expire=0")
	if up != 100 || down != 0 || total != 1000 || exp != nil {
		t.Fatalf("ParseTrafficInfoHeader integer-only mismatch: up=%d down=%d total=%d exp=%v", up, down, total, exp)
	}

	// Float-fallback mode parses decimal values.
	info := parseTrafficInfoFields("upload=100.9; download=200.5; total=1000.2; expire=1705276800.8", true)
	if !info.upload.set || info.upload.value != 100 || !info.upload.isFloat ||
		!info.download.set || info.download.value != 200 || !info.download.isFloat ||
		!info.total.set || info.total.value != 1000 || !info.total.isFloat ||
		info.expire == nil || info.expire.Unix() != 1705276800 || !info.expireFloat {
		t.Fatalf("parseTrafficInfoFields(allowFloat=true) mismatch: %+v", info)
	}

	// parseAndUpdateTrafficInfo must not clobber unset fields on storage.ExternalSubscription.
	repo := relayTestRepo(t)
	ctx := context.Background()
	origExpire := time.Unix(1800000000, 0)
	sub := storage.ExternalSubscription{
		Username: "admin",
		Name:     "TrafficSub",
		URL:      "https://example.com/traffic",
		Upload:   111,
		Download: 222,
		Total:    333,
		Expire:   &origExpire,
	}
	subID, err := repo.CreateExternalSubscription(ctx, sub)
	if err != nil {
		t.Fatalf("CreateExternalSubscription: %v", err)
	}
	sub.ID = subID

	parseAndUpdateTrafficInfo(ctx, repo, &sub, "download=444.9; expire=0")
	if sub.Upload != 111 || sub.Download != 444 || sub.Total != 333 || sub.Expire == nil || sub.Expire.Unix() != 1800000000 {
		t.Fatalf("unset fields were clobbered: %+v", sub)
	}
}
