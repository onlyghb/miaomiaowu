package singbox

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"strconv"
	"strings"
)

// nonProxyOutboundTypes lists sing-box outbound types that are routing/grouping primitives
// rather than proxy nodes to export to other client formats.
var nonProxyOutboundTypes = map[string]bool{
	"selector": true,
	"urltest":  true,
	"block":    true,
	"dns":      true,
}

// ConvertSingboxToClashProxy converts a canonical sing-box v1.14 outbound or endpoint map
// into a Clash Meta (Mihomo) proxy map suitable for Clash YAML and substore multi-client
// producers (Shadowrocket, V2Ray/URI, Surge, Loon, QX, Stash, Egern, Surfboard).
func ConvertSingboxToClashProxy(sb map[string]any) (map[string]any, error) {
	if len(sb) == 0 {
		return nil, errors.New("empty sing-box node config")
	}

	sbType := strings.ToLower(strings.TrimSpace(stringVal(sb["type"])))
	if sbType == "" {
		return nil, errors.New("sing-box node missing type")
	}
	if nonProxyOutboundTypes[sbType] {
		return nil, fmt.Errorf("sing-box outbound type %q is not a proxy node", sbType)
	}

	tag := strings.TrimSpace(stringVal(sb["tag"]))
	if tag == "" {
		tag = strings.TrimSpace(stringVal(sb["name"]))
	}
	if tag == "" {
		return nil, errors.New("sing-box node missing tag")
	}

	out := map[string]any{
		"name": tag,
	}

	switch sbType {
	case "shadowsocks":
		out["type"] = "ss"
		copyServerPort(sb, out)
		setIfNonEmpty(out, "cipher", stringVal(sb["method"]))
		setIfNonEmpty(out, "password", stringVal(sb["password"]))
		applyShadowsocksUOT(sb, out)
		applyShadowsocksPlugin(sb, out)
		applyCommonSingboxFields(sb, out, true)

	case "shadowsocksr":
		out["type"] = "ssr"
		copyServerPort(sb, out)
		setIfNonEmpty(out, "cipher", stringVal(sb["method"]))
		setIfNonEmpty(out, "password", stringVal(sb["password"]))
		setIfNonEmpty(out, "obfs", stringVal(sb["obfs"]))
		setIfNonEmpty(out, "obfs-param", stringVal(sb["obfs_param"]))
		setIfNonEmpty(out, "protocol", stringVal(sb["protocol"]))
		setIfNonEmpty(out, "protocol-param", stringVal(sb["protocol_param"]))
		applyCommonSingboxFields(sb, out, true)

	case "vmess":
		out["type"] = "vmess"
		copyServerPort(sb, out)
		setIfNonEmpty(out, "uuid", stringVal(sb["uuid"]))
		out["alterId"] = intVal(sb["alter_id"])
		cipher := strings.TrimSpace(stringVal(sb["security"]))
		if cipher == "" {
			cipher = "auto"
		}
		out["cipher"] = cipher
		if b, ok := sb["global_padding"].(bool); ok && b {
			out["global-padding"] = true
		}
		if b, ok := sb["authenticated_length"].(bool); ok && b {
			out["authenticated-length"] = true
		}
		setIfNonEmpty(out, "packet-encoding", stringVal(sb["packet_encoding"]))
		applySingboxTLS(sb, out, "servername", false)
		applySingboxTransport(sb, out)
		applyCommonSingboxFields(sb, out, true)

	case "vless":
		out["type"] = "vless"
		copyServerPort(sb, out)
		setIfNonEmpty(out, "uuid", stringVal(sb["uuid"]))
		setIfNonEmpty(out, "flow", stringVal(sb["flow"]))
		setIfNonEmpty(out, "packet-encoding", stringVal(sb["packet_encoding"]))
		applySingboxTLS(sb, out, "servername", false)
		applySingboxTransport(sb, out)
		applyCommonSingboxFields(sb, out, true)

	case "trojan":
		out["type"] = "trojan"
		copyServerPort(sb, out)
		setIfNonEmpty(out, "password", stringVal(sb["password"]))
		applySingboxTLS(sb, out, "sni", true)
		applySingboxTransport(sb, out)
		applyCommonSingboxFields(sb, out, true)

	case "hysteria2":
		out["type"] = "hysteria2"
		copyServerPort(sb, out)
		setIfNonEmpty(out, "password", stringVal(sb["password"]))
		if ports := formatSingboxServerPorts(sb["server_ports"]); ports != "" {
			out["ports"] = ports
		}
		if hop := normalizeDurationSecondsString(sb["hop_interval"]); hop != "" {
			out["hop-interval"] = hop
		}
		if up := intVal(sb["up_mbps"]); up > 0 {
			out["up"] = up
		}
		if down := intVal(sb["down_mbps"]); down > 0 {
			out["down"] = down
		}
		if obfs, ok := sb["obfs"].(map[string]any); ok {
			setIfNonEmpty(out, "obfs", stringVal(obfs["type"]))
			setIfNonEmpty(out, "obfs-password", stringVal(obfs["password"]))
		}
		applySingboxTLS(sb, out, "sni", true)
		applyCommonSingboxFields(sb, out, true)

	case "hysteria":
		out["type"] = "hysteria"
		copyServerPort(sb, out)
		setIfNonEmpty(out, "auth-str", stringVal(sb["auth_str"]))
		setIfNonEmpty(out, "auth", stringVal(sb["auth"]))
		if up := stringVal(sb["up"]); up != "" {
			out["up"] = up
		} else if upMbps := intVal(sb["up_mbps"]); upMbps > 0 {
			out["up"] = strconv.Itoa(upMbps)
		}
		if down := stringVal(sb["down"]); down != "" {
			out["down"] = down
		} else if downMbps := intVal(sb["down_mbps"]); downMbps > 0 {
			out["down"] = strconv.Itoa(downMbps)
		}
		setIfNonEmpty(out, "obfs", stringVal(sb["obfs"]))
		if ports := formatSingboxServerPorts(sb["server_ports"]); ports != "" {
			out["ports"] = ports
		}
		if b, ok := sb["disable_mtu_discovery"].(bool); ok && b {
			out["disable-mtu-discovery"] = true
		}
		applySingboxTLS(sb, out, "sni", true)
		applyCommonSingboxFields(sb, out, true)

	case "tuic":
		out["type"] = "tuic"
		copyServerPort(sb, out)
		setIfNonEmpty(out, "uuid", stringVal(sb["uuid"]))
		setIfNonEmpty(out, "password", stringVal(sb["password"]))
		setIfNonEmpty(out, "congestion-controller", stringVal(sb["congestion_control"]))
		setIfNonEmpty(out, "udp-relay-mode", stringVal(sb["udp_relay_mode"]))
		if b, ok := sb["zero_rtt_handshake"].(bool); ok && b {
			out["reduce-rtt"] = true
		}
		if hb := normalizeDurationMillis(sb["heartbeat"]); hb > 0 {
			out["heartbeat-interval"] = hb
		}
		out["version"] = 5
		applySingboxTLS(sb, out, "sni", true)
		applyCommonSingboxFields(sb, out, true)

	case "anytls":
		out["type"] = "anytls"
		copyServerPort(sb, out)
		setIfNonEmpty(out, "password", stringVal(sb["password"]))
		if v := normalizeDurationSecondsInt(sb["idle_session_check_interval"]); v > 0 {
			out["idle-session-check-interval"] = v
		}
		if v := normalizeDurationSecondsInt(sb["idle_session_timeout"]); v > 0 {
			out["idle-session-timeout"] = v
		}
		if v := intVal(sb["min_idle_session"]); v > 0 {
			out["min-idle-session"] = v
		}
		applySingboxTLS(sb, out, "sni", true)
		applyCommonSingboxFields(sb, out, true)

	case "snell":
		out["type"] = "snell"
		copyServerPort(sb, out)
		setIfNonEmpty(out, "psk", stringVal(sb["psk"]))
		version := intVal(sb["version"])
		if version > 0 {
			out["version"] = version
		}
		if mode := strings.TrimSpace(stringVal(sb["obfs_mode"])); mode != "" {
			obfsOpts := map[string]any{"mode": mode}
			if host := strings.TrimSpace(stringVal(sb["obfs_host"])); host != "" {
				obfsOpts["host"] = host
			}
			out["obfs-opts"] = obfsOpts
		}
		if b, ok := sb["reuse"].(bool); ok && b {
			out["reuse"] = true
		}
		applyCommonSingboxFields(sb, out, version == 0 || version >= 3)

	case "wireguard":
		out["type"] = "wireguard"
		applySingboxWireGuard(sb, out)
		applyCommonSingboxFields(sb, out, true)

	case "tailscale":
		out["type"] = "tailscale"
		setIfNonEmpty(out, "auth-key", stringVal(sb["auth_key"]))
		setIfNonEmpty(out, "control-url", stringVal(sb["control_url"]))
		setIfNonEmpty(out, "hostname", stringVal(sb["hostname"]))
		setIfNonEmpty(out, "state-directory", stringVal(sb["state_directory"]))
		if b, ok := sb["ephemeral"].(bool); ok && b {
			out["ephemeral"] = true
		}
		setIfNonEmpty(out, "exit-node", stringVal(sb["exit_node"]))
		if b, ok := sb["exit_node_allow_lan_access"].(bool); ok && b {
			out["exit-node-allow-lan-access"] = true
		}
		applyCommonSingboxFields(sb, out, true)

	case "socks":
		out["type"] = "socks5"
		copyServerPort(sb, out)
		setIfNonEmpty(out, "username", stringVal(sb["username"]))
		setIfNonEmpty(out, "password", stringVal(sb["password"]))
		applyCommonSingboxFields(sb, out, true)

	case "http":
		out["type"] = "http"
		copyServerPort(sb, out)
		setIfNonEmpty(out, "username", stringVal(sb["username"]))
		setIfNonEmpty(out, "password", stringVal(sb["password"]))
		setIfNonEmpty(out, "path", stringVal(sb["path"]))
		if headers, ok := sb["headers"].(map[string]any); ok && len(headers) > 0 {
			out["headers"] = headers
		}
		applySingboxTLS(sb, out, "sni", false)
		applyCommonSingboxFields(sb, out, false)

	case "ssh":
		out["type"] = "ssh"
		copyServerPort(sb, out)
		setIfNonEmpty(out, "username", stringVal(sb["user"]))
		setIfNonEmpty(out, "password", stringVal(sb["password"]))
		setIfNonEmpty(out, "private-key", stringVal(sb["private_key"]))
		setIfNonEmpty(out, "private-key-passphrase", stringVal(sb["private_key_passphrase"]))
		if hk := stringSliceVal(sb["host_key"]); len(hk) > 0 {
			out["host-key"] = hk
		}
		if hka := stringSliceVal(sb["host_key_algorithms"]); len(hka) > 0 {
			out["host-key-algorithms"] = hka
		}
		setIfNonEmpty(out, "client-version", stringVal(sb["client_version"]))
		applyCommonSingboxFields(sb, out, false)

	case "direct":
		out["type"] = "direct"
		applyCommonSingboxFields(sb, out, true)

	default:
		return nil, fmt.Errorf("unsupported sing-box node type %q for Clash conversion", sbType)
	}

	return out, nil
}

