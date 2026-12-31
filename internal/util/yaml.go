package util

import (
	"slices"

	"gopkg.in/yaml.v3"
)

// ProxyPriorityFields defines the fields that should appear first in proxy configuration
var ProxyPriorityFields = []string{"name", "type", "server", "port"}

// ReorderProxyFieldsToNode reorders proxy configuration to put key fields first
// Returns a yaml.Node to preserve field order
func ReorderProxyFieldsToNode(proxy map[string]any) *yaml.Node {
	node := &yaml.Node{
		Kind: yaml.MappingNode,
	}

	// First add priority keys in order
	for _, key := range ProxyPriorityFields {
		if val, exists := proxy[key]; exists {
			keyNode := &yaml.Node{Kind: yaml.ScalarNode, Value: key}
			valNode := &yaml.Node{}
			_ = valNode.Encode(val)
			node.Content = append(node.Content, keyNode, valNode)
		}
	}

	// Then add remaining keys (in original order from map iteration)
	for key, val := range proxy {
		if !isPriorityField(key) {
			keyNode := &yaml.Node{Kind: yaml.ScalarNode, Value: key}
			valNode := &yaml.Node{}
			_ = valNode.Encode(val)
			node.Content = append(node.Content, keyNode, valNode)
		}
	}

	return node
}

// isPriorityField checks if a field name is in the priority list
func isPriorityField(key string) bool {
	return slices.Contains(ProxyPriorityFields, key)
}
