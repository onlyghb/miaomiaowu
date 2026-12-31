package storage

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
)

func TestDropServerProbeSchemaMigration(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "legacy.db")

	// Seed a legacy database with server-probe tables, columns, and real data in nodes and user_settings.
	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("open legacy db: %v", err)
	}

	legacySchema := []string{
		`CREATE TABLE traffic_records (
			date TEXT PRIMARY KEY,
			total_limit INTEGER NOT NULL,
			total_used INTEGER NOT NULL,
			total_remaining INTEGER NOT NULL,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO traffic_records (date, total_limit, total_used, total_remaining) VALUES ('2026-01-01', 1000, 200, 800)`,
		`CREATE TABLE probe_configs (
			id INTEGER PRIMARY KEY CHECK (id = 1),
			probe_type TEXT NOT NULL CHECK (probe_type IN ('nezha','nezhav0','dstatus','komari')),
			address TEXT NOT NULL,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO probe_configs (id, probe_type, address) VALUES (1, 'nezha', 'https://probe.example.com')`,
		`CREATE TABLE probe_servers (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			config_id INTEGER NOT NULL,
			server_id TEXT NOT NULL,
			name TEXT NOT NULL,
			traffic_method TEXT NOT NULL CHECK (traffic_method IN ('up','down','both')),
			monthly_traffic_bytes INTEGER NOT NULL DEFAULT 0,
			position INTEGER NOT NULL DEFAULT 0,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			FOREIGN KEY(config_id) REFERENCES probe_configs(id) ON DELETE CASCADE,
			UNIQUE(config_id, server_id)
		)`,
		`INSERT INTO probe_servers (config_id, server_id, name, traffic_method, monthly_traffic_bytes, position) VALUES (1, 'srv-1', 'HK-01', 'both', 1073741824, 0)`,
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
			original_server TEXT,
			probe_server TEXT,
			tags TEXT NOT NULL DEFAULT '[]',
			probe_enabled INTEGER NOT NULL DEFAULT 0,
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO nodes (username, raw_url, node_name, protocol, parsed_config, clash_config, enabled, tag, original_server, probe_server, tags, probe_enabled)
		 VALUES ('admin', 'vless://test', 'HK Node', 'vless', '{}', '{}', 1, 'hk', '1.2.3.4', 'HK-01', '["hk"]', 1)`,
		`CREATE TABLE user_settings (
			username TEXT PRIMARY KEY,
			force_sync_external INTEGER NOT NULL DEFAULT 0,
			match_rule TEXT NOT NULL DEFAULT 'node_name',
			sync_scope TEXT NOT NULL DEFAULT 'saved_only',
			keep_node_name INTEGER NOT NULL DEFAULT 1,
			cache_expire_minutes INTEGER NOT NULL DEFAULT 0,
			sync_traffic INTEGER NOT NULL DEFAULT 0,
			enable_probe_binding INTEGER NOT NULL DEFAULT 0,
			custom_rules_enabled INTEGER NOT NULL DEFAULT 1,
			template_version TEXT NOT NULL DEFAULT 'v3',
			enable_proxy_provider INTEGER NOT NULL DEFAULT 0,
			default_template_filename TEXT NOT NULL DEFAULT '',
			default_surge_template_filename TEXT NOT NULL DEFAULT '',
			default_loon_template_filename TEXT NOT NULL DEFAULT '',
			default_qx_template_filename TEXT NOT NULL DEFAULT '',
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO user_settings (username, force_sync_external, match_rule, sync_traffic, enable_probe_binding, custom_rules_enabled, template_version, enable_proxy_provider, default_template_filename)
		 VALUES ('admin', 1, 'server_port', 1, 1, 1, 'v3', 1, 'legacy.yaml')`,
		`CREATE TABLE subscribe_files (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL UNIQUE,
			description TEXT,
			url TEXT NOT NULL,
			type TEXT NOT NULL CHECK (type IN ('create','import','upload')),
			filename TEXT NOT NULL,
			auto_sync_custom_rules INTEGER NOT NULL DEFAULT 1,
			selected_custom_rule_ids TEXT NOT NULL DEFAULT '[]',
			selected_override_script_ids TEXT NOT NULL DEFAULT '[]',
			stats_server_ids TEXT NOT NULL DEFAULT '',
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO subscribe_files (name, description, url, type, filename, auto_sync_custom_rules, selected_custom_rule_ids, selected_override_script_ids, stats_server_ids)
		 VALUES ('main-sub', 'active sub', '', 'create', 'main.json', 1, '[1,2]', '[3]', 'srv-1')`,
		`CREATE TABLE system_config (
			id INTEGER PRIMARY KEY CHECK (id = 1),
			proxy_groups_source_url TEXT NOT NULL DEFAULT '',
			client_compatibility_mode INTEGER NOT NULL DEFAULT 0,
			enable_override_scripts INTEGER NOT NULL DEFAULT 0,
			subscription_output_format TEXT NOT NULL DEFAULT 'yaml',
			created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
		)`,
		`INSERT INTO system_config (id, proxy_groups_source_url, client_compatibility_mode, enable_override_scripts, subscription_output_format)
		 VALUES (1, 'https://legacy.example/groups.json', 1, 1, 'json')`,
	}
	for _, stmt := range legacySchema {
		if _, err := rawDB.Exec(stmt); err != nil {
			t.Fatalf("seed legacy stmt failed: %v\nSQL: %s", err, stmt)
		}
	}
	if err := rawDB.Close(); err != nil {
		t.Fatalf("close legacy db: %v", err)
	}

	// Open with NewTrafficRepository twice to verify migration and idempotency.
	for attempt := 1; attempt <= 2; attempt++ {
		repo, err := NewTrafficRepository(dbPath)
		if err != nil {
			t.Fatalf("attempt %d: NewTrafficRepository failed: %v", attempt, err)
		}

		// Verify dropped tables no longer exist.
		for _, table := range []string{"traffic_records", "probe_configs", "probe_servers"} {
			var name string
			err := repo.db.QueryRow(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`, table).Scan(&name)
			if err != sql.ErrNoRows {
				t.Fatalf("attempt %d: expected table %s to be dropped, got err=%v name=%q", attempt, table, err, name)
			}
		}

		// Verify dropped columns no longer exist.
		for _, tc := range []struct {
			table  string
			column string
		}{
			{"nodes", "probe_server"},
			{"user_settings", "sync_traffic"},
			{"user_settings", "enable_probe_binding"},
			{"subscribe_files", "stats_server_ids"},
			{"subscribe_files", "auto_sync_custom_rules"},
			{"subscribe_files", "selected_custom_rule_ids"},
			{"subscribe_files", "selected_override_script_ids"},
			{"user_settings", "custom_rules_enabled"},
			{"user_settings", "template_version"},
			{"user_settings", "enable_proxy_provider"},
			{"user_settings", "default_template_filename"},
			{"user_settings", "default_surge_template_filename"},
			{"user_settings", "default_loon_template_filename"},
			{"user_settings", "default_qx_template_filename"},
			{"system_config", "proxy_groups_source_url"},
			{"system_config", "enable_override_scripts"},
			{"system_config", "subscription_output_format"},
		} {
			exists, err := repo.tableColumnExists(tc.table, tc.column)
			if err != nil {
				t.Fatalf("attempt %d: tableColumnExists(%s, %s): %v", attempt, tc.table, tc.column, err)
			}
			if exists {
				t.Fatalf("attempt %d: expected column %s.%s to be dropped", attempt, tc.table, tc.column)
			}
		}

		// Verify existing nodes data (including probe_enabled) was preserved without data loss.
		nodes, err := repo.ListNodes(context.Background(), "admin")
		if err != nil {
			t.Fatalf("attempt %d: ListNodes failed: %v", attempt, err)
		}
		if len(nodes) != 1 || nodes[0].NodeName != "HK Node" || !nodes[0].ProbeEnabled || nodes[0].OriginalServer != "1.2.3.4" {
			t.Fatalf("attempt %d: unexpected node data after migration: %+v", attempt, nodes)
		}

		// Verify existing user_settings data was preserved without data loss.
		settings, err := repo.GetUserSettings(context.Background(), "admin")
		if err != nil {
			t.Fatalf("attempt %d: GetUserSettings failed: %v", attempt, err)
		}
		if !settings.ForceSyncExternal || settings.MatchRule != "server_port" {
			t.Fatalf("attempt %d: unexpected user_settings after migration: %+v", attempt, settings)
		}

		// Verify existing subscribe_files data was preserved without data loss.
		files, err := repo.ListSubscribeFiles(context.Background())
		if err != nil {
			t.Fatalf("attempt %d: ListSubscribeFiles failed: %v", attempt, err)
		}
		if len(files) != 1 || files[0].Name != "main-sub" || files[0].Filename != "main.json" {
			t.Fatalf("attempt %d: unexpected subscribe_files after migration: %+v", attempt, files)
		}

		// Verify existing system_config data was preserved without data loss.
		sysCfg, err := repo.GetSystemConfig(context.Background())
		if err != nil {
			t.Fatalf("attempt %d: GetSystemConfig failed: %v", attempt, err)
		}
		if !sysCfg.ClientCompatibilityMode {
			t.Fatalf("attempt %d: unexpected system_config after migration: %+v", attempt, sysCfg)
		}

		if err := repo.Close(); err != nil {
			t.Fatalf("attempt %d: repo.Close failed: %v", attempt, err)
		}
	}
}