// ExtractNodesFromSingboxConfig extracts proxy nodes (outbounds + endpoints) and any
// urltest relay groups referenced by node detours from a sing-box JSON configuration.
// Returns ok=false if data is not a sing-box JSON config.
func ExtractNodesFromSingboxConfig(data []byte) (nodes []map[string]any, relayGroups []map[string]any, ok bool) {
	var doc map[string]any
	if err := json.Unmarshal(data, &doc); err != nil || doc == nil {
		return nil, nil, false
	}
	_, hasOutbounds := doc["outbounds"]
	_, hasEndpoints := doc["endpoints"]
	if !hasOutbounds && !hasEndpoints {
		return nil, nil, false
	}

	urltestByTag := make(map[string]map[string]any)
	referencedDetours := make(map[string]bool)

	if rawOutbounds, exists := doc["outbounds"].([]any); exists {
		for _, item := range rawOutbounds {
			ob, isMap := item.(map[string]any)
			if !isMap {
				continue
			}
			typ := strings.ToLower(strings.TrimSpace(stringVal(ob["type"])))
			tag := strings.TrimSpace(stringVal(ob["tag"]))
			if typ == "" || tag == "" {
				continue
			}
			if typ == "urltest" {
				urltestByTag[tag] = ob
				continue
			}
			if nonProxyOutboundTypes[typ] || typ == "direct" {
				continue
			}
			nodes = append(nodes, ob)
			if detour := strings.TrimSpace(stringVal(ob["detour"])); detour != "" {
				referencedDetours[detour] = true
			}
		}
	}

	if rawEndpoints, exists := doc["endpoints"].([]any); exists {
		for _, item := range rawEndpoints {
			ep, isMap := item.(map[string]any)
			if !isMap {
				continue
			}
			typ := strings.ToLower(strings.TrimSpace(stringVal(ep["type"])))
			tag := strings.TrimSpace(stringVal(ep["tag"]))
			if typ == "" || tag == "" {
				continue
			}
			nodes = append(nodes, ep)
			if detour := strings.TrimSpace(stringVal(ep["detour"])); detour != "" {
				referencedDetours[detour] = true
			}
		}
	}

	for tag := range referencedDetours {
		ut, exists := urltestByTag[tag]
		if !exists {
			continue
		}
		members := stringSliceVal(ut["outbounds"])
		if len(members) == 0 {
			continue
		}
		rg := map[string]any{
			"name":      tag,
			"type":      "url-test",
			"proxies":   members,
			"url":       "https://www.gstatic.com/generate_204",
			"interval":  300,
			"tolerance": 50,
		}
		if u := strings.TrimSpace(stringVal(ut["url"])); u != "" {
			rg["url"] = u
		}
		if secs := normalizeDurationSecondsInt(ut["interval"]); secs > 0 {
			rg["interval"] = secs
		}
		if tol := intVal(ut["tolerance"]); tol > 0 {
			rg["tolerance"] = tol
		}
		relayGroups = append(relayGroups, rg)
	}

	return nodes, relayGroups, true
}

