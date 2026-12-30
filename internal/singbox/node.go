package singbox

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/MMWOrg/mmwX-plugins/proxyparser"
	"github.com/MMWOrg/mmwX-plugins/proxyparser/substore"
	"github.com/sagernet/sing-box/option"
	sbjson "github.com/sagernet/sing/common/json"
)

const (
	ResourceKindOutbound = "outbound"
	ResourceKindEndpoint = "endpoint"
)

// ValidatedNode holds the canonicalized result of validating a sing-box node JSON payload.
type ValidatedNode struct {
	CanonicalJSON string
	ResourceKind  string
	Protocol      string
	Tag           string
	Server        string
	ServerPort    int
}

// IsEndpointType reports whether the sing-box node type belongs in the `endpoints` array.
func IsEndpointType(typ string) bool {
	switch strings.ToLower(strings.TrimSpace(typ)) {
	case "wireguard", "tailscale":
		return true
	default:
		return false
	}
}

// NormalizeResourceKind normalizes a resource kind string, inferring from protocol type when empty.
func NormalizeResourceKind(kind, protocol string) string {
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case ResourceKindEndpoint:
		return ResourceKindEndpoint
	case ResourceKindOutbound:
		if IsEndpointType(protocol) {
			return ResourceKindEndpoint
		}
		return ResourceKindOutbound
	default:
		if IsEndpointType(protocol) {
			return ResourceKindEndpoint
		}
		return ResourceKindOutbound
	}
}

// ValidateNodeJSON validates a JSON string against sing-box v1.14.x option.Outbound or option.Endpoint.
// It returns canonical JSON, resolved resource kind ("outbound" or "endpoint"), protocol type, and tag.
func ValidateNodeJSON(rawJSON, resourceKind string) (ValidatedNode, error) {
	trimmed := strings.TrimSpace(rawJSON)
	if trimmed == "" {
		return ValidatedNode{}, errors.New("sing-box 配置不能为空")
	}

	var probe map[string]any
	if err := json.Unmarshal([]byte(trimmed), &probe); err != nil {
		return ValidatedNode{}, fmt.Errorf("sing-box JSON 格式错误: %w", err)
	}
	if len(probe) == 0 {
		return ValidatedNode{}, errors.New("sing-box 配置不能为空对象")
	}

	typ, _ := probe["type"].(string)
	typ = strings.ToLower(strings.TrimSpace(typ))
	if typ == "" {
		return ValidatedNode{}, errors.New("sing-box 配置缺少必需字段: type")
	}

	tag, _ := probe["tag"].(string)
	tag = strings.TrimSpace(tag)
	if tag == "" {
		return ValidatedNode{}, errors.New("sing-box 配置缺少必需字段: tag")
	}

	kind := NormalizeResourceKind(resourceKind, typ)
	ctx := Context(context.Background())

	var canonicalBytes []byte
	if kind == ResourceKindEndpoint {
		ep, err := sbjson.UnmarshalExtendedContext[option.Endpoint](ctx, []byte(trimmed))
		if err != nil {
			return ValidatedNode{}, fmt.Errorf("sing-box endpoint 校验失败: %w", err)
		}
		if strings.TrimSpace(ep.Type) == "" {
			return ValidatedNode{}, errors.New("sing-box endpoint 缺少 type")
		}
		if strings.TrimSpace(ep.Tag) == "" {
			return ValidatedNode{}, errors.New("sing-box endpoint 缺少 tag")
		}
		canonicalBytes, err = sbjson.MarshalContext(ctx, &ep)
		if err != nil {
			return ValidatedNode{}, fmt.Errorf("序列化 sing-box endpoint 失败: %w", err)
		}
	} else {
		ob, err := sbjson.UnmarshalExtendedContext[option.Outbound](ctx, []byte(trimmed))
		if err != nil {
			return ValidatedNode{}, fmt.Errorf("sing-box outbound 校验失败: %w", err)
		}
		if strings.TrimSpace(ob.Type) == "" {
			return ValidatedNode{}, errors.New("sing-box outbound 缺少 type")
		}
		if strings.TrimSpace(ob.Tag) == "" {
			return ValidatedNode{}, errors.New("sing-box outbound 缺少 tag")
		}
		canonicalBytes, err = sbjson.MarshalContext(ctx, &ob)
		if err != nil {
			return ValidatedNode{}, fmt.Errorf("序列化 sing-box outbound 失败: %w", err)
		}
	}

	server, port := ExtractServerPort(probe)
	return ValidatedNode{
		CanonicalJSON: string(canonicalBytes),
		ResourceKind:  kind,
		Protocol:      typ,
		Tag:           tag,
		Server:        server,
		ServerPort:    port,
	}, nil
}

