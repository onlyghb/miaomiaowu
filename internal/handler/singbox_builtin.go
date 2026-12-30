package handler

import "fmt"

// 内置 sing-box 模板:订阅既没绑 sing-box 模板、用户也没设默认 sing-box 模板时用它兜底。
//
// 面向 sing-box v1.14.12 标准配置格式:
//   - 声明 $schema，使用 1.14 原生 http_clients 与 route.default_http_client 替代已弃用的 download_detour；
//   - 分组包含「节点选择」与「自动选择」，规则包含嗅探、DNS 劫持、私有地址与国内域名/IP 直连，其余走代理；
//   - 规则集取 MetaCubeX/meta-rules-dat 的 sing 分支，走 jsDelivr 经直连 HTTP 客户端下载；
//   - DNS 使用 1.14 typed server 格式:国内域名走 223.5.5.5 直连解析，其余经「节点选择」走 1.1.1.1；
//   - 包含 endpoints 与可选 services（api）段，满足 1.14 完整架构。
const builtinSingboxTemplate = `{
  "$schema": "https://sing-box.sagernet.org/schema/1.14.json",
  "log": { "level": "warn", "timestamp": true },
  "http_clients": [
    { "tag": "default_http_client", "detour": "🎯 直连" }
  ],
  "dns": {
    "servers": [
      { "type": "https", "tag": "dns-remote", "server": "1.1.1.1", "detour": "🚀 节点选择" },
      { "type": "https", "tag": "dns-direct", "server": "223.5.5.5" }
    ],
    "rules": [
      { "rule_set": ["geosite-cn"], "server": "dns-direct" }
    ],
    "final": "dns-remote",
    "strategy": "prefer_ipv4"
  },
  "inbounds": [
    {
      "type": "tun",
      "tag": "tun-in",
      "address": ["172.19.0.1/30", "fdfe:dcba:9876::1/126"],
      "auto_route": true,
      "strict_route": true
    },
    { "type": "mixed", "tag": "mixed-in", "listen": "127.0.0.1", "listen_port": 2080 }
  ],
  "endpoints": [],
  "outbounds": [
    { "type": "selector", "tag": "🚀 节点选择", "outbounds": ["♻️ 自动选择", "{all}", "🎯 直连"], "default": "♻️ 自动选择" },
    {
      "type": "urltest",
      "tag": "♻️ 自动选择",
      "outbounds": ["{all}"],
      "url": "https://www.gstatic.com/generate_204",
      "interval": "5m",
      "tolerance": 50
    },
    { "type": "direct", "tag": "🎯 直连" }
  ],
  "route": {
    "rules": [
      { "action": "sniff" },
      { "protocol": "dns", "action": "hijack-dns" },
      { "ip_is_private": true, "outbound": "🎯 直连" },
      { "rule_set": ["geosite-cn", "geoip-cn"], "outbound": "🎯 直连" }
    ],
    "rule_set": [
      {
        "type": "remote",
        "tag": "geosite-cn",
        "format": "binary",
        "url": "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@sing/geo/geosite/cn.srs"
      },
      {
        "type": "remote",
        "tag": "geoip-cn",
        "format": "binary",
        "url": "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@sing/geo/geoip/cn.srs"
      }
    ],
    "final": "🚀 节点选择",
    "auto_detect_interface": true,
    "default_domain_resolver": "dns-direct",
    "default_http_client": "default_http_client"
  },
  "services": [
    {
      "type": "api",
      "tag": "api",
      "listen": "127.0.0.1",
      "listen_port": 9090
    }
  ],
  "experimental": { "cache_file": { "enabled": true } }
}`

// buildSingboxConfigFromNodes 把一组规范的 sing-box 节点（outbounds / endpoints）直接注入内置 sing-box 模板，产出完整配置。
func buildSingboxConfigFromNodes(nodes []singboxNodeInput, relayGroups []map[string]any) ([]byte, error) {
	if len(nodes) == 0 {
		return nil, fmt.Errorf("no valid nodes found")
	}
	out, err := injectSingboxNodesIntoTemplate(builtinSingboxTemplate, nodes, relayGroups)
	if err != nil {
		return nil, err
	}
	return []byte(out), nil
}

// buildSingboxConfigFromClash 把一份 Clash 配置(已解析成 map)里的节点放进内置 sing-box 模板,产出完整配置。
//
// 节点的 dialer-proxy 指向的代理组(中转组)要一起带上,变成 urltest 出站;否则节点的 detour 悬空,
// 注入时会被当成「前置出站不在本次订阅里」整个跳过。
func buildSingboxConfigFromClash(config map[string]any) ([]byte, error) {
	rawProxies, _ := config["proxies"].([]any)
	proxies := make([]map[string]any, 0, len(rawProxies))
	referenced := make(map[string]bool)
	for _, p := range rawProxies {
		proxy, ok := p.(map[string]any)
		if !ok {
			continue
		}
		proxies = append(proxies, proxy)
		if dp, _ := proxy["dialer-proxy"].(string); dp != "" {
			referenced[dp] = true
		}
	}
	if len(proxies) == 0 {
		return nil, fmt.Errorf("no valid proxies found in YAML")
	}

	var relayGroups []map[string]any
	if len(referenced) > 0 {
		groups, _ := config["proxy-groups"].([]any)
		for _, g := range groups {
			group, ok := g.(map[string]any)
			if !ok {
				continue
			}
			if name, _ := group["name"].(string); referenced[name] {
				relayGroups = append(relayGroups, group)
			}
		}
	}

	out, err := injectProxiesIntoSingboxTemplate(builtinSingboxTemplate, proxies, relayGroups)
	if err != nil {
		return nil, err
	}
	return []byte(out), nil
}