func copyServerPort(sb, out map[string]any) {
	if srv := strings.TrimSpace(stringVal(sb["server"])); srv != "" {
		out["server"] = srv
	}
	if port := intVal(sb["server_port"]); port > 0 {
		out["port"] = port
	} else if port := intVal(sb["port"]); port > 0 {
		out["port"] = port
	}
}

func applyCommonSingboxFields(sb, out map[string]any, supportsUDP bool) {
	if detour := strings.TrimSpace(stringVal(sb["detour"])); detour != "" {
		out["dialer-proxy"] = detour
	}
	if b, ok := sb["tcp_fast_open"].(bool); ok && b {
		out["tfo"] = true
	}
	netVal := strings.ToLower(strings.TrimSpace(stringVal(sb["network"])))
	if netVal == "tcp" {
		out["udp"] = false
	} else if supportsUDP {
		out["udp"] = true
	}
	switch strings.ToLower(strings.TrimSpace(stringVal(sb["domain_strategy"]))) {
	case "prefer_ipv4":
		out["ip-version"] = "ipv4-prefer"
	case "prefer_ipv6":
		out["ip-version"] = "ipv6-prefer"
	case "ipv4_only":
		out["ip-version"] = "ipv4"
	case "ipv6_only":
		out["ip-version"] = "ipv6"
	}
	if mux, ok := sb["multiplex"].(map[string]any); ok {
		if enabled, _ := mux["enabled"].(bool); enabled {
			smux := map[string]any{"enabled": true}
			setIfNonEmpty(smux, "protocol", stringVal(mux["protocol"]))
			if v := intVal(mux["max_connections"]); v > 0 {
				smux["max-connections"] = v
			}
			if v := intVal(mux["min_streams"]); v > 0 {
				smux["min-streams"] = v
			}
			if v := intVal(mux["max_streams"]); v > 0 {
				smux["max-streams"] = v
			}
			if b, ok := mux["padding"].(bool); ok && b {
				smux["padding"] = true
			}
			out["smux"] = smux
		}
	}
}

