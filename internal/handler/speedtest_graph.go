package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"miaomiaowu/internal/singbox"
	"miaomiaowu/internal/speedtest"
	"miaomiaowu/internal/storage"
)

const maxSpeedtestHopDepth = 16

type resolvedSpeedtestGraph struct {
	TargetConfig string
	TargetTag    string
	ResourceKind string
	Upstreams    []speedtest.UpstreamNode
	RelayGroups  []speedtest.RelayGroup
}

// resolveSpeedtestNodeGraph recursively resolves all upstream chain_proxy_node_id hops,
// relay_group_node_ids members (taking precedence over ChainProxyNodeID, matching
// buildSingboxNodeInput in singbox_nodes.go), and raw detour references in SingboxConfig.
// It fails fast on missing, disabled, empty-relay, cyclic, or excessively deep chains
// rather than falling back to dialing the landing server directly.
func resolveSpeedtestNodeGraph(ctx context.Context, repo *storage.TrafficRepository, target storage.Node) (resolvedSpeedtestGraph, error) {
	if strings.TrimSpace(target.SingboxConfig) == "" || strings.TrimSpace(target.SingboxConfig) == "{}" {
		return resolvedSpeedtestGraph{}, errors.New("节点无有效 sing-box 配置")
	}

	loader := &speedtestGraphLoader{
		ctx:           ctx,
		repo:          repo,
		nodesByID:     make(map[int64]storage.Node),
		userNodesByNm: make(map[string]map[string]storage.Node),
		upstreamAdded: make(map[string]bool),
		relayAdded:    make(map[string]bool),
	}
	if target.ID > 0 {
		loader.nodesByID[target.ID] = target
	}

	visitingID := make(map[int64]bool)
	visitingTag := make(map[string]bool)
	targetCfg, targetTag, targetKind, err := loader.resolveNode(target, true, visitingID, visitingTag, 0)
	if err != nil {
		return resolvedSpeedtestGraph{}, err
	}

	return resolvedSpeedtestGraph{
		TargetConfig: targetCfg,
		TargetTag:    targetTag,
		ResourceKind: targetKind,
		Upstreams:    loader.upstreams,
		RelayGroups:  loader.relayGroups,
	}, nil
}

type speedtestGraphLoader struct {
	ctx           context.Context
	repo          *storage.TrafficRepository
	nodesByID     map[int64]storage.Node
	userNodesByNm map[string]map[string]storage.Node
	upstreamAdded map[string]bool
	relayAdded    map[string]bool
	upstreams     []speedtest.UpstreamNode
	relayGroups   []speedtest.RelayGroup
}

func (l *speedtestGraphLoader) getByID(id int64) (storage.Node, error) {
	if n, ok := l.nodesByID[id]; ok {
		return n, nil
	}
	if l.repo == nil {
		return storage.Node{}, storage.ErrNodeNotFound
	}
	n, err := l.repo.GetNodeByID(l.ctx, id)
	if err != nil {
		return storage.Node{}, err
	}
	l.nodesByID[id] = n
	return n, nil
}

func (l *speedtestGraphLoader) getByName(username, name string) (storage.Node, bool, error) {
	username = strings.TrimSpace(username)
	name = strings.TrimSpace(name)
	if username == "" || name == "" || l.repo == nil {
		return storage.Node{}, false, nil
	}
	byName, loaded := l.userNodesByNm[username]
	if !loaded {
		nodes, err := l.repo.ListNodes(l.ctx, username)
		if err != nil {
			return storage.Node{}, false, err
		}
		byName = make(map[string]storage.Node, len(nodes))
		for _, n := range nodes {
			byName[n.NodeName] = n
			l.nodesByID[n.ID] = n
		}
		l.userNodesByNm[username] = byName
	}
	n, ok := byName[name]
	return n, ok, nil
}

