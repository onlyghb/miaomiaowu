package storage

import (
	"encoding/json"
	"fmt"
	"log"
	"strings"

	"miaomiaowu/internal/singbox"
)

// migrateNodesClashToSingbox runs a one-time idempotent startup migration for databases
// that still contain the legacy `clash_config` column on `nodes`.
//
// For each row:
//   - Extracts legacy `dialer-proxy` into `chain_proxy_node_id` if unset.
//   - Converts `clash_config` into canonical sing-box JSON (`singbox_config`) and sets `resource_kind`
//     ("outbound" or "endpoint").
//   - If conversion fails for a row, preserves `raw_url` and existing metadata, stores a safe fallback
//     in `singbox_config`, logs a warning, and continues without aborting startup.
//   - Drops the legacy `clash_config` column so subsequent startups are fast no-ops.
func (r *TrafficRepository) migrateNodesClashToSingbox() error {
	hasLegacyCol, err := r.tableColumnExists("nodes", "clash_config")
	if err != nil {
		return err
	}
	if !hasLegacyCol {
		return nil
	}

	type legacyRow struct {
		id               int64
		username         string
		nodeName         string
		protocol         string
		clashConfig      string
		singboxConfig    string
		resourceKind     string
		chainProxyNodeID *int64
	}

	items, err := func() ([]legacyRow, error) {
		rows, err := r.db.Query(`SELECT id, username, node_name, protocol, COALESCE(clash_config, ''), COALESCE(singbox_config, ''), COALESCE(resource_kind, 'outbound'), chain_proxy_node_id FROM nodes`)
		if err != nil {
			return nil, fmt.Errorf("query legacy nodes: %w", err)
		}
		defer rows.Close()

		var out []legacyRow
		for rows.Next() {
			var item legacyRow
			if scanErr := rows.Scan(&item.id, &item.username, &item.nodeName, &item.protocol, &item.clashConfig, &item.singboxConfig, &item.resourceKind, &item.chainProxyNodeID); scanErr != nil {
				return nil, fmt.Errorf("scan legacy node: %w", scanErr)
			}
			out = append(out, item)
		}
		if err := rows.Err(); err != nil {
			return nil, fmt.Errorf("iterate legacy nodes: %w", err)
		}
		return out, nil
	}()
	if err != nil {
		return err
	}

	for _, item := range items {
		// Skip rows already migrated to non-empty singbox_config
		trimmedSB := strings.TrimSpace(item.singboxConfig)
		if trimmedSB != "" && trimmedSB != "{}" {
			continue
		}

		rawLegacy := strings.TrimSpace(item.clashConfig)
		chainID := item.chainProxyNodeID

		// Extract legacy dialer-proxy into chain_proxy_node_id before converting
		if rawLegacy != "" {
			var cfgMap map[string]any
			if json.Unmarshal([]byte(rawLegacy), &cfgMap) == nil && cfgMap != nil {
				if chainID == nil {
					if dialerProxy, ok := cfgMap["dialer-proxy"].(string); ok && strings.TrimSpace(dialerProxy) != "" {
						var targetID int64
						if qErr := r.db.QueryRow(`SELECT id FROM nodes WHERE username = ? AND node_name = ? AND id != ? LIMIT 1`, item.username, dialerProxy, item.id).Scan(&targetID); qErr == nil {
							chainID = &targetID
							delete(cfgMap, "dialer-proxy")
							if cleaned, mErr := json.Marshal(cfgMap); mErr == nil {
								rawLegacy = string(cleaned)
							}
						}
					}
				}
			}
		}

		sbJSON := "{}"
		kind := singbox.NormalizeResourceKind(item.resourceKind, item.protocol)
		protocol := strings.ToLower(strings.TrimSpace(item.protocol))

		if rawLegacy != "" && rawLegacy != "{}" {
			converted, detectedKind, detectedProto, convErr := singbox.ConvertClashJSONToSingbox(rawLegacy, item.nodeName)
			if convErr != nil {
				// Preserve row metadata & raw_url even if legacy clash_config fails conversion.
				log.Printf("[Migration] node id=%d (%s) legacy clash_config conversion failed (preserving metadata & raw_url): %v", item.id, item.nodeName, convErr)
				sbJSON = "{}"
			} else {
				sbJSON = converted
				kind = detectedKind
				if detectedProto != "" {
					protocol = detectedProto
				}
			}
		}

		if _, err := r.db.Exec(
			`UPDATE nodes SET singbox_config = ?, resource_kind = ?, protocol = ?, parsed_config = ?, chain_proxy_node_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
			sbJSON, kind, protocol, sbJSON, chainID, item.id,
		); err != nil {
			return fmt.Errorf("update migrated node %d: %w", item.id, err)
		}
	}

	// Drop legacy clash_config column so the schema matches fresh databases and restarts are no-ops.
	if _, err := r.db.Exec(`ALTER TABLE nodes DROP COLUMN clash_config`); err != nil {
		return fmt.Errorf("drop legacy clash_config column: %w", err)
	}

	return nil
}