func applySingboxTLS(sb, out map[string]any, sniKey string, alwaysTLS bool) {
	tlsMap, ok := sb["tls"].(map[string]any)
	if !ok || tlsMap == nil {
		return
	}
	enabled, _ := tlsMap["enabled"].(bool)
	if !enabled && !alwaysTLS {
		return
	}
	if !alwaysTLS {
		out["tls"] = true
	}
	if sni := strings.TrimSpace(stringVal(tlsMap["server_name"])); sni != "" {
		out[sniKey] = sni
	}
	if insecure, _ := tlsMap["insecure"].(bool); insecure {
		out["skip-cert-verify"] = true
	}
	if disableSNI, _ := tlsMap["disable_sni"].(bool); disableSNI {
		out["disable-sni"] = true
	}
	if alpn := stringSliceVal(tlsMap["alpn"]); len(alpn) > 0 {
		out["alpn"] = alpn
	}
	if utls, ok := tlsMap["utls"].(map[string]any); ok {
		if fp := strings.TrimSpace(stringVal(utls["fingerprint"])); fp != "" {
			out["client-fingerprint"] = fp
		}
	}
	if reality, ok := tlsMap["reality"].(map[string]any); ok {
		if rEnabled, _ := reality["enabled"].(bool); rEnabled {
			rOpts := map[string]any{}
			setIfNonEmpty(rOpts, "public-key", stringVal(reality["public_key"]))
			if sid, exists := reality["short_id"]; exists {
				if sidStr := strings.TrimSpace(stringVal(sid)); sidStr != "" {
					rOpts["short-id"] = sidStr
				}
			}
			for _, curve := range stringSliceVal(tlsMap["curve_preferences"]) {
				if strings.EqualFold(curve, "X25519MLKEM768") {
					rOpts["support-x25519mlkem768"] = true
					break
				}
			}
			if len(rOpts) > 0 {
				out["reality-opts"] = rOpts
			}
		}
	}
	if fp := strings.TrimSpace(stringVal(tlsMap["certificate_sha256"])); fp != "" {
		out["tls-fingerprint"] = fp
	}
}

