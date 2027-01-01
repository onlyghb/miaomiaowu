package handler

import (
	"net/http"
	"strings"
)

// 订阅 auto 模式:`?t=auto` 或未指定 `?t=` 时按 User-Agent 推断客户端,下发对应格式。
// 识别不出来时默认按 sing-box 下发（以 sing-box 为主）。
// 这张表同时是「拦截未知订阅 UA」的白名单(subscription_ua_guard.go)。
type clientUARule struct {
	// keywords 任一命中即算匹配(全部转小写后比对)
	keywords []string
	client   string
}

// clientUARules 的顺序即优先级,靠前的先匹配:
//   - sing-box 系优先识别（同时是未知 UA 的默认格式）
//   - Stash 的 UA 形如 `Stash/2.5.0 Clash/1.9.0`,含 "clash" 子串 → 必须排在 Clash 之前
//   - Surge Mac 的 UA 含 "surge" → 必须排在 Surge 之前
//   - Clash 系放最后兜底:mihomo / Clash.Meta / clash-verge / FlClash / ClashforWindows 都归到这里
var clientUARules = []clientUARule{
	{[]string{"sing-box", "sfi/", "sfa/", "sfm/", "sft/", "karing"}, "sing-box"},
	{[]string{"stash"}, "stash"},
	{[]string{"shadowrocket"}, "shadowrocket"},
	{[]string{"surge mac", "surgemac"}, "surgemac"},
	{[]string{"surge"}, "surge"},
	{[]string{"loon"}, "loon"},
	{[]string{"quantumult%20x", "quantumult x", "quantumultx"}, "qx"},
	{[]string{"egern"}, "egern"},
	{[]string{"surfboard"}, "surfboard"},
	{[]string{"v2ray", "v2box", "happ/", "nekobox", "hiddify"}, "v2ray"},
	{[]string{"mihomo", "clash", "flclash"}, "clash"},
}

func detectClientTypeFromUA(ua string) string {
	ua = strings.ToLower(strings.TrimSpace(ua))
	for _, rule := range clientUARules {
		for _, keyword := range rule.keywords {
			if strings.Contains(ua, keyword) {
				return rule.client
			}
		}
	}
	return ""
}

func normalizeClientType(raw string) string {
	clientType := strings.TrimSpace(raw)
	if clientType == "" || strings.EqualFold(clientType, "auto") {
		return "sing-box"
	}
	switch strings.ToLower(clientType) {
	case "singbox", "sing-box":
		return "sing-box"
	case "clash", "mihomo", "meowx":
		return "clash"
	case "clashmeta", "clash-meta":
		return "clashmeta"
	case "shadowrocket", "sr":
		return "shadowrocket"
	case "v2ray", "v2rayn":
		return "v2ray"
	default:
		return strings.ToLower(clientType)
	}
}

// resolveClientType translates ?t=auto (or omitted ?t=) to the format implied by User-Agent.
// Unknown clients default to sing-box JSON output.
func resolveClientType(r *http.Request) string {
	clientType := strings.TrimSpace(r.URL.Query().Get("t"))
	if clientType == "" || strings.EqualFold(clientType, "auto") {
		if detected := detectClientTypeFromUA(r.Header.Get("User-Agent")); detected != "" {
			return detected
		}
		return "sing-box"
	}
	return normalizeClientType(clientType)
}
