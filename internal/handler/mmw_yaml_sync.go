package handler

import (
	"miaomiaowu/internal/logger"
	"miaomiaowu/internal/util"
	"strings"

	"gopkg.in/yaml.v3"
)

type mmwYAMLSyncOptions struct {
	fallbackMatchExistingGroup bool
	pruneStaleByPrefix         bool
	logPrefix                  string
	filename                   string
	logDetailedStats           bool
}

// syncMMWProxyProviderYAML executes the six-step MMW YAML AST transformation pipeline:
// 1. Locate top-level keys (proxy-groups, proxies, proxy-providers)
// 2. Rewrite proxy-groups use references (with optional fallback match on existing group name)
// 3. Update or create the url-test group named providerName
// 4. Ensure top-level proxies sequence exists
// 5. Replace provider proxy nodes in top-level proxies
// 6. Prune providerName from proxy-providers
func syncMMWProxyProviderYAML(rootNode *yaml.Node, providerName, prefix string, proxies []any, nodeNames []string, opts mmwYAMLSyncOptions) (bool, error) {
	if rootNode == nil || rootNode.Kind != yaml.DocumentNode || len(rootNode.Content) == 0 {
		return false, nil
	}

	docContent := rootNode.Content[0]
	if docContent.Kind != yaml.MappingNode {
		return false, nil
	}

	modified := false

	// 1. 查找顶层节点
	var proxyGroupsNode *yaml.Node
	var proxiesNode *yaml.Node
	var proxyProvidersNode *yaml.Node
	var proxyProvidersKeyIndex int = -1

	for i := 0; i < len(docContent.Content)-1; i += 2 {
		keyNode := docContent.Content[i]
		valueNode := docContent.Content[i+1]
		if keyNode.Kind == yaml.ScalarNode {
			switch keyNode.Value {
			case "proxy-groups":
				proxyGroupsNode = valueNode
			case "proxies":
				proxiesNode = valueNode
			case "proxy-providers":
				proxyProvidersNode = valueNode
				proxyProvidersKeyIndex = i
			}
		}
	}

	if proxyGroupsNode == nil || proxyGroupsNode.Kind != yaml.SequenceNode {
		return false, nil
	}

	// 2. 遍历 proxy-groups，处理 use 引用
	needCreateNewGroup := false

	for _, groupNode := range proxyGroupsNode.Content {
		if groupNode.Kind != yaml.MappingNode {
			continue
		}

		var useNode *yaml.Node
		var useKeyIndex int = -1
		var groupProxiesNode *yaml.Node
		var groupName string

		for i := 0; i < len(groupNode.Content)-1; i += 2 {
			keyNode := groupNode.Content[i]
			valueNode := groupNode.Content[i+1]
			if keyNode.Kind == yaml.ScalarNode {
				switch keyNode.Value {
				case "use":
					useNode = valueNode
					useKeyIndex = i
				case "proxies":
					groupProxiesNode = valueNode
				case "name":
					if valueNode.Kind == yaml.ScalarNode {
						groupName = valueNode.Value
					}
				}
			}
		}

		if useNode == nil || useNode.Kind != yaml.SequenceNode {
			continue
		}

		// 检查是否包含此代理集合
		foundProvider := false
		newUseContent := make([]*yaml.Node, 0)
		for _, useItem := range useNode.Content {
			if useItem.Kind == yaml.ScalarNode && useItem.Value == providerName {
				foundProvider = true
			} else {
				newUseContent = append(newUseContent, useItem)
			}
		}

		if !foundProvider {
			continue
		}

		modified = true
		needCreateNewGroup = true
		if opts.filename != "" {
			logger.Info(opts.logPrefix+" 在文件 的代理组 中找到代理集合 的引用", "value", opts.filename, "param", groupName, "arg", providerName)
		} else if opts.logPrefix != "" {
			logger.Info(opts.logPrefix+" 在代理组中找到代理集合的引用", "group_name", groupName, "provider_name", providerName)
		}

		// 确保 proxies 节点存在
		if groupProxiesNode == nil {
			groupProxiesNode = &yaml.Node{Kind: yaml.SequenceNode, Content: make([]*yaml.Node, 0)}
			groupNode.Content = append(groupNode.Content,
				&yaml.Node{Kind: yaml.ScalarNode, Value: "proxies"},
				groupProxiesNode,
			)
		}

		// 移除此代理集合的旧节点（以 prefix 开头的）和旧的代理组名称
		newProxiesContent := make([]*yaml.Node, 0)
		for _, p := range groupProxiesNode.Content {
			if p.Kind == yaml.ScalarNode {
				if strings.HasPrefix(p.Value, prefix) || p.Value == providerName {
					continue
				}
			}
			newProxiesContent = append(newProxiesContent, p)
		}

		// 只添加新代理组名称到原代理组（而不是所有节点名称）
		newProxiesContent = append(newProxiesContent, &yaml.Node{Kind: yaml.ScalarNode, Value: providerName})
		groupProxiesNode.Content = newProxiesContent

		// 更新 use 字段（移除此代理集合）
		if len(newUseContent) == 0 && useKeyIndex >= 0 {
			// 删除 use 字段
			groupNode.Content = append(groupNode.Content[:useKeyIndex], groupNode.Content[useKeyIndex+2:]...)
		} else {
			useNode.Content = newUseContent
		}

		if opts.logDetailedStats {
			logger.Info(opts.logPrefix+" 代理组 更新完成: 添加了代理组 的引用", "value", groupName, "param", providerName)
		}
	}

	// 妙妙屋模式：检查是否存在与代理集合同名的 proxy-group
	// 如果存在，直接更新它（不需要 use 字段）
	if opts.fallbackMatchExistingGroup && !needCreateNewGroup {
		for _, groupNode := range proxyGroupsNode.Content {
			if groupNode.Kind != yaml.MappingNode {
				continue
			}
			name := util.GetNodeFieldValue(groupNode, "name")
			if name == providerName {
				needCreateNewGroup = true
				modified = true
				if opts.logDetailedStats {
					logger.Info(opts.logPrefix+" 妙妙屋模式：找到同名代理组", "name", providerName)
				}
				break
			}
		}
	}

	// 用于存储当前代理组中的旧节点名称（处理节点减少时删除顶层 proxies 中的旧配置）
	var oldNodeNamesInGroup map[string]bool

	// 3. 创建或更新以代理集合名称命名的新代理组
	if needCreateNewGroup {
		existingGroupNode := (*yaml.Node)(nil)
		for _, groupNode := range proxyGroupsNode.Content {
			if groupNode.Kind == yaml.MappingNode {
				name := util.GetNodeFieldValue(groupNode, "name")
				if name == providerName {
					existingGroupNode = groupNode
					break
				}
			}
		}

		if existingGroupNode != nil {
			var existingProxiesNode *yaml.Node
			for i := 0; i < len(existingGroupNode.Content)-1; i += 2 {
				keyNode := existingGroupNode.Content[i]
				valueNode := existingGroupNode.Content[i+1]
				if keyNode.Kind == yaml.ScalarNode && keyNode.Value == "proxies" {
					existingProxiesNode = valueNode
					break
				}
			}

			oldCount := 0
			if opts.pruneStaleByPrefix {
				// 先收集旧节点名称，用于后续删除顶层 proxies 中的旧配置
				oldNodeNamesInGroup = make(map[string]bool)
				if existingProxiesNode != nil && existingProxiesNode.Kind == yaml.SequenceNode {
					for _, p := range existingProxiesNode.Content {
						if p.Kind == yaml.ScalarNode && strings.HasPrefix(p.Value, prefix) {
							oldNodeNamesInGroup[p.Value] = true
						}
					}
				}
				oldCount = len(oldNodeNamesInGroup)
			}

			if existingProxiesNode == nil {
				existingProxiesNode = &yaml.Node{Kind: yaml.SequenceNode, Content: make([]*yaml.Node, 0)}
				existingGroupNode.Content = append(existingGroupNode.Content,
					&yaml.Node{Kind: yaml.ScalarNode, Value: "proxies"},
					existingProxiesNode,
				)
			}

			newContent := make([]*yaml.Node, 0)
			if opts.pruneStaleByPrefix {
				// 移除旧节点（以 prefix 开头的），添加新节点
				for _, p := range existingProxiesNode.Content {
					if p.Kind == yaml.ScalarNode && strings.HasPrefix(p.Value, prefix) {
						continue
					}
					newContent = append(newContent, p)
				}
			} else {
				// 构建精确匹配集合
				nodeNamesSet := make(map[string]bool, len(nodeNames))
				for _, name := range nodeNames {
					nodeNamesSet[name] = true
				}
				for _, p := range existingProxiesNode.Content {
					if p.Kind == yaml.ScalarNode && nodeNamesSet[p.Value] {
						oldCount++
						continue
					}
					newContent = append(newContent, p)
				}
			}
			for _, nodeName := range nodeNames {
				newContent = append(newContent, &yaml.Node{Kind: yaml.ScalarNode, Value: nodeName})
			}
			existingProxiesNode.Content = newContent

			if opts.logDetailedStats {
				logger.Info(opts.logPrefix+" 更新已存在的代理组", "name", providerName, "old_count", oldCount, "new_count", len(nodeNames))
			}
		} else {
			// 创建新代理组（类型为 url-test）
			newGroupNode := &yaml.Node{Kind: yaml.MappingNode}
			newGroupNode.Content = append(newGroupNode.Content,
				&yaml.Node{Kind: yaml.ScalarNode, Value: "name"},
				&yaml.Node{Kind: yaml.ScalarNode, Value: providerName},
				&yaml.Node{Kind: yaml.ScalarNode, Value: "type"},
				&yaml.Node{Kind: yaml.ScalarNode, Value: "url-test"},
				&yaml.Node{Kind: yaml.ScalarNode, Value: "url"},
				&yaml.Node{Kind: yaml.ScalarNode, Value: "http://www.gstatic.com/generate_204"},
				&yaml.Node{Kind: yaml.ScalarNode, Value: "interval"},
				&yaml.Node{Kind: yaml.ScalarNode, Tag: "!!int", Value: "300"},
				&yaml.Node{Kind: yaml.ScalarNode, Value: "tolerance"},
				&yaml.Node{Kind: yaml.ScalarNode, Tag: "!!int", Value: "50"},
			)

			// 添加 proxies 字段，包含所有节点名称
			newGroupProxies := &yaml.Node{Kind: yaml.SequenceNode}
			for _, nodeName := range nodeNames {
				newGroupProxies.Content = append(newGroupProxies.Content,
					&yaml.Node{Kind: yaml.ScalarNode, Value: nodeName})
			}
			newGroupNode.Content = append(newGroupNode.Content,
				&yaml.Node{Kind: yaml.ScalarNode, Value: "proxies"},
				newGroupProxies,
			)

			proxyGroupsNode.Content = append(proxyGroupsNode.Content, newGroupNode)
			if opts.logDetailedStats {
				logger.Info(opts.logPrefix+" 创建新代理组", "name", providerName, "node_count", len(nodeNames))
			}
		}
	}

	if !modified {
		return false, nil
	}

	// 4. 确保 proxies 节点存在
	if proxiesNode == nil {
		proxiesNode = &yaml.Node{Kind: yaml.SequenceNode, Content: make([]*yaml.Node, 0)}
		docContent.Content = append([]*yaml.Node{
			{Kind: yaml.ScalarNode, Value: "proxies"},
			proxiesNode,
		}, docContent.Content...)
	}

	// 5. 移除旧的代理集合节点，添加新节点
	newNodeNameSet := make(map[string]bool, len(nodeNames))
	for _, name := range nodeNames {
		newNodeNameSet[name] = true
	}

	newProxiesContent := make([]*yaml.Node, 0)
	for _, p := range proxiesNode.Content {
		if p.Kind == yaml.MappingNode {
			name := util.GetNodeFieldValue(p, "name")
			if opts.pruneStaleByPrefix && oldNodeNamesInGroup != nil && oldNodeNamesInGroup[name] {
				continue
			}
			if newNodeNameSet[name] {
				continue
			}
		}
		newProxiesContent = append(newProxiesContent, p)
	}

	// 添加新节点（使用 util.ReorderProxyFieldsToNode 保持字段顺序）
	for _, proxy := range proxies {
		if proxyMap, ok := proxy.(map[string]any); ok {
			proxyNode := util.ReorderProxyFieldsToNode(proxyMap)
			newProxiesContent = append(newProxiesContent, proxyNode)
		}
	}
	proxiesNode.Content = newProxiesContent

	// 6. 清理 proxy-providers
	if proxyProvidersNode != nil && proxyProvidersNode.Kind == yaml.MappingNode && proxyProvidersKeyIndex >= 0 {
		newProvidersContent := make([]*yaml.Node, 0)
		for i := 0; i < len(proxyProvidersNode.Content)-1; i += 2 {
			keyNode := proxyProvidersNode.Content[i]
			valueNode := proxyProvidersNode.Content[i+1]
			if keyNode.Kind == yaml.ScalarNode && keyNode.Value == providerName {
				continue
			}
			newProvidersContent = append(newProvidersContent, keyNode, valueNode)
		}

		if len(newProvidersContent) == 0 {
			docContent.Content = append(docContent.Content[:proxyProvidersKeyIndex], docContent.Content[proxyProvidersKeyIndex+2:]...)
		} else {
			proxyProvidersNode.Content = newProvidersContent
		}
	}

	return true, nil
}
