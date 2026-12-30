package storage

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
)

func TestDropLegacyClashSchemaMigration(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "legacy_clash.db")

	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("open legacy db: %v", err)
	}

	legacySchema := []string{
		`CREATE TABLE rule_versions (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			filename TEXT NOT NULL,
			version INTEGER NOT NULL,
			content TEXT NOT NULL,
			created_by TEXT NOT NULL,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO rule_versions (filename, version, content, created_by) VALUES ('sub.yaml', 1, 'proxies: []', 'admin')`,
		`CREATE TABLE custom_rules (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			type TEXT NOT NULL,
			mode TEXT NOT NULL,
			content TEXT NOT NULL,
			enabled INTEGER NOT NULL DEFAULT 1,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO custom_rules (name, type, mode, content) VALUES ('r1', 'rules', 'prepend', '- MATCH,DIRECT')`,
		`CREATE TABLE custom_rule_applications (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			subscribe_file_id INTEGER NOT NULL,
			custom_rule_id INTEGER NOT NULL,
			rule_type TEXT NOT NULL,
			rule_mode TEXT NOT NULL,
			applied_content TEXT NOT NULL,
			content_hash TEXT NOT NULL
		)`,
		`INSERT INTO custom_rule_applications (subscribe_file_id, custom_rule_id, rule_type, rule_mode, applied_content, content_hash) VALUES (1, 1, 'rules', 'prepend', '', 'abc')`,
		`CREATE TABLE override_scripts (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			username TEXT NOT NULL,
			name TEXT NOT NULL,
			hook TEXT NOT NULL,
			content TEXT NOT NULL
		)`,
		`INSERT INTO override_scripts (username, name, hook, content) VALUES ('admin', 's1', 'post_fetch', 'function main(c){return c}')`,
		`CREATE TABLE templates (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			category TEXT NOT NULL DEFAULT 'clash',
			template_url TEXT NOT NULL DEFAULT '',
			rule_source TEXT NOT NULL DEFAULT ''
		)`,
		`INSERT INTO templates (name, category) VALUES ('acl4ssr', 'clash')`,
		`CREATE TABLE proxy_provider_configs (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			username TEXT NOT NULL,
			external_subscription_id INTEGER NOT NULL,
			name TEXT NOT NULL
		)`,
		`INSERT INTO proxy_provider_configs (username, external_subscription_id, name) VALUES ('admin', 1, 'pp1')`,
		`CREATE TABLE rule_providers (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL UNIQUE,
			content TEXT NOT NULL DEFAULT ''
		)`,
		`INSERT INTO rule_providers (name, content) VALUES ('direct', 'payload: []')`,
		`CREATE TABLE rule_template_sources (
			filename TEXT PRIMARY KEY,
			source_url TEXT NOT NULL
		)`,
		`INSERT INTO rule_template_sources (filename, source_url) VALUES ('a.yaml', 'https://example.com/a.yaml')`,
		`CREATE TABLE rule_template_owners (
			filename TEXT PRIMARY KEY,
			owner TEXT NOT NULL DEFAULT '',
			is_public INTEGER NOT NULL DEFAULT 0
		)`,
		`INSERT INTO rule_template_owners (filename, owner, is_public) VALUES ('a.yaml', 'admin', 1)`,
		// Seed core tables that MUST be preserved intact.
		`CREATE TABLE users (
			username TEXT PRIMARY KEY,
			email TEXT NOT NULL,
			nickname TEXT NOT NULL,
			password_hash TEXT NOT NULL,
			role TEXT NOT NULL,
			is_active INTEGER NOT NULL DEFAULT 1,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO users (username, email, nickname, password_hash, role) VALUES ('admin', 'admin@example.com', 'Admin', 'hash', 'admin')`,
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
		`INSERT INTO nodes (username, raw_url, node_name, protocol, parsed_config, clash_config, enabled, tag)
		 VALUES ('admin', 'vless://test', 'SG-01', 'vless', '{}', '{}', 1, 'sg')`,
		`CREATE TABLE subscribe_files (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			description TEXT,
			url TEXT NOT NULL,
			type TEXT NOT NULL CHECK (type IN ('create','import','upload')),
			filename TEXT NOT NULL,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			UNIQUE(name)
		)`,
		`INSERT INTO subscribe_files (name, description, url, type, filename) VALUES ('Main Sub', 'sing-box', '', 'create', 'main.json')`,
		`CREATE TABLE user_settings (
			username TEXT PRIMARY KEY,
			force_sync_external INTEGER NOT NULL DEFAULT 0,
			match_rule TEXT NOT NULL DEFAULT 'node_name',
			sync_scope TEXT NOT NULL DEFAULT 'saved_only',
			keep_node_name INTEGER NOT NULL DEFAULT 1,
			cache_expire_minutes INTEGER NOT NULL DEFAULT 0,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO user_settings (username, force_sync_external, match_rule) VALUES ('admin', 1, 'server_port')`,
	}

	for _, stmt := range legacySchema {
		if _, err := rawDB.Exec(stmt); err != nil {
			t.Fatalf("seed legacy stmt failed: %v\nSQL: %s", err, stmt)
		}
	}
	if err := rawDB.Close(); err != nil {
		t.Fatalf("close legacy db: %v", err)
	}

	droppedTables := []string{
		"rule_versions",
		"custom_rules",
		"custom_rule_applications",
		"override_scripts",
		"templates",
		"proxy_provider_configs",
		"rule_providers",
		"rule_template_sources",
		"rule_template_owners",
	}

	// Open with NewTrafficRepository twice to verify idempotency.
	for attempt := 1; attempt <= 2; attempt++ {
		repo, err := NewTrafficRepository(dbPath)
		if err != nil {
			t.Fatalf("attempt %d: NewTrafficRepository failed: %v", attempt, err)
		}

		for _, table := range droppedTables {
			var name string
			err := repo.db.QueryRow(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`, table).Scan(&name)
			if err != sql.ErrNoRows {
				t.Fatalf("attempt %d: expected table %s to be dropped, got err=%v name=%q", attempt, table, err, name)
			}
		}

		ctx := context.Background()

		user, err := repo.GetUser(ctx, "admin")
		if err != nil || user.Username != "admin" {
			t.Fatalf("attempt %d: expected admin user preserved, got user=%+v err=%v", attempt, user, err)
		}

		nodes, err := repo.ListNodes(ctx, "admin")
		if err != nil || len(nodes) != 1 || nodes[0].NodeName != "SG-01" {
			t.Fatalf("attempt %d: expected nodes preserved, got nodes=%+v err=%v", attempt, nodes, err)
		}

		files, err := repo.ListSubscribeFiles(ctx)
		if err != nil || len(files) != 1 || files[0].Filename != "main.json" {
			t.Fatalf("attempt %d: expected subscribe_files preserved, got files=%+v err=%v", attempt, files, err)
		}

		settings, err := repo.GetUserSettings(ctx, "admin")
		if err != nil || !settings.ForceSyncExternal || settings.MatchRule != "server_port" {
			t.Fatalf("attempt %d: expected user_settings preserved, got settings=%+v err=%v", attempt, settings, err)
		}

		if err := repo.Close(); err != nil {
			t.Fatalf("attempt %d: repo.Close failed: %v", attempt, err)
		}
	}
}