// LooksLikeSingboxConfig reports whether a decoded JSON map is already in sing-box format
// (has "tag" and "type", and does not carry Clash-only "name" without "tag").
func LooksLikeSingboxConfig(m map[string]any) bool {
	if m == nil {
		return false
	}
	typ, _ := m["type"].(string)
	tag, _ := m["tag"].(string)
	if strings.TrimSpace(typ) != "" && strings.TrimSpace(tag) != "" {
		return true
	}
	return false
}

// ConvertClashProxyToSingbox converts a legacy Clash-style proxy map into a canonical
// sing-box v1.14.x outbound or endpoint map and returns its resource kind.
func ConvertClashProxyToSingbox(clashMap map[string]any) (map[string]any, string, error) {
	if len(clashMap) == 0 {
		return nil, ResourceKindOutbound, errors.New("empty proxy config")
	}

	// Already in sing-box format? Validate and normalize directly.
	if LooksLikeSingboxConfig(clashMap) {
		raw, err := json.Marshal(clashMap)
		if err != nil {
			return nil, ResourceKindOutbound, err
		}
		validated, err := ValidateNodeJSON(string(raw), "")
		if err != nil {
			return nil, ResourceKindOutbound, err
		}
		var out map[string]any
		if err := json.Unmarshal([]byte(validated.CanonicalJSON), &out); err != nil {
			return nil, ResourceKindOutbound, err
		}
		return out, validated.ResourceKind, nil
	}

	// Copy map so we don't mutate caller's map.
	src := make(map[string]any, len(clashMap))
	for k, v := range clashMap {
		src[k] = v
	}

	// Handle direct/tailscale/wireguard special cases or delegate to substore SingboxProducer.
	clashType := strings.ToLower(strings.TrimSpace(stringVal(src["type"])))
	nodeName := strings.TrimSpace(stringVal(src["name"]))
	if nodeName == "" {
		nodeName = strings.TrimSpace(stringVal(src["tag"]))
	}
	if nodeName != "" {
		src["name"] = nodeName
	}

	if clashType == "direct" {
		m := map[string]any{
			"type": "direct",
			"tag":  nodeName,
		}
		return m, ResourceKindOutbound, nil
	}

	if clashType == "tailscale" {
		m := convertClashTailscaleToSingbox(src, nodeName)
		raw, err := json.Marshal(m)
		if err != nil {
			return nil, ResourceKindEndpoint, err
		}
		validated, err := ValidateNodeJSON(string(raw), ResourceKindEndpoint)
		if err != nil {
			return nil, ResourceKindEndpoint, err
		}
		var out map[string]any
		if err := json.Unmarshal([]byte(validated.CanonicalJSON), &out); err != nil {
			return nil, ResourceKindEndpoint, err
		}
		return out, ResourceKindEndpoint, nil
	}

	produced, err := substore.NewSingboxProducer().Produce([]substore.Proxy{substore.Proxy(src)}, "internal", &substore.ProduceOptions{})
	if err != nil {
		return nil, ResourceKindOutbound, fmt.Errorf("convert clash proxy to sing-box: %w", err)
	}
	items, ok := produced.([]map[string]any)
	if !ok || len(items) == 0 {
		return nil, ResourceKindOutbound, fmt.Errorf("clash proxy type %q produced no sing-box config", clashType)
	}

	// Pick the primary item matching nodeName (shadow-tls may emit a helper detour item).
	primary := items[0]
	if nodeName != "" {
		for _, it := range items {
			if stringVal(it["tag"]) == nodeName {
				primary = it
				break
			}
		}
	}

	// Normalize WireGuard to sing-box 1.14 endpoint schema if producer emitted legacy outbound fields.
	sbType := strings.ToLower(strings.TrimSpace(stringVal(primary["type"])))
	if sbType == "wireguard" {
		primary = normalizeWireGuardEndpoint(primary)
	}

	// Clean up deprecated/unknown fields that sing-box v1.14 strict unmarshaling rejects.
	sanitizeSingboxFields(primary)

	kind := NormalizeResourceKind("", sbType)
	raw, err := json.Marshal(primary)
	if err != nil {
		return nil, kind, err
	}
	validated, err := ValidateNodeJSON(string(raw), kind)
	if err != nil {
		return nil, kind, err
	}
	var out map[string]any
	if err := json.Unmarshal([]byte(validated.CanonicalJSON), &out); err != nil {
		return nil, kind, err
	}
	return out, validated.ResourceKind, nil
}