func applySingboxTransport(sb, out map[string]any) {
	tr, ok := sb["transport"].(map[string]any)
	if !ok || tr == nil {
		return
	}
	tType := strings.ToLower(strings.TrimSpace(stringVal(tr["type"])))
	if tType == "" {
		return
	}

	switch tType {
	case "ws":
		out["network"] = "ws"
		wsOpts := map[string]any{}
		setIfNonEmpty(wsOpts, "path", stringVal(tr["path"]))
		if headers := normalizeTransportHeaders(tr["headers"]); len(headers) > 0 {
			wsOpts["headers"] = headers
		}
		if ed := intVal(tr["max_early_data"]); ed > 0 {
			wsOpts["max-early-data"] = ed
		}
		setIfNonEmpty(wsOpts, "early-data-header-name", stringVal(tr["early_data_header_name"]))
		if len(wsOpts) > 0 {
			out["ws-opts"] = wsOpts
		}

	case "httpupgrade":
		out["network"] = "ws"
		wsOpts := map[string]any{
			"v2ray-http-upgrade": true,
		}
		setIfNonEmpty(wsOpts, "path", stringVal(tr["path"]))
		headers := normalizeTransportHeaders(tr["headers"])
		if host := strings.TrimSpace(stringVal(tr["host"])); host != "" {
			if headers == nil {
				headers = map[string]any{}
			}
			if _, exists := headers["Host"]; !exists {
				headers["Host"] = host
			}
		}
		if len(headers) > 0 {
			wsOpts["headers"] = headers
		}
		out["ws-opts"] = wsOpts

	case "grpc":
		out["network"] = "grpc"
		grpcOpts := map[string]any{}
		setIfNonEmpty(grpcOpts, "grpc-service-name", stringVal(tr["service_name"]))
		if len(grpcOpts) > 0 {
			out["grpc-opts"] = grpcOpts
		}

	case "http":
		tlsEnabled := false
		if tlsMap, ok := sb["tls"].(map[string]any); ok {
			tlsEnabled, _ = tlsMap["enabled"].(bool)
		}
		method := strings.TrimSpace(stringVal(tr["method"]))
		hosts := stringSliceVal(tr["host"])
		path := strings.TrimSpace(stringVal(tr["path"]))
		headers := normalizeTransportHeaders(tr["headers"])

		if tlsEnabled && method == "" && len(headers) == 0 {
			out["network"] = "h2"
			h2Opts := map[string]any{}
			if path != "" {
				h2Opts["path"] = path
			}
			if len(hosts) > 0 {
				h2Opts["host"] = hosts
			}
			if len(h2Opts) > 0 {
				out["h2-opts"] = h2Opts
			}
		} else {
			out["network"] = "http"
			httpOpts := map[string]any{}
			if method != "" {
				httpOpts["method"] = method
			}
			if path != "" {
				httpOpts["path"] = []string{path}
			}
			if len(hosts) > 0 {
				if headers == nil {
					headers = map[string]any{}
				}
				if _, exists := headers["Host"]; !exists {
					headers["Host"] = hosts
				}
			}
			if len(headers) > 0 {
				httpOpts["headers"] = headers
			}
			if len(httpOpts) > 0 {
				out["http-opts"] = httpOpts
			}
		}

	case "quic":
		out["network"] = "quic"
	}
}

