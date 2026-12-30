package handler

import "miaomiaowu/internal/singbox"

// ParseProxyURL parses a single proxy share URI directly into a canonical sing-box v1.14
// outbound or endpoint JSON map validated against option.Outbound / option.Endpoint.
func ParseProxyURL(uri string) (map[string]any, error) {
	parsed, err := singbox.ParseURI(uri)
	if err != nil {
		return nil, err
	}
	return parsed.Config, nil
}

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
