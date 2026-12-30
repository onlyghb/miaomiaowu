package handler

import (
	"fmt"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"miaomiaowu/internal/logger"
	"miaomiaowu/internal/storage"

	"github.com/MMWOrg/mmwX-plugins/proxyparser/substore"
	"gopkg.in/yaml.v3"
)

func isClashClientType(clientType string) bool {
	switch strings.ToLower(strings.TrimSpace(clientType)) {
	case "clash", "clashmeta":
		return true
	default:
		return false
	}
}

func isLoonClientType(clientType string) bool {
	switch strings.ToLower(strings.TrimSpace(clientType)) {
	case "loon", "clash-to-loon", "clash-to-loon-kelee":
		return true
	default:
		return false
	}
}

func contentTypeForClient(clientType string) string {
	switch strings.ToLower(strings.TrimSpace(clientType)) {
	case "", "sing-box":
		return "application/json; charset=utf-8"
	case "clash", "clashmeta", "stash", "egern":
		return "text/yaml; charset=utf-8"
	default:
		return "text/plain; charset=utf-8"
	}
}

// normalizeLoonHysteria2Passwords works around Loon treating percent escapes in
// a Hysteria2 password as literal password bytes.
func normalizeLoonHysteria2Passwords(proxies []substore.Proxy) {
	for _, proxy := range proxies {
		proxyType := strings.ToLower(strings.TrimSpace(substore.GetString(proxy, "type")))
		if proxyType != "hysteria2" && proxyType != "hy2" {
			continue
		}
		password, ok := proxy["password"].(string)
		if !ok || !strings.Contains(password, "%") {
			continue
		}
		if decoded, err := url.PathUnescape(password); err == nil {
			proxy["password"] = decoded
		}
	}
}

// clashYAMLHasGroups reports whether a Clash YAML document already defines non-empty proxy-groups.
func clashYAMLHasGroups(data []byte) bool {
	var doc struct {
		ProxyGroups []any `yaml:"proxy-groups"`
	}
	if err := yaml.Unmarshal(data, &doc); err != nil {
		return false
	}
	return len(doc.ProxyGroups) > 0
}

// buildSubInfoClashProxies builds subscription info dummy nodes (expire time and remaining traffic)
// in Clash proxy map format.
func buildSubInfoClashProxies(config storage.SystemConfig, expireAt *time.Time, remainingTraffic int64) []map[string]any {
	expireName := config.SubInfoExpirePrefix + " "
	if expireAt != nil {
		expireName += expireAt.Format("2006-01-02")
	} else {
		expireName += "永久"
	}
	trafficName := config.SubInfoTrafficPrefix + " " + formatTrafficSize(remainingTraffic)

	makeDummy := func(name string) map[string]any {
		return map[string]any{
			"name":     name,
			"type":     "ss",
			"server":   "sub.info.node",
			"port":     443,
			"cipher":   "aes-128-gcm",
			"password": "SubInfoNode",
		}
	}
	return []map[string]any{makeDummy(expireName), makeDummy(trafficName)}
}