func applyShadowsocksUOT(sb, out map[string]any) {
	switch uot := sb["udp_over_tcp"].(type) {
	case bool:
		if uot {
			out["udp-over-tcp"] = true
		}
	case map[string]any:
		if enabled, _ := uot["enabled"].(bool); enabled {
			out["udp-over-tcp"] = true
			if ver := intVal(uot["version"]); ver > 0 {
				out["udp-over-tcp-version"] = ver
			}
		}
	}
}

func applyShadowsocksPlugin(sb, out map[string]any) {
	plugin := strings.TrimSpace(stringVal(sb["plugin"]))
	if plugin == "" {
		return
	}
	optsStr := strings.TrimSpace(stringVal(sb["plugin_opts"]))
	parsedOpts := parsePluginOptsString(optsStr)

	switch plugin {
	case "obfs-local", "obfs":
		out["plugin"] = "obfs"
		pluginOpts := map[string]any{}
		if v := parsedOpts["obfs"]; v != "" {
			pluginOpts["mode"] = v
		} else if v := parsedOpts["mode"]; v != "" {
			pluginOpts["mode"] = v
		}
		if v := parsedOpts["obfs-host"]; v != "" {
			pluginOpts["host"] = v
		} else if v := parsedOpts["host"]; v != "" {
			pluginOpts["host"] = v
		}
		if len(pluginOpts) > 0 {
			out["plugin-opts"] = pluginOpts
		}

	case "v2ray-plugin":
		out["plugin"] = "v2ray-plugin"
		pluginOpts := map[string]any{}
		if v := parsedOpts["mode"]; v != "" {
			pluginOpts["mode"] = v
		} else {
			pluginOpts["mode"] = "websocket"
		}
		if v := parsedOpts["host"]; v != "" {
			pluginOpts["host"] = v
		}
		if v := parsedOpts["path"]; v != "" {
			pluginOpts["path"] = v
		}
		if _, hasTLS := parsedOpts["tls"]; hasTLS {
			pluginOpts["tls"] = true
		}
		if len(pluginOpts) > 0 {
			out["plugin-opts"] = pluginOpts
		}
	}
}

