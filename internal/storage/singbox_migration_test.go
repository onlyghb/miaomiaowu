package storage

import (
	"context"
	"database/sql"
	"encoding/json"
	"path/filepath"
	"testing"

	"miaomiaowu/internal/singbox"
)

func TestFreshDBNodesSingboxSchema(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "fresh.db")
	repo, err := NewTrafficRepository(dbPath)
	if err != nil {
		t.Fatalf("NewTrafficRepository failed: %v", err)
	}
	defer repo.Close()

	hasSingbox, err := repo.tableColumnExists("nodes", "singbox_config")
	if err != nil || !hasSingbox {
		t.Fatalf("expected nodes.singbox_config column, got has=%v err=%v", hasSingbox, err)
	}
	hasKind, err := repo.tableColumnExists("nodes", "resource_kind")
	if err != nil || !hasKind {
		t.Fatalf("expected nodes.resource_kind column, got has=%v err=%v", hasKind, err)
	}
	hasClash, err := repo.tableColumnExists("nodes", "clash_config")
	if err != nil || hasClash {
		t.Fatalf("expected nodes.clash_config column to be absent on fresh DB, got has=%v err=%v", hasClash, err)
	}

	ctx := context.Background()
	created, err := repo.CreateNode(ctx, Node{
		Username:      "admin",
		NodeName:      "WG-Home",
		Protocol:      "wireguard",
		SingboxConfig: `{"type":"wireguard","tag":"WG-Home","address":["10.0.0.2/32"],"private_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","peers":[{"address":"1.2.3.4","port":51820,"public_key":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=","allowed_ips":["0.0.0.0/0"]}]}`,
		ResourceKind:  singbox.ResourceKindEndpoint,
		Enabled:       true,
	})
	if err != nil {
		t.Fatalf("CreateNode failed: %v", err)
	}
	if created.ResourceKind != singbox.ResourceKindEndpoint {
		t.Fatalf("ResourceKind = %q, want %q", created.ResourceKind, singbox.ResourceKindEndpoint)
	}
}

func TestLegacyClashConfigMigrationAndIdempotency(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "legacy_nodes.db")
	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("open legacy db: %v", err)
	}

	seedStmts := []string{
		`CREATE TABLE nodes (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			username TEXT NOT NULL,
			raw_url TEXT NOT NULL,
			node_name TEXT NOT NULL,
			protocol TEXT NOT NULL,
			parsed_config TEXT NOT NULL,
			clash_config TEXT NOT NULL,
			enabled INTEGER NOT NULL DEFAULT 1,
			tag TEXT NOT NULL DEFAULT '手动输入',
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		// 1. Valid Clash Shadowsocks node
		`INSERT INTO nodes (username, raw_url, node_name, protocol, parsed_config, clash_config, enabled, tag)
		 VALUES ('admin', 'ss://legacy-ss', 'HK-SS', 'ss', '{}', '{"name":"HK-SS","type":"ss","server":"1.2.3.4","port":8388,"cipher":"aes-128-gcm","password":"secret"}', 1, 'airport-a')`,
		// 2. Valid Clash WireGuard node -> should migrate to resource_kind = 'endpoint'
		`INSERT INTO nodes (username, raw_url, node_name, protocol, parsed_config, clash_config, enabled, tag)
		 VALUES ('admin', 'wg://legacy-wg', 'WG-01', 'wireguard', '{}', '{"name":"WG-01","type":"wireguard","server":"5.6.7.8","port":51820,"ip":"10.0.0.2/32","private-key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","public-key":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB="}', 1, 'home')`,
		// 3. Malformed legacy clash_config -> must NOT fail startup and must preserve raw_url & metadata
		`INSERT INTO nodes (username, raw_url, node_name, protocol, parsed_config, clash_config, enabled, tag)
		 VALUES ('admin', 'vless://broken-but-preserved', 'Broken-Node', 'vless', '{}', '{not-valid-json', 1, 'keep-me')`,
	}

	for _, stmt := range seedStmts {
		if _, err := rawDB.Exec(stmt); err != nil {
			t.Fatalf("seed stmt failed: %v\nSQL: %s", err, stmt)
		}
	}
	if err := rawDB.Close(); err != nil {
		t.Fatalf("close legacy db: %v", err)
	}

	// Open twice to verify migration + restart idempotency.
	for attempt := 1; attempt <= 2; attempt++ {
		repo, err := NewTrafficRepository(dbPath)
		if err != nil {
			t.Fatalf("attempt %d: NewTrafficRepository failed: %v", attempt, err)
		}

		hasClash, err := repo.tableColumnExists("nodes", "clash_config")
		if err != nil || hasClash {
			t.Fatalf("attempt %d: expected clash_config dropped, has=%v err=%v", attempt, hasClash, err)
		}

		nodes, err := repo.ListNodes(context.Background(), "admin")
		if err != nil {
			t.Fatalf("attempt %d: ListNodes failed: %v", attempt, err)
		}
		if len(nodes) != 3 {
			t.Fatalf("attempt %d: expected 3 nodes, got %d", attempt, len(nodes))
		}

		byName := make(map[string]Node, len(nodes))
		for _, n := range nodes {
			byName[n.NodeName] = n
		}

		ssNode := byName["HK-SS"]
		if ssNode.ResourceKind != singbox.ResourceKindOutbound {
			t.Fatalf("attempt %d: HK-SS resource_kind = %q, want outbound", attempt, ssNode.ResourceKind)
		}
		if ssNode.RawURL != "ss://legacy-ss" || ssNode.Tag != "airport-a" {
			t.Fatalf("attempt %d: HK-SS metadata not preserved: %+v", attempt, ssNode)
		}
		var ssMap map[string]any
		if err := json.Unmarshal([]byte(ssNode.SingboxConfig), &ssMap); err != nil || ssMap["type"] != "shadowsocks" || ssMap["tag"] != "HK-SS" {
			t.Fatalf("attempt %d: HK-SS singbox_config unexpected: %s", attempt, ssNode.SingboxConfig)
		}

		wgNode := byName["WG-01"]
		if wgNode.ResourceKind != singbox.ResourceKindEndpoint {
			t.Fatalf("attempt %d: WG-01 resource_kind = %q, want endpoint", attempt, wgNode.ResourceKind)
		}
		var wgMap map[string]any
		if err := json.Unmarshal([]byte(wgNode.SingboxConfig), &wgMap); err != nil || wgMap["type"] != "wireguard" || wgMap["tag"] != "WG-01" {
			t.Fatalf("attempt %d: WG-01 singbox_config unexpected: %s", attempt, wgNode.SingboxConfig)
		}

		brokenNode := byName["Broken-Node"]
		if brokenNode.RawURL != "vless://broken-but-preserved" || brokenNode.Tag != "keep-me" || brokenNode.Protocol != "vless" {
			t.Fatalf("attempt %d: Broken-Node metadata/raw_url not preserved: %+v", attempt, brokenNode)
		}

		if err := repo.Close(); err != nil {
			t.Fatalf("attempt %d: Close failed: %v", attempt, err)
		}
	}
}