// buildBuiltinClashConfig constructs a complete, runnable Clash Meta (Mihomo) configuration map
// and deterministic YAML bytes from Clash proxy maps and optional relay groups.
//
// It normalizes proxies via ClashMetaProducer("internal") so Mihomo-incompatible protocols
// (such as Snell v6+) are cleanly filtered, prunes dangling dialer-proxy/relay references,
// and wraps surviving nodes with sensible default proxy-groups and basic China-direct rules.
func buildBuiltinClashConfig(proxies []map[string]any, relayGroups []map[string]any, compatMode bool) (map[string]any, []byte, error) {
	subProxies := make([]substore.Proxy, 0, len(proxies))
	for _, p := range proxies {
		if len(p) == 0 {
			continue
		}
		subProxies = append(subProxies, substore.Proxy(p))
	}

	opts := &substore.ProduceOptions{
		ClientCompatibilityMode: compatMode,
	}
	produced, err := substore.NewClashMetaProducer().Produce(subProxies, "internal", opts)
	if err != nil {
		return nil, nil, fmt.Errorf("normalize proxies for Clash Meta: %w", err)
	}

	normalized, _ := produced.([]substore.Proxy)

	type proxyItem struct {
		name    string
		data    map[string]any
		dropped bool
	}
	alive := make(map[string]bool)
	items := make([]*proxyItem, 0, len(normalized))
	for _, p := range normalized {
		m := map[string]any(p)
		name, _ := m["name"].(string)
		name = strings.TrimSpace(name)
		if name == "" || alive[name] {
			continue
		}
		if missing := clashProxyMissingFields(m); len(missing) > 0 {
			logger.Warn("[Clash配置] 节点字段残缺,本次不下发", "node", name, "missing", missing)
			continue
		}
		alive[name] = true
		items = append(items, &proxyItem{name: name, data: m})
	}

	type relayGroup struct {
		name      string
		members   []string
		url       string
		interval  int
		tolerance int
		dead      bool
	}
	var relays []*relayGroup
	for _, g := range relayGroups {
		name, _ := g["name"].(string)
		name = strings.TrimSpace(name)
		if name == "" || alive[name] {
			continue
		}
		rg := &relayGroup{
			name:      name,
			members:   relayGroupMembers(g),
			url:       "https://www.gstatic.com/generate_204",
			interval:  300,
			tolerance: 50,
		}
		if u, _ := g["url"].(string); strings.TrimSpace(u) != "" {
			rg.url = u
		}
		if iv := intValFromAny(g["interval"]); iv > 0 {
			rg.interval = iv
		}
		if tol := intValFromAny(g["tolerance"]); tol > 0 {
			rg.tolerance = tol
		}
		alive[name] = true
		relays = append(relays, rg)
	}

	// Fixed-point pruning of dangling dialer-proxy & relay group references
	for changed := true; changed; {
		changed = false
		for _, rg := range relays {
			if rg.dead {
				continue
			}
			kept := rg.members[:0:0]
			for _, m := range rg.members {
				if alive[m] && m != rg.name {
					kept = append(kept, m)
				}
			}
			rg.members = kept
			if len(kept) == 0 {
				rg.dead = true
				delete(alive, rg.name)
				changed = true
			}
		}
		for _, it := range items {
			if it.dropped {
				continue
			}
			if dp, _ := it.data["dialer-proxy"].(string); dp != "" && !alive[dp] {
				logger.Warn("[Clash配置] 节点的前置代理不在本次订阅里,本次不下发", "node", it.name, "dialer_proxy", dp)
				it.dropped = true
				delete(alive, it.name)
				changed = true
			}
		}
	}

	finalProxies := make([]map[string]any, 0, len(items))
	allNames := make([]string, 0, len(items))
	realNames := make([]string, 0, len(items))
	for _, it := range items {
		if it.dropped {
			continue
		}
		finalProxies = append(finalProxies, it.data)
		allNames = append(allNames, it.name)
		if srv, _ := it.data["server"].(string); srv != "sub.info.node" {
			realNames = append(realNames, it.name)
		}
	}

	if len(finalProxies) == 0 {
		placeholder := noAvailableNodeClashProxy()
		finalProxies = append(finalProxies, placeholder)
		allNames = append(allNames, noAvailableNodeName)
		realNames = append(realNames, noAvailableNodeName)
	}

	urlTestMembers := realNames
	if len(urlTestMembers) == 0 {
		urlTestMembers = allNames
	}

	selectMembers := make([]any, 0, len(allNames)+2)
	selectMembers = append(selectMembers, "♻️ 自动选择")
	for _, name := range allNames {
		selectMembers = append(selectMembers, name)
	}
	selectMembers = append(selectMembers, "DIRECT")

	autoMembers := make([]any, 0, len(urlTestMembers))
	for _, name := range urlTestMembers {
		autoMembers = append(autoMembers, name)
	}

	proxyGroups := []any{
		map[string]any{
			"name":    "🚀 节点选择",
			"type":    "select",
			"proxies": selectMembers,
		},
		map[string]any{
			"name":      "♻️ 自动选择",
			"type":      "url-test",
			"proxies":   autoMembers,
			"url":       "https://www.gstatic.com/generate_204",
			"interval":  300,
			"tolerance": 50,
		},
	}

	for _, rg := range relays {
		if rg.dead || len(rg.members) == 0 {
			continue
		}
		members := make([]any, 0, len(rg.members))
		for _, m := range rg.members {
			members = append(members, m)
		}
		proxyGroups = append(proxyGroups, map[string]any{
			"name":      rg.name,
			"type":      "url-test",
			"proxies":   members,
			"url":       rg.url,
			"interval":  rg.interval,
			"tolerance": rg.tolerance,
		})
	}

	proxiesAny := make([]any, 0, len(finalProxies))
	for _, p := range finalProxies {
		proxiesAny = append(proxiesAny, p)
	}

	rules := []any{
		"GEOIP,LAN,DIRECT",
		"GEOIP,CN,DIRECT",
		"MATCH,🚀 节点选择",
	}

	dnsConfig := map[string]any{
		"enable":             true,
		"ipv6":               true,
		"enhanced-mode":      "fake-ip",
		"fake-ip-range":      "198.18.0.1/16",
		"default-nameserver": []any{"223.5.5.5", "119.29.29.29"},
		"nameserver":         []any{"https://doh.pub/dns-query", "https://dns.alidns.com/dns-query"},
		"fallback":           []any{"https://1.1.1.1/dns-query", "https://dns.google/dns-query"},
		"fallback-filter": map[string]any{
			"geoip":      true,
			"geoip-code": "CN",
		},
	}

	fullConfig := map[string]any{
		"mixed-port":        7890,
		"allow-lan":         true,
		"mode":              "rule",
		"log-level":         "info",
		"ipv6":              true,
		"unified-delay":     true,
		"tcp-concurrent":    true,
		"find-process-mode": "strict",
		"dns":               dnsConfig,
		"proxies":           proxiesAny,
		"proxy-groups":      proxyGroups,
		"rules":             rules,
	}

	yamlBytes, err := marshalOrderedClashYAML(fullConfig, finalProxies, proxyGroups, rules, dnsConfig)
	if err != nil {
		return nil, nil, err
	}
	return fullConfig, yamlBytes, nil
}

