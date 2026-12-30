package handler

import "fmt"

// 内置 sing-box 模板:订阅既没绑 sing-box 模板、用户也没设默认 sing-box 模板时用它兜底。
//
// 以前这种情况只下发 {"outbounds": [...]} 片段 —— 没有入站、没有路由,官方客户端(SFA / SFI / SFM)
// 导入远程配置后根本跑不起来,「自动识别」给 sing-box 客户端的链接等于不能用。
// 套上这份模板后,任何一份 Clash 订阅都能直接给 sing-box 用;想要自己的分组和规则,
// 照旧去模板管理里上传 sing-box 模板(绑定到订阅或设为个人默认),那条路优先于这里。
//
// 刻意保持最小,并且只用 sing-box 1.12 起就有、1.14 仍然支持的写法(新版 DNS 服务器格式、
// 路由动作、route.default_domain_resolver),不用 1.14 才有的 http_clients:
//   - 分组只有「节点选择」与「自动选择」,规则只有「私有地址 / 国内域名 / 国内 IP 直连,其余走代理」;
//   - 规则集取 MetaCubeX/meta-rules-dat 的 sing 分支,走 jsDelivr(国内可直连),经直连下载 ——
//     首次启动时节点还没测过速,经代理下载失败会让整份配置起不来;
//   - DNS:国内域名走 223.5.5.5 直连解析,其余经「节点选择」走 1.1.1.1;节点自己的域名用直连 DNS 解析,免得绕圈。
const builtinSingboxTemplate = `{
  "log": { "level": "warn", "timestamp": true },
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
  "outbounds": [
    { "type": "selector", "tag": "🚀 节点选择", "outbounds": ["♻️ 自动选择", "{all}", "🎯 直连"] },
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
        "url": "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@sing/geo/geosite/cn.srs",
        "download_detour": "🎯 直连"
      },
      {
        "type": "remote",
        "tag": "geoip-cn",
        "format": "binary",
        "url": "https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@sing/geo/geoip/cn.srs",
        "download_detour": "🎯 直连"
      }
    ],
    "final": "🚀 节点选择",
    "auto_detect_interface": true,
    "default_domain_resolver": "dns-direct"
  },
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
