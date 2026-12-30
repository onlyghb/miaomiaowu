package handler

import (
	"net/http"
	"strings"
)

// 订阅 auto 模式:`?t=auto` 时按 User-Agent 推断客户端,下发对应格式。
// 这张表同时是「拦截未知订阅 UA」的白名单(subscription_ua_guard.go)。
type clientUARule struct {
	// keywords 任一命中即算匹配(全部转小写后比对)
	keywords []string
	client   string
}

var clientUARules = []clientUARule{
	{[]string{"sing-box", "sfi/", "sfa/", "sfm/", "sft/"}, "sing-box"},
	{[]string{"v2ray", "v2box", "happ/", "nekobox", "hiddify"}, "v2ray"},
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

// resolveClientType translates ?t=auto to the format implied by User-Agent.
// Unknown clients default to sing-box JSON output.
func resolveClientType(r *http.Request) string {
	clientType := strings.TrimSpace(r.URL.Query().Get("t"))
	if clientType == "" || strings.EqualFold(clientType, "auto") {
		if detected := detectClientTypeFromUA(r.Header.Get("User-Agent")); detected != "" {
			return detected
		}
		return "sing-box"
	}
	lower := strings.ToLower(clientType)
	if lower == "singbox" {
		return "sing-box"
	}
	return lower
}