func marshalOrderedClashYAML(fullConfig map[string]any, proxies []map[string]any, proxyGroups []any, rules []any, dnsConfig map[string]any) ([]byte, error) {
	root := &yaml.Node{Kind: yaml.MappingNode}
	addKV := func(key string, val any) error {
		var valNode yaml.Node
		if err := valNode.Encode(val); err != nil {
			return err
		}
		root.Content = append(root.Content, &yaml.Node{Kind: yaml.ScalarNode, Value: key}, &valNode)
		return nil
	}

	for _, key := range []string{"mixed-port", "allow-lan", "mode", "log-level", "ipv6", "unified-delay", "tcp-concurrent", "find-process-mode"} {
		if err := addKV(key, fullConfig[key]); err != nil {
			return nil, err
		}
	}
	if err := addKV("dns", dnsConfig); err != nil {
		return nil, err
	}

	// Proxies with deterministic key ordering (name, type, server, port first, rest alphabetical)
	proxiesSeq := &yaml.Node{Kind: yaml.SequenceNode}
	for _, p := range proxies {
		proxiesSeq.Content = append(proxiesSeq.Content, orderedClashProxyNode(p))
	}
	root.Content = append(root.Content, &yaml.Node{Kind: yaml.ScalarNode, Value: "proxies"}, proxiesSeq)

	if err := addKV("proxy-groups", proxyGroups); err != nil {
		return nil, err
	}
	if err := addKV("rules", rules); err != nil {
		return nil, err
	}

	out, err := MarshalYAMLWithIndent(root)
	if err != nil {
		return nil, err
	}
	return []byte(RemoveUnicodeEscapeQuotes(string(out))), nil
}