func (l *speedtestGraphLoader) resolveNode(
	node storage.Node,
	isTarget bool,
	visitingID map[int64]bool,
	visitingTag map[string]bool,
	depth int,
) (string, string, string, error) {
	if depth > maxSpeedtestHopDepth {
		return "", "", "", fmt.Errorf("代理链跳数超过上限 (%d)", maxSpeedtestHopDepth)
	}
	if node.ID > 0 && visitingID[node.ID] {
		return "", "", "", fmt.Errorf("检测到代理链循环引用: 节点 %q (#%d)", node.NodeName, node.ID)
	}

	raw := strings.TrimSpace(node.SingboxConfig)
	if raw == "" || raw == "{}" {
		return "", "", "", fmt.Errorf("节点 %q 缺少有效 sing-box 配置", node.NodeName)
	}

	var cfg map[string]any
	if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
		return "", "", "", fmt.Errorf("解析节点 %q 的 sing-box 配置失败: %w", node.NodeName, err)
	}
	typ, _ := cfg["type"].(string)
	typ = strings.ToLower(strings.TrimSpace(typ))
	if typ == "" {
		return "", "", "", fmt.Errorf("节点 %q 的 sing-box 配置缺少 type", node.NodeName)
	}

	tag := strings.TrimSpace(node.NodeName)
	if tag == "" {
		if cfgTag, ok := cfg["tag"].(string); ok {
			tag = strings.TrimSpace(cfgTag)
		}
	}
	if tag == "" {
		tag = "proxy"
	}
	if visitingTag[tag] {
		return "", "", "", fmt.Errorf("检测到代理链循环引用: %q", tag)
	}

	if node.ID > 0 {
		visitingID[node.ID] = true
		defer delete(visitingID, node.ID)
	}
	visitingTag[tag] = true
	defer delete(visitingTag, tag)

	cfg["tag"] = tag
	delete(cfg, "name")

	// Relay group takes precedence over ChainProxyNodeID, matching internal/handler/singbox_nodes.go.
	switch {
	case len(node.RelayGroupNodeIDs) > 0 && strings.TrimSpace(node.RelayGroupName) != "":
		relayName := strings.TrimSpace(node.RelayGroupName)
		if visitingTag[relayName] {
			return "", "", "", fmt.Errorf("检测到中转组循环引用: %q", relayName)
		}
		visitingTag[relayName] = true
		defer delete(visitingTag, relayName)

		var memberTags []string
		seenMember := make(map[string]bool)
		for _, rid := range node.RelayGroupNodeIDs {
			member, err := l.getByID(rid)
			if err != nil || !member.Enabled {
				continue
			}
			_, memberTag, _, err := l.resolveNode(member, false, visitingID, visitingTag, depth+1)
			if err != nil {
				return "", "", "", fmt.Errorf("中转组 %q 成员 %q 不可用: %w", relayName, member.NodeName, err)
			}
			if !seenMember[memberTag] {
				seenMember[memberTag] = true
				memberTags = append(memberTags, memberTag)
			}
		}
		if len(memberTags) == 0 {
			return "", "", "", fmt.Errorf("中转组 %q 没有可用的启用成员节点，拒绝直连落地", relayName)
		}
		if !l.relayAdded[relayName] {
			l.relayAdded[relayName] = true
			l.relayGroups = append(l.relayGroups, speedtest.RelayGroup{
				Tag:       relayName,
				Outbounds: memberTags,
				URL:       defaultSingboxRelayURL,
				Interval:  time.Duration(defaultSingboxRelayInterval) * time.Second,
				Tolerance: defaultSingboxRelayTolerance,
			})
		}
		cfg["detour"] = relayName

	case node.ChainProxyNodeID != nil && *node.ChainProxyNodeID > 0:
		upID := *node.ChainProxyNodeID
		upstream, err := l.getByID(upID)
		if err != nil {
			return "", "", "", fmt.Errorf("前置链式代理节点 #%d 不存在，拒绝直连落地", upID)
		}
		if !upstream.Enabled {
			return "", "", "", fmt.Errorf("前置链式代理节点 %q (#%d) 已禁用，拒绝直连落地", upstream.NodeName, upstream.ID)
		}
		_, upTag, _, err := l.resolveNode(upstream, false, visitingID, visitingTag, depth+1)
		if err != nil {
			return "", "", "", err
		}
		cfg["detour"] = upTag

	default:
		if rawDetour, _ := cfg["detour"].(string); strings.TrimSpace(rawDetour) != "" {
			detourTag := strings.TrimSpace(rawDetour)
			if detourTag != "direct" {
				upstream, ok, err := l.getByName(node.Username, detourTag)
				if err != nil {
					return "", "", "", fmt.Errorf("加载前置出站 %q 失败: %w", detourTag, err)
				}
				if !ok {
					return "", "", "", fmt.Errorf("前置出站 %q 不存在，拒绝直连落地", detourTag)
				}
				if !upstream.Enabled {
					return "", "", "", fmt.Errorf("前置出站 %q 已禁用，拒绝直连落地", detourTag)
				}
				_, upTag, _, err := l.resolveNode(upstream, false, visitingID, visitingTag, depth+1)
				if err != nil {
					return "", "", "", err
				}
				cfg["detour"] = upTag
			}
		}
	}

	marshaled, err := json.Marshal(cfg)
	if err != nil {
		return "", "", "", err
	}
	kind := singbox.NormalizeResourceKind(node.ResourceKind, typ)

	if !isTarget && !l.upstreamAdded[tag] {
		l.upstreamAdded[tag] = true
		l.upstreams = append(l.upstreams, speedtest.UpstreamNode{
			Tag:           tag,
			SingboxConfig: string(marshaled),
			ResourceKind:  kind,
		})
	}

	return string(marshaled), tag, kind, nil
}
