package handler

import (
	"encoding/json"
	"strings"

	"miaomiaowu/internal/logger"
	"miaomiaowu/internal/singbox"
	"miaomiaowu/internal/storage"
)

const (
	defaultSingboxRelayURL       = "https://www.gstatic.com/generate_204"
	defaultSingboxRelayInterval  = 300
	defaultSingboxRelayTolerance = 50
)

type singboxNodeBuildOptions struct {
	selectable bool
	logErrors  bool
}

// buildSingboxNodeInput parses, wires detour/tag metadata, normalizes resource kind,
// and validates a storage.Node into a singboxNodeInput.
func buildSingboxNodeInput(node storage.Node, nodeIDToName map[int64]string, opts singboxNodeBuildOptions) (singboxNodeInput, bool) {
	raw := strings.TrimSpace(node.SingboxConfig)
	if raw == "" {
		return singboxNodeInput{}, false
	}
	var cfg map[string]any
	if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
		if opts.logErrors {
			logger.Info("[模板生成] 解析节点 sing-box 配置失败，跳过", "node", node.NodeName, "error", err)
		}
		return singboxNodeInput{}, false
	}
	typ, _ := cfg["type"].(string)
	if strings.TrimSpace(typ) == "" {
		if opts.logErrors {
			logger.Warn("[模板生成] 节点配置缺少 type,本次不下发", "node_id", node.ID, "node", node.NodeName)
		}
		return singboxNodeInput{}, false
	}
	cfg["tag"] = node.NodeName
	delete(cfg, "name")
	if node.ChainProxyNodeID != nil {
		if targetName, ok := nodeIDToName[*node.ChainProxyNodeID]; ok {
			cfg["detour"] = targetName
		}
	}
	if len(node.RelayGroupNodeIDs) > 0 && node.RelayGroupName != "" {
		cfg["detour"] = node.RelayGroupName
	}

	kind := singbox.NormalizeResourceKind(node.ResourceKind, typ)
	marshaled, err := json.Marshal(cfg)
	if err != nil {
		return singboxNodeInput{}, false
	}
	if _, err := singbox.ValidateNodeJSON(string(marshaled), kind); err != nil {
		if opts.logErrors {
			logger.Warn("[模板生成] 节点 sing-box 配置校验失败,本次不下发", "node_id", node.ID, "node", node.NodeName, "error", err)
		}
		return singboxNodeInput{}, false
	}
	return singboxNodeInput{
		Tag:          node.NodeName,
		ResourceKind: kind,
		Data:         cfg,
		Selectable:   opts.selectable,
	}, true
}

type collectSingboxRelayGroupsOptions struct {
	include  func(storage.Node) bool
	onMember func(storage.Node)
}

// collectSingboxRelayGroups assembles deduplicated urltest relay group maps from storage nodes.
func collectSingboxRelayGroups(nodes []storage.Node, nodeByID map[int64]storage.Node, opts collectSingboxRelayGroupsOptions) []map[string]any {
	relayGroupMap := make(map[string]map[string]any)
	for _, node := range nodes {
		if !node.Enabled || len(node.RelayGroupNodeIDs) == 0 || node.RelayGroupName == "" {
			continue
		}
		if opts.include != nil && !opts.include(node) {
			continue
		}
		if _, exists := relayGroupMap[node.RelayGroupName]; exists {
			continue
		}
		var groupProxies []string
		for _, rid := range node.RelayGroupNodeIDs {
			member, ok := nodeByID[rid]
			if !ok || !member.Enabled {
				continue
			}
			groupProxies = append(groupProxies, member.NodeName)
			if opts.onMember != nil {
				opts.onMember(member)
			}
		}
		if len(groupProxies) > 0 {
			relayGroupMap[node.RelayGroupName] = map[string]any{
				"name":      node.RelayGroupName,
				"type":      "urltest",
				"proxies":   groupProxies,
				"url":       defaultSingboxRelayURL,
				"interval":  defaultSingboxRelayInterval,
				"tolerance": defaultSingboxRelayTolerance,
			}
		}
	}
	var relayGroups []map[string]any
	for _, rg := range relayGroupMap {
		relayGroups = append(relayGroups, rg)
	}
	return relayGroups
}