func orderedClashProxyNode(proxy map[string]any) *yaml.Node {
	node := &yaml.Node{Kind: yaml.MappingNode}
	priority := []string{"name", "type", "server", "port"}
	added := make(map[string]bool, len(priority))

	appendKey := func(k string) {
		val, exists := proxy[k]
		if !exists || val == nil {
			return
		}
		var valNode yaml.Node
		if err := valNode.Encode(val); err != nil {
			return
		}
		node.Content = append(node.Content, &yaml.Node{Kind: yaml.ScalarNode, Value: k}, &valNode)
		added[k] = true
	}

	for _, k := range priority {
		appendKey(k)
	}
	rest := make([]string, 0, len(proxy))
	for k := range proxy {
		if !added[k] {
			rest = append(rest, k)
		}
	}
	slices.Sort(rest)
	for _, k := range rest {
		appendKey(k)
	}
	return node
}

// filterSnellV6FromClashYAML 从静态 Clash YAML 中移除 snell v6+ 节点及其在 proxy-groups 里的引用，
// 防止 mihomo 整份配置拒载。
func filterSnellV6FromClashYAML(data []byte) []byte {
	var root yaml.Node
	if err := yaml.Unmarshal(data, &root); err != nil || len(root.Content) == 0 {
		return data
	}
	doc := root.Content[0]
	if doc.Kind != yaml.MappingNode {
		return data
	}

	removed := make(map[string]bool)
	for i := 0; i+1 < len(doc.Content); i += 2 {
		if doc.Content[i].Value != "proxies" {
			continue
		}
		seq := doc.Content[i+1]
		if seq.Kind != yaml.SequenceNode {
			return data
		}
		kept := seq.Content[:0:0]
		for _, item := range seq.Content {
			if isSnellV6ProxyNode(item) {
				if name := yamlMapScalar(item, "name"); name != "" {
					removed[name] = true
				}
				continue
			}
			kept = append(kept, item)
		}
		seq.Content = kept
		break
	}
	if len(removed) == 0 {
		return data
	}

	for i := 0; i+1 < len(doc.Content); i += 2 {
		if doc.Content[i].Value != "proxy-groups" {
			continue
		}
		groups := doc.Content[i+1]
		if groups.Kind != yaml.SequenceNode {
			break
		}
		for _, g := range groups.Content {
			if g.Kind != yaml.MappingNode {
				continue
			}
			for j := 0; j+1 < len(g.Content); j += 2 {
				if g.Content[j].Value != "proxies" {
					continue
				}
				lst := g.Content[j+1]
				if lst.Kind != yaml.SequenceNode {
					break
				}
				keptRefs := lst.Content[:0:0]
				for _, ref := range lst.Content {
					if ref.Kind == yaml.ScalarNode && removed[ref.Value] {
						continue
					}
					keptRefs = append(keptRefs, ref)
				}
				if len(keptRefs) == 0 {
					keptRefs = append(keptRefs, &yaml.Node{Kind: yaml.ScalarNode, Value: "DIRECT"})
				}
				lst.Content = keptRefs
				break
			}
		}
		break
	}

	out, err := MarshalYAMLWithIndent(doc)
	if err != nil {
		return data
	}
	return []byte(RemoveUnicodeEscapeQuotes(string(out)))
}

func isSnellV6ProxyNode(item *yaml.Node) bool {
	if item.Kind != yaml.MappingNode {
		return false
	}
	if yamlMapScalar(item, "type") != "snell" {
		return false
	}
	v, err := strconv.Atoi(yamlMapScalar(item, "version"))
	return err == nil && v >= 6
}

func yamlMapScalar(m *yaml.Node, key string) string {
	for i := 0; i+1 < len(m.Content); i += 2 {
		if m.Content[i].Value == key && m.Content[i+1].Kind == yaml.ScalarNode {
			return m.Content[i+1].Value
		}
	}
	return ""
}