func parsePluginOptsString(raw string) map[string]string {
	out := make(map[string]string)
	if raw == "" {
		return out
	}
	for part := range strings.SplitSeq(raw, ";") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		if k, v, found := strings.Cut(part, "="); found {
			out[strings.TrimSpace(k)] = strings.TrimSpace(v)
		} else {
			out[part] = "true"
		}
	}
	return out
}

func applySingboxWireGuard(sb, out map[string]any) {
	setIfNonEmpty(out, "private-key", stringVal(sb["private_key"]))
	if mtu := intVal(sb["mtu"]); mtu > 0 {
		out["mtu"] = mtu
	}

	// Extract IPv4/IPv6 client addresses (bare host IP without CIDR for Clash/URI compat).
	addrs := stringSliceVal(sb["address"])
	if len(addrs) == 0 {
		addrs = stringSliceVal(sb["local_address"])
	}
	for _, raw := range addrs {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			continue
		}
		var addr netip.Addr
		if pfx, err := netip.ParsePrefix(raw); err == nil {
			addr = pfx.Addr()
		} else if a, err := netip.ParseAddr(raw); err == nil {
			addr = a
		} else {
			continue
		}
		if addr.Is4() {
			if _, exists := out["ip"]; !exists {
				out["ip"] = addr.String()
			}
		} else if addr.Is6() {
			if _, exists := out["ipv6"]; !exists {
				out["ipv6"] = addr.String()
			}
		}
	}

	// 1.14 endpoint format: peers[0]
	if peers, ok := sb["peers"].([]any); ok && len(peers) > 0 {
		if p0, ok := peers[0].(map[string]any); ok {
			setIfNonEmpty(out, "server", stringVal(p0["address"]))
			if port := intVal(p0["port"]); port > 0 {
				out["port"] = port
			}
			setIfNonEmpty(out, "public-key", stringVal(p0["public_key"]))
			if psk := strings.TrimSpace(stringVal(p0["pre_shared_key"])); psk != "" {
				out["pre-shared-key"] = psk
				out["preshared-key"] = psk
			}
			if res, exists := p0["reserved"]; exists && res != nil {
				out["reserved"] = res
			}
			if aips := stringSliceVal(p0["allowed_ips"]); len(aips) > 0 {
				out["allowed-ips"] = aips
			}
			if ka := intVal(p0["persistent_keepalive_interval"]); ka > 0 {
				out["persistent-keepalive"] = ka
				out["keepalive"] = ka
			}
		}
	}

	// Legacy outbound fallback fields
	if _, exists := out["server"]; !exists {
		copyServerPort(sb, out)
	}
	if _, exists := out["public-key"]; !exists {
		setIfNonEmpty(out, "public-key", stringVal(sb["peer_public_key"]))
	}
	if _, exists := out["pre-shared-key"]; !exists {
		if psk := strings.TrimSpace(stringVal(sb["pre_shared_key"])); psk != "" {
			out["pre-shared-key"] = psk
			out["preshared-key"] = psk
		}
	}
	if _, exists := out["reserved"]; !exists {
		if res, ok := sb["reserved"]; ok && res != nil {
			out["reserved"] = res
		}
	}
}

