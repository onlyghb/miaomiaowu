package handler

import (
	"context"
	"os"
	"strings"
	"testing"
)

const builtinSingboxTestClash = `proxies:
  - { name: "HK-01", type: ss, server: 1.1.1.1, port: 443, cipher: aes-128-gcm, password: p }
  - { name: "JP-01", type: vmess, server: jp.example.com, port: 443, uuid: 0a1b2c3d-1111-2222-3333-444455556666, alterId: 0, cipher: auto, tls: true, network: ws, ws-opts: { path: /ws, headers: { Host: jp.example.com } } }
  - { name: "US-01", type: trojan, server: us.example.com, port: 443, password: p, sni: us.example.com }
  - { name: "落地-01", type: ss, server: 2.2.2.2, port: 8388, cipher: aes-128-gcm, password: p, dialer-proxy: "中转" }
  - { name: "SN-01", type: snell, server: 3.3.3.3, port: 443, psk: x, version: 4 }
proxy-groups:
  - { name: "🚀 手动选择", type: select, proxies: [HK-01, JP-01, US-01, 落地-01] }
  - { name: "中转", type: url-test, proxies: [HK-01, JP-01], url: "https://cp.cloudflare.com/generate_204", interval: 300 }
rules:
  - MATCH,🚀 手动选择
`

// sing-box 没绑模板时,以前只给一段 outbounds,官方客户端导入后跑不起来。
// 现在走内置模板:要有入站、路由、DNS,节点进分组,中转组跟着节点一起下发。
func TestConvertSubscription_SingboxUsesBuiltinTemplate(t *testing.T) {
	h := &SubscriptionHandler{}
	out, err := h.convertSubscription(context.Background(), []byte(builtinSingboxTestClash), "sing-box")
	if err != nil {
		t.Fatalf("转换失败: %v", err)
	}
	if path := os.Getenv("MMW_SINGBOX_DUMP"); path != "" {
		_ = os.WriteFile(path, out, 0o644)
	}

	doc := parseSBTestDoc(t, string(out))
	if !strings.Contains(string(out), `"$schema"`) {
		t.Fatalf("内置模板应包含 $schema:\n%s", out)
	}
	if strings.Contains(string(out), `"download_detour"`) {
		t.Fatalf("内置模板不应包含已弃用的 download_detour:\n%s", out)
	}
	if len(doc.HTTPClients) == 0 {
		t.Fatalf("内置模板应定义 http_clients:\n%s", out)
	}
	if !strings.Contains(string(out), `"default_http_client"`) {
		t.Fatalf("内置模板应设置 route.default_http_client:\n%s", out)
	}
	if !strings.Contains(string(out), `"inbounds"`) {
		t.Fatalf("完整配置应含入站:\n%s", out)
	}
	if doc.Route.Final != "🚀 节点选择" {
		t.Errorf("route.final 应指向节点选择,实际 %q", doc.Route.Final)
	}
	if len(doc.Route.RuleSet) != 2 || len(doc.DNS.Servers) != 2 {
		t.Errorf("规则集 / DNS 服务器数量不对: rule_set=%d dns=%d", len(doc.Route.RuleSet), len(doc.DNS.Servers))
	}

	if got := strings.Join(sbMembers(sbFind(doc, "🚀 节点选择")), ","); got != "♻️ 自动选择,HK-01,JP-01,US-01,落地-01,SN-01,🎯 直连" {
		t.Errorf("节点选择成员不对,实际 %s", got)
	}
	if got := strings.Join(sbMembers(sbFind(doc, "♻️ 自动选择")), ","); got != "HK-01,JP-01,US-01,落地-01,SN-01" {
		t.Errorf("自动选择成员不对,实际 %s", got)
	}

	relay := sbFind(doc, "中转")
	if relay == nil || relay["type"] != "urltest" {
		t.Fatalf("中转组应作为 urltest 下发,实际 %v", relay)
	}
	if got := strings.Join(sbMembers(relay), ","); got != "HK-01,JP-01" {
		t.Errorf("中转组成员不对,实际 %s", got)
	}
	if landing := sbFind(doc, "落地-01"); landing == nil || landing["detour"] != "中转" {
		t.Errorf("落地节点应保留且 detour 指向中转组,实际 %v", landing)
	}
	// 中转组只用于 detour,不该被当成普通分组(Clash 里的其他分组不进内置模板)
	if sbFind(doc, "🚀 手动选择") != nil {
		t.Errorf("Clash 的普通分组不该带进内置模板")
	}
	if sn := sbFind(doc, "SN-01"); sn == nil || sn["type"] != "snell" {
		t.Errorf("sing-box 1.14 原生支持 snell，应保留 SN-01 出站,实际 %v", sn)
	}
	if res := validateSingboxTemplateDetailed(builtinSingboxTemplate); !res.Valid {
		t.Errorf("builtinSingboxTemplate 应通过 1.14 模板校验: %+v", res.Diagnostics)
	}
}

func TestConvertSubscription_SingboxNoProxies(t *testing.T) {
	h := &SubscriptionHandler{}
	if _, err := h.convertSubscription(context.Background(), []byte("proxies: []\n"), "sing-box"); err == nil {
		t.Fatal("没有节点时应报错")
	}
}