func intValFromAny(v any) int {
	switch x := v.(type) {
	case int:
		return x
	case int64:
		return int(x)
	case float64:
		return int(x)
	case string:
		n, _ := strconv.Atoi(strings.TrimSpace(x))
		return n
	default:
		return 0
	}
}

func parseSubstoreClashConfig(config map[string]any) *substore.ClashConfig {
	clashConfig := &substore.ClashConfig{}
	if port := intValFromAny(config["port"]); port > 0 {
		clashConfig.Port = port
	}
	if socksPort := intValFromAny(config["socks-port"]); socksPort > 0 {
		clashConfig.SocksPort = socksPort
	}
	if allowLan, ok := config["allow-lan"].(bool); ok {
		clashConfig.AllowLan = allowLan
	}
	if mode, ok := config["mode"].(string); ok {
		clashConfig.Mode = mode
	}
	if logLevel, ok := config["log-level"].(string); ok {
		clashConfig.LogLevel = logLevel
	}
	if externalController, ok := config["external-controller"].(string); ok {
		clashConfig.ExternalController = externalController
	}
	if dnsRaw, ok := config["dns"].(map[string]any); ok {
		if enable, ok := dnsRaw["enable"].(bool); ok {
			clashConfig.DNS.Enable = enable
		}
		if ipv6, ok := dnsRaw["ipv6"].(bool); ok {
			clashConfig.DNS.IPv6 = ipv6
		}
		if enhancedMode, ok := dnsRaw["enhanced-mode"].(string); ok {
			clashConfig.DNS.EnhancedMode = enhancedMode
		}
		if nameservers, ok := dnsRaw["nameserver"].([]any); ok {
			for _, ns := range nameservers {
				if nsStr, ok := ns.(string); ok {
					clashConfig.DNS.Nameserver = append(clashConfig.DNS.Nameserver, nsStr)
				}
			}
		}
		if defaultNS, ok := dnsRaw["default-nameserver"].([]any); ok {
			for _, ns := range defaultNS {
				if nsStr, ok := ns.(string); ok {
					clashConfig.DNS.DefaultNameserver = append(clashConfig.DNS.DefaultNameserver, nsStr)
				}
			}
		}
	}
	if groupsRaw, ok := config["proxy-groups"].([]any); ok {
		for _, g := range groupsRaw {
			gMap, ok := g.(map[string]any)
			if !ok {
				continue
			}
			group := substore.ClashProxyGroup{
				Name:      stringValue(gMap["name"]),
				Type:      stringValue(gMap["type"]),
				URL:       stringValue(gMap["url"]),
				Interval:  intValFromAny(gMap["interval"]),
				Tolerance: intValFromAny(gMap["tolerance"]),
				Strategy:  stringValue(gMap["strategy"]),
				Proxies:   relayGroupMembers(gMap),
			}
			clashConfig.ProxyGroups = append(clashConfig.ProxyGroups, group)
		}
	}
	if rulesRaw, ok := config["rules"].([]any); ok {
		for _, r := range rulesRaw {
			if rStr, ok := r.(string); ok {
				clashConfig.Rules = append(clashConfig.Rules, rStr)
			}
		}
	}
	if providersRaw, ok := config["rule-providers"].(map[string]any); ok {
		clashConfig.RuleProviders = make(map[string]substore.ClashRuleProvider)
		for name, p := range providersRaw {
			if pMap, ok := p.(map[string]any); ok {
				clashConfig.RuleProviders[name] = substore.ClashRuleProvider{
					Type:     stringValue(pMap["type"]),
					Behavior: stringValue(pMap["behavior"]),
					URL:      stringValue(pMap["url"]),
					Path:     stringValue(pMap["path"]),
					Interval: intValFromAny(pMap["interval"]),
					Format:   stringValue(pMap["format"]),
				}
			}
		}
	}
	return clashConfig
}