func formatSingboxServerPorts(raw any) string {
	list := stringSliceVal(raw)
	if len(list) == 0 {
		return ""
	}
	parts := make([]string, 0, len(list))
	for _, item := range list {
		item = strings.TrimSpace(item)
		if item == "" {
			continue
		}
		if start, end, ok := strings.Cut(item, ":"); ok {
			start = strings.TrimSpace(start)
			end = strings.TrimSpace(end)
			if start == end {
				parts = append(parts, start)
			} else {
				parts = append(parts, start+"-"+end)
			}
		} else {
			parts = append(parts, item)
		}
	}
	return strings.Join(parts, ",")
}

func normalizeDurationSecondsString(v any) string {
	secs := normalizeDurationSecondsInt(v)
	if secs <= 0 {
		return ""
	}
	return strconv.Itoa(secs)
}

func normalizeDurationSecondsInt(v any) int {
	switch x := v.(type) {
	case int:
		return x
	case int64:
		return int(x)
	case float64:
		return int(x)
	case string:
		s := strings.TrimSpace(strings.ToLower(x))
		if s == "" {
			return 0
		}
		if before, ok := strings.CutSuffix(s, "ms"); ok {
			n, _ := strconv.Atoi(before)
			return n / 1000
		}
		if before, ok := strings.CutSuffix(s, "s"); ok {
			n, _ := strconv.Atoi(before)
			return n
		}
		if before, ok := strings.CutSuffix(s, "m"); ok {
			n, _ := strconv.Atoi(before)
			return n * 60
		}
		n, _ := strconv.Atoi(s)
		return n
	default:
		return 0
	}
}

func normalizeDurationMillis(v any) int {
	switch x := v.(type) {
	case int:
		return x
	case int64:
		return int(x)
	case float64:
		return int(x)
	case string:
		s := strings.TrimSpace(strings.ToLower(x))
		if s == "" {
			return 0
		}
		if before, ok := strings.CutSuffix(s, "ms"); ok {
			n, _ := strconv.Atoi(before)
			return n
		}
		if before, ok := strings.CutSuffix(s, "s"); ok {
			n, _ := strconv.Atoi(before)
			return n * 1000
		}
		if before, ok := strings.CutSuffix(s, "m"); ok {
			n, _ := strconv.Atoi(before)
			return n * 60 * 1000
		}
		n, _ := strconv.Atoi(s)
		return n
	default:
		return 0
	}
}

func normalizeTransportHeaders(raw any) map[string]any {
	m, ok := raw.(map[string]any)
	if !ok || len(m) == 0 {
		return nil
	}
	out := make(map[string]any, len(m))
	for k, v := range m {
		switch val := v.(type) {
		case string:
			if strings.TrimSpace(val) != "" {
				out[k] = val
			}
		case []any:
			if len(val) == 1 {
				if s, ok := val[0].(string); ok && strings.TrimSpace(s) != "" {
					out[k] = s
				}
			} else if len(val) > 1 {
				out[k] = val
			}
		case []string:
			if len(val) == 1 {
				if strings.TrimSpace(val[0]) != "" {
					out[k] = val[0]
				}
			} else if len(val) > 1 {
				out[k] = val
			}
		default:
			if val != nil {
				out[k] = val
			}
		}
	}
	return out
}

func stringSliceVal(raw any) []string {
	switch v := raw.(type) {
	case []string:
		out := make([]string, 0, len(v))
		for _, s := range v {
			if s = strings.TrimSpace(s); s != "" {
				out = append(out, s)
			}
		}
		return out
	case []any:
		out := make([]string, 0, len(v))
		for _, item := range v {
			if s, ok := item.(string); ok {
				if s = strings.TrimSpace(s); s != "" {
					out = append(out, s)
				}
			}
		}
		return out
	case string:
		if s := strings.TrimSpace(v); s != "" {
			return []string{s}
		}
	}
	return nil
}

func setIfNonEmpty(m map[string]any, key, value string) {
	if v := strings.TrimSpace(value); v != "" {
		m[key] = v
	}
}