// ConvertClashJSONToSingbox converts a raw Clash JSON string into a canonical sing-box JSON string
// and its resource kind ("outbound" or "endpoint").
func ConvertClashJSONToSingbox(rawJSON, fallbackTag string) (string, string, string, error) {
	var m map[string]any
	if err := json.Unmarshal([]byte(rawJSON), &m); err != nil {
		return "", ResourceKindOutbound, "", err
	}
	if fallbackTag != "" {
		if strings.TrimSpace(stringVal(m["tag"])) == "" && strings.TrimSpace(stringVal(m["name"])) == "" {
			m["name"] = fallbackTag
		}
	}
	converted, kind, err := ConvertClashProxyToSingbox(m)
	if err != nil {
		return "", ResourceKindOutbound, "", err
	}
	if fallbackTag != "" && strings.TrimSpace(stringVal(converted["tag"])) == "" {
		converted["tag"] = fallbackTag
	}
	b, err := json.Marshal(converted)
	if err != nil {
		return "", kind, "", err
	}
	protocol := strings.ToLower(strings.TrimSpace(stringVal(converted["type"])))
	return string(b), kind, protocol, nil
}

// ParsedNode represents a node parsed from a share URI or subscription text.
type ParsedNode struct {
	Tag          string
	Protocol     string
	ResourceKind string
	Config       map[string]any
	ConfigJSON   string
}

// ParseURI parses a single share URI directly into a canonical sing-box outbound/endpoint map.
func ParseURI(uri string) (ParsedNode, error) {
	clashMap, err := proxyparser.Parse(uri)
	if err != nil {
		return ParsedNode{}, err
	}
	return parsedNodeFromClashMap(clashMap)
}

// ParseSubscription parses a base64 or plaintext list of share URIs into canonical sing-box nodes.
func ParseSubscription(content string) ([]ParsedNode, error) {
	clashMaps, err := proxyparser.ParseSubscription(content)
	if err != nil {
		return nil, err
	}
	out := make([]ParsedNode, 0, len(clashMaps))
	for _, cm := range clashMaps {
		pn, err := parsedNodeFromClashMap(cm)
		if err != nil {
			continue
		}
		out = append(out, pn)
	}
	if len(out) == 0 {
		return nil, errors.New("no valid sing-box nodes parsed from subscription")
	}
	return out, nil
}

func parsedNodeFromClashMap(clashMap map[string]any) (ParsedNode, error) {
	sbMap, kind, err := ConvertClashProxyToSingbox(clashMap)
	if err != nil {
		return ParsedNode{}, err
	}
	b, err := json.Marshal(sbMap)
	if err != nil {
		return ParsedNode{}, err
	}
	return ParsedNode{
		Tag:          strings.TrimSpace(stringVal(sbMap["tag"])),
		Protocol:     strings.ToLower(strings.TrimSpace(stringVal(sbMap["type"]))),
		ResourceKind: kind,
		Config:       sbMap,
		ConfigJSON:   string(b),
	}, nil
}

// ExtractServerPort extracts server host and port from a sing-box outbound or endpoint map.
func ExtractServerPort(m map[string]any) (string, int) {
	if m == nil {
		return "", 0
	}
	server := strings.TrimSpace(stringVal(m["server"]))
	port := intVal(m["server_port"])
	if server == "" {
		// WireGuard endpoint stores server/port inside peers[0].address / peers[0].port.
		if peers, ok := m["peers"].([]any); ok && len(peers) > 0 {
			if p0, ok := peers[0].(map[string]any); ok {
				server = strings.TrimSpace(stringVal(p0["address"]))
				port = intVal(p0["port"])
			}
		}
	}
	if port == 0 {
		// Legacy/fallback port field
		port = intVal(m["port"])
	}
	return server, port
}

// RewriteTag updates the "tag" field in a sing-box JSON string.
func RewriteTag(rawJSON, newTag string) string {
	if strings.TrimSpace(rawJSON) == "" || strings.TrimSpace(newTag) == "" {
		return rawJSON
	}
	var m map[string]any
	if err := json.Unmarshal([]byte(rawJSON), &m); err != nil {
		return rawJSON
	}
	m["tag"] = newTag
	// Keep compatibility clean: do not leave legacy Clash "name" field.
	delete(m, "name")
	b, err := json.Marshal(m)
	if err != nil {
		return rawJSON
	}
	return string(b)
}

