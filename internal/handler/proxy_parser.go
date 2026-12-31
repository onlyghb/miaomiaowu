package handler

import "miaomiaowu/internal/singbox"

// ParseV2raySubscription parses a base64 or plaintext list of share URIs directly into
// canonical sing-box v1.14 outbound/endpoint JSON maps.
func ParseV2raySubscription(content string) ([]map[string]any, error) {
	parsed, err := singbox.ParseSubscription(content)
	if err != nil {
		return nil, err
	}
	out := make([]map[string]any, 0, len(parsed))
	for _, item := range parsed {
		out = append(out, item.Config)
	}
	return out, nil
}