// UpdateServer updates the server address in a sing-box outbound or WireGuard endpoint JSON string.
func UpdateServer(rawJSON, newServer string) (string, error) {
	var m map[string]any
	if err := json.Unmarshal([]byte(rawJSON), &m); err != nil {
		return rawJSON, err
	}
	if _, hasServer := m["server"]; hasServer {
		m["server"] = newServer
	} else if peers, ok := m["peers"].([]any); ok && len(peers) > 0 {
		if p0, ok := peers[0].(map[string]any); ok {
			p0["address"] = newServer
		}
	} else {
		m["server"] = newServer
	}
	b, err := json.Marshal(m)
	if err != nil {
		return rawJSON, err
	}
	return string(b), nil
}

func convertClashTailscaleToSingbox(src map[string]any, tag string) map[string]any {
	out := map[string]any{
		"type": "tailscale",
		"tag":  tag,
	}
	if v := stringVal(src["auth-key"]); v != "" {
		out["auth_key"] = v
	} else if v := stringVal(src["auth_key"]); v != "" {
		out["auth_key"] = v
	}
	if v := stringVal(src["control-url"]); v != "" {
		out["control_url"] = v
	} else if v := stringVal(src["control_url"]); v != "" {
		out["control_url"] = v
	}
	if v := stringVal(src["hostname"]); v != "" {
		out["hostname"] = v
	}
	if v := stringVal(src["state-directory"]); v != "" {
		out["state_directory"] = v
	} else if v := stringVal(src["state_directory"]); v != "" {
		out["state_directory"] = v
	}
	if v, ok := src["ephemeral"].(bool); ok {
		out["ephemeral"] = v
	}
	if v := stringVal(src["exit-node"]); v != "" {
		out["exit_node"] = v
	} else if v := stringVal(src["exit_node"]); v != "" {
		out["exit_node"] = v
	}
	if v, ok := src["exit-node-allow-lan-access"].(bool); ok {
		out["exit_node_allow_lan_access"] = v
	}
	return out
}

func normalizeWireGuardEndpoint(m map[string]any) map[string]any {
	// If already using endpoint `peers` + `address`, just clean legacy keys.
	if _, hasPeers := m["peers"]; hasPeers {
		delete(m, "local_address")
		delete(m, "server")
		delete(m, "server_port")
		delete(m, "peer_public_key")
		delete(m, "pre_shared_key")
		return m
	}

	out := map[string]any{
		"type": "wireguard",
		"tag":  m["tag"],
	}
	if pk, ok := m["private_key"]; ok {
		out["private_key"] = pk
	}
	if addr, ok := m["address"]; ok {
		out["address"] = addr
	} else if localAddr, ok := m["local_address"]; ok {
		out["address"] = localAddr
	}
	if mtu, ok := m["mtu"]; ok {
		out["mtu"] = mtu
	}
	if workers, ok := m["workers"]; ok {
		out["workers"] = workers
	}
	if detour, ok := m["detour"]; ok {
		out["detour"] = detour
	}

	peer := map[string]any{}
	if srv := stringVal(m["server"]); srv != "" {
		peer["address"] = srv
	}
	if port := intVal(m["server_port"]); port > 0 {
		peer["port"] = port
	}
	if pub := stringVal(m["peer_public_key"]); pub != "" {
		peer["public_key"] = pub
	}
	if psk := stringVal(m["pre_shared_key"]); psk != "" {
		peer["pre_shared_key"] = psk
	}
	if res, ok := m["reserved"]; ok {
		peer["reserved"] = res
	}
	peer["allowed_ips"] = []string{"0.0.0.0/0", "::/0"}
	if len(peer) > 1 {
		out["peers"] = []any{peer}
	}
	return out
}

func sanitizeSingboxFields(m map[string]any) {
	// sing-box 1.14 removed global_padding/authenticated_length? No, keep valid fields;
	// remove Clash-only or nil fields that might sneak in.
	delete(m, "name")
	if v, ok := m["detour"]; ok && strings.TrimSpace(stringVal(v)) == "" {
		delete(m, "detour")
	}
	// Clean empty tls/transport nil values
	for k, v := range m {
		if v == nil {
			delete(m, k)
		}
	}
}

func stringVal(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func intVal(v any) int {
	switch n := v.(type) {
	case int:
		return n
	case int64:
		return int(n)
	case float64:
		return int(n)
	case string:
		i, _ := strconv.Atoi(strings.TrimSpace(n))
		return i
	default:
		return 0
	}
}
