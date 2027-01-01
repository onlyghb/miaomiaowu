package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/singbox"
	"miaomiaowu/internal/storage"
	"miaomiaowu/internal/validator"
	ruletemplates "miaomiaowu/rule_templates"
)

// sbTestDoc 测试里只关心这几段。
type sbTestDoc struct {
	Outbounds   []map[string]any `json:"outbounds"`
	Endpoints   []map[string]any `json:"endpoints"`
	HTTPClients []map[string]any `json:"http_clients"`
	Route       struct {
		Final   string           `json:"final"`
		Rules   []map[string]any `json:"rules"`
		RuleSet []map[string]any `json:"rule_set"`
	} `json:"route"`
	DNS struct {
		Servers []map[string]any `json:"servers"`
		Rules   []map[string]any `json:"rules"`
	} `json:"dns"`
}

func parseSBTestDoc(t *testing.T, out string) sbTestDoc {
	t.Helper()
	var doc sbTestDoc
	if err := json.Unmarshal([]byte(out), &doc); err != nil {
		t.Fatalf("输出不是合法 JSON: %v\n%s", err, out)
	}
	return doc
}

func sbFind(doc sbTestDoc, tag string) map[string]any {
	for _, ob := range doc.Outbounds {
		if ob["tag"] == tag {
			return ob
		}
	}
	return nil
}

func sbMembers(ob map[string]any) []string {
	var out []string
	list, _ := ob["outbounds"].([]any)
	for _, m := range list {
		if s, ok := m.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

func sbSS(name string) map[string]any {
	return map[string]any{"name": name, "type": "ss", "server": "1.1.1.1", "port": 443, "cipher": "aes-128-gcm", "password": "p"}
}

const sbTestTemplate = `{
  // 注释和末尾逗号都是 sing-box 自己容忍的写法
  "log": { "level": "info" },
  "outbounds": [
    { "type": "selector", "tag": "代理", "outbounds": ["自动", "{all}", "直连"], "default": "不存在的节点" },
    { "type": "urltest", "tag": "自动", "outbounds": ["{all}"], "url": "https://a.example/?x=1&y=2", "interval": "5m" },
    { "type": "selector", "tag": "香港", "outbounds": ["{all}"],
      "filter": [ { "action": "include", "keywords": ["HK|香港"] }, { "action": "exclude", "keywords": ["高倍"] } ] },
    { "type": "selector", "tag": "日本", "outbounds": ["{all}"], "filter": [ { "action": "include", "keywords": ["JP"] } ] },
    { "type": "direct", "tag": "直连" },
  ],
  "route": { "final": "代理", "rules": [ { "domain_suffix": ["jp"], "outbound": "日本" } ] },
}`

func TestInjectSingboxTemplate_ExpandsPlaceholdersAndFilters(t *testing.T) {
	proxies := []map[string]any{sbSS("HK-01"), sbSS("香港-高倍"), sbSS("US-01")}
	out, err := injectProxiesIntoSingboxTemplate(sbTestTemplate, proxies, nil)
	if err != nil {
		t.Fatalf("注入失败: %v", err)
	}
	doc := parseSBTestDoc(t, out)

	if got := strings.Join(sbMembers(sbFind(doc, "代理")), ","); got != "自动,HK-01,香港-高倍,US-01,直连" {
		t.Errorf("{all} 应在原位置展开成全部节点,实际 %s", got)
	}
	if got := strings.Join(sbMembers(sbFind(doc, "香港")), ","); got != "HK-01" {
		t.Errorf("filter 应先 include 再 exclude,实际 %s", got)
	}
	// 一个节点都没筛到的分组:路由规则还引用着它,不能删,也不能留空(sing-box 拒载)。
	if got := strings.Join(sbMembers(sbFind(doc, "日本")), ","); got != "直连" {
		t.Errorf("筛空的分组应只剩直连,实际 %s", got)
	}
	if _, has := sbFind(doc, "代理")["default"]; has {
		t.Errorf("default 指向不在分组里的出站时应去掉")
	}
	for _, ob := range doc.Outbounds {
		if _, has := ob["filter"]; has {
			t.Errorf("filter 不是 sing-box 的字段,输出里不能留: %v", ob["tag"])
		}
	}
	for _, name := range []string{"HK-01", "香港-高倍", "US-01"} {
		if ob := sbFind(doc, name); ob == nil || ob["type"] != "shadowsocks" {
			t.Errorf("节点 %s 应作为出站写进配置", name)
		}
	}
	if doc.Route.Final != "代理" {
		t.Errorf("模板的其它段应原样保留")
	}
	// 模板里的键顺序、地址里的 & 都不该被改写。
	if !strings.Contains(out, `"url": "https://a.example/?x=1&y=2"`) {
		t.Errorf("地址被转义了:\n%s", out)
	}
	if strings.Index(out, `"log"`) > strings.Index(out, `"outbounds"`) || strings.Index(out, `"outbounds"`) > strings.Index(out, `"route"`) {
		t.Errorf("顶层键顺序应与模板一致")
	}
}

// 分组没写 {all} 也放进全部节点:接在模板写的成员后面,filter 照样生效,已经写过的节点不重复。
func TestInjectSingboxTemplate_GroupsWithoutPlaceholderGetAllNodes(t *testing.T) {
	tpl := `{
  "outbounds": [
    { "type": "selector", "tag": "代理", "outbounds": ["自动", "直连"] },
    { "type": "urltest", "tag": "自动", "outbounds": [] },
    { "type": "selector", "tag": "香港", "outbounds": ["US-01"], "filter": [ { "action": "include", "keywords": ["HK"] } ] },
    { "type": "selector", "tag": "写了一个节点", "outbounds": ["HK-01"] },
    { "type": "selector", "tag": "只选分组", "outbounds": ["代理", "直连"], "include_all": false },
    { "type": "selector", "tag": "关了但写了占位符", "outbounds": ["{all}"], "include_all": false },
    { "type": "direct", "tag": "直连", "include_all": false }
  ]
}`
	proxies := []map[string]any{sbSS("HK-01"), sbSS("US-01")}
	out, err := injectProxiesIntoSingboxTemplate(tpl, proxies, nil)
	if err != nil {
		t.Fatalf("注入失败: %v", err)
	}
	doc := parseSBTestDoc(t, out)
	for group, want := range map[string]string{
		"代理":       "自动,直连,HK-01,US-01",
		"自动":       "HK-01,US-01",
		"香港":       "US-01,HK-01",
		"写了一个节点":   "HK-01,US-01",
		"只选分组":     "代理,直连",
		"关了但写了占位符": "HK-01,US-01",
	} {
		if got := strings.Join(sbMembers(sbFind(doc, group)), ","); got != want {
			t.Errorf("分组 %s 应为 %s,实际 %s", group, want, got)
		}
	}
	if strings.Contains(out, "include_all") {
		t.Errorf("include_all 不是 sing-box 的字段,输出里不能留:\n%s", out)
	}
}

// 中转组是动态生成的:节点的 detour 指向它,模板里没有,必须一起变成 urltest 出站。
func TestInjectSingboxTemplate_RelayGroupsAndDanglingDetour(t *testing.T) {
	landing := sbSS("落地")
	landing["dialer-proxy"] = "中转组"
	orphan := sbSS("孤儿")
	orphan["dialer-proxy"] = "没有成员的组"
	lost := sbSS("丢链")
	lost["dialer-proxy"] = "不存在的节点"
	proxies := []map[string]any{sbSS("入口A"), sbSS("入口B"), landing, orphan, lost}
	relayGroups := []map[string]any{
		{"name": "中转组", "type": "url-test", "proxies": []string{"入口A", "入口B", "已删除"}, "url": "http://www.gstatic.com/generate_204", "interval": 300},
		{"name": "没有成员的组", "type": "url-test", "proxies": []string{"已删除"}},
	}
	out, err := injectProxiesIntoSingboxTemplate(sbTestTemplate, proxies, relayGroups)
	if err != nil {
		t.Fatalf("注入失败: %v", err)
	}
	doc := parseSBTestDoc(t, out)

	group := sbFind(doc, "中转组")
	if group == nil || group["type"] != "urltest" {
		t.Fatalf("中转组应变成 urltest 出站:\n%s", out)
	}
	if got := strings.Join(sbMembers(group), ","); got != "入口A,入口B" {
		t.Errorf("中转组成员应剔掉不存在的,实际 %s", got)
	}
	if group["interval"] != "300s" {
		t.Errorf("间隔应带单位,实际 %v", group["interval"])
	}
	if ob := sbFind(doc, "落地"); ob == nil || ob["detour"] != "中转组" {
		t.Errorf("落地节点应保留指向中转组的 detour")
	}
	// detour 悬空的节点:留着 sing-box 整份拒载,摘掉 detour 则绕过入口直连落地 —— 两样都不行,只能不发。
	for _, name := range []string{"孤儿", "丢链", "没有成员的组"} {
		if sbFind(doc, name) != nil {
			t.Errorf("%s 不该出现在输出里", name)
		}
	}
	if got := strings.Join(sbMembers(sbFind(doc, "代理")), ","); got != "自动,入口A,入口B,落地,直连" {
		t.Errorf("分组里只该有真正下发的节点,实际 %s", got)
	}
	// 整份配置里不能有任何悬空引用。
	tags := map[string]bool{}
	for _, ob := range doc.Outbounds {
		tags[ob["tag"].(string)] = true
	}
	for _, ob := range doc.Outbounds {
		for _, m := range sbMembers(ob) {
			if !tags[m] {
				t.Errorf("分组 %v 引用了不存在的出站 %s", ob["tag"], m)
			}
		}
		if d, _ := ob["detour"].(string); d != "" && !tags[d] {
			t.Errorf("出站 %v 的 detour %s 不存在", ob["tag"], d)
		}
	}
}

func TestInjectSingboxTemplate_WireGuardGoesToEndpoints(t *testing.T) {
	wg := map[string]any{
		"name": "WG-01", "type": "wireguard", "server": "2.2.2.2", "port": 51820,
		"ip": "10.0.0.2", "private-key": "eCtXsJZ27+4PbhDkHnB923tkUn2Gj59wZw5wFA75MnU=",
		"public-key": "Cr8hWlKvtDt7nrvf+f0brNQQzabAqrjfBvas9pmowjo=", "udp": true,
	}
	out, err := injectProxiesIntoSingboxTemplate(sbTestTemplate, []map[string]any{sbSS("HK-01"), wg}, nil)
	if err != nil {
		t.Fatalf("注入失败: %v", err)
	}
	doc := parseSBTestDoc(t, out)
	if sbFind(doc, "WG-01") != nil {
		t.Errorf("WireGuard 在 sing-box 里是 endpoint,不能放进 outbounds")
	}
	if len(doc.Endpoints) != 1 || doc.Endpoints[0]["tag"] != "WG-01" {
		t.Fatalf("WireGuard 应写进 endpoints:\n%s", out)
	}
	if got := strings.Join(sbMembers(sbFind(doc, "代理")), ","); got != "自动,HK-01,WG-01,直连" {
		t.Errorf("endpoint 一样能被分组引用,实际 %s", got)
	}
}

func TestInjectSingboxTemplate_SkipsUnsupportedAndCollidingNodes(t *testing.T) {
	collide := sbSS("直连") // 与模板里的出站重名
	unsupported := map[string]any{"name": "SSR-01", "type": "ssr", "server": "3.3.3.3", "port": 1, "cipher": "aes-128-cfb", "password": "p", "protocol": "origin", "obfs": "plain"}
	out, err := injectProxiesIntoSingboxTemplate(sbTestTemplate, []map[string]any{collide, unsupported, sbSS("HK-01")}, nil)
	if err != nil {
		t.Fatalf("注入失败: %v", err)
	}
	doc := parseSBTestDoc(t, out)
	count := 0
	for _, ob := range doc.Outbounds {
		if ob["tag"] == "直连" {
			count++
			if ob["type"] != "direct" {
				t.Errorf("重名时应保留模板里的出站")
			}
		}
	}
	if count != 1 {
		t.Errorf("tag 不能重复,「直连」出现了 %d 次", count)
	}
	if sbFind(doc, "SSR-01") != nil {
		t.Errorf("sing-box 不支持的节点不该下发")
	}
	if got := strings.Join(sbMembers(sbFind(doc, "代理")), ","); got != "自动,HK-01,直连" {
		t.Errorf("分组成员不对,实际 %s", got)
	}
}

// 模板里的规则 / final / DNS detour 指向不存在的出站(面板里删了分组,或规则直指的节点这次没下发):
// sing-box 遇到是整份拒载,所以去掉这些引用,让流量落到默认出站。
func TestInjectSingboxTemplate_PrunesDanglingRefs(t *testing.T) {
	tpl := `{
  "dns": { "servers": [ { "type": "https", "tag": "a", "server": "1.1.1.1", "detour": "已删的组" }, { "type": "udp", "tag": "b", "server": "223.5.5.5", "detour": "代理" } ] },
  "http_clients": [ { "tag": "x", "detour": "已删的组" }, { "tag": "y", "detour": "代理" } ],
  "outbounds": [ { "type": "selector", "tag": "代理", "outbounds": ["{all}"] }, { "type": "direct", "tag": "直连" } ],
  "route": {
    "rules": [
      { "action": "sniff" },
      { "domain_suffix": ["a.com"], "outbound": "已删的组" },
      { "domain_suffix": ["b.com"], "outbound": "HK-01" },
      { "domain_suffix": ["c.com"], "outbound": "没下发的节点" },
      { "domain_suffix": ["d.com"], "action": "reject" }
    ],
    "final": "已删的组"
  }
}`
	out, err := injectProxiesIntoSingboxTemplate(tpl, []map[string]any{sbSS("HK-01")}, nil)
	if err != nil {
		t.Fatalf("注入失败: %v", err)
	}
	doc := parseSBTestDoc(t, out)
	if doc.Route.Final != "" {
		t.Errorf("final 指向不存在的出站时应去掉,实际 %q", doc.Route.Final)
	}
	if len(doc.Route.Rules) != 3 {
		t.Fatalf("应只去掉指向不存在出站的两条规则,剩 %d 条:\n%s", len(doc.Route.Rules), out)
	}
	if doc.Route.Rules[0]["action"] != "sniff" || doc.Route.Rules[1]["outbound"] != "HK-01" || doc.Route.Rules[2]["action"] != "reject" {
		t.Errorf("留下的规则不对: %v", doc.Route.Rules)
	}
	if _, has := doc.DNS.Servers[0]["detour"]; has {
		t.Errorf("DNS 服务器的悬空 detour 应去掉")
	}
	if doc.DNS.Servers[1]["detour"] != "代理" {
		t.Errorf("有效的 detour 不该动")
	}
	if _, has := doc.HTTPClients[0]["detour"]; has || doc.HTTPClients[1]["detour"] != "代理" {
		t.Errorf("HTTP 客户端的悬空 detour 应去掉、有效的保留: %v", doc.HTTPClients)
	}
}

// sing-box 解析配置时任何一个出站不合格都是整份拒载。
// sing-box 1.14 原生支持 snell 节点，应照常下发；REALITY 公钥为空或格式错误时仍需过滤(invalid public_key)。
func TestInjectSingboxTemplate_PreservesSnellAndSkipsInvalidReality(t *testing.T) {
	reality := func(name, publicKey string) map[string]any {
		return map[string]any{
			"name": name, "type": "vless", "server": "4.4.4.4", "port": 443, "uuid": "11111111-2222-3333-4444-555555555555",
			"network": "tcp", "tls": true, "servername": "www.example.com", "flow": "xtls-rprx-vision",
			"client-fingerprint": "chrome", "reality-opts": map[string]any{"public-key": publicKey, "short-id": "01ab"},
		}
	}
	snell := map[string]any{"name": "SNELL-01", "type": "snell", "server": "5.5.5.5", "port": 1234, "psk": "p", "version": 4}
	good := reality("REALITY-好", "Cr8hWlKvtDt7nrvf-f0brNQQzabAqrjfBvas9pmowjo")
	out, err := injectProxiesIntoSingboxTemplate(sbTestTemplate, []map[string]any{snell, reality("REALITY-空公钥", ""), reality("REALITY-坏公钥", "abc"), good, sbSS("HK-01")}, nil)
	if err != nil {
		t.Fatalf("注入失败: %v", err)
	}
	doc := parseSBTestDoc(t, out)
	for _, name := range []string{"REALITY-空公钥", "REALITY-坏公钥"} {
		if sbFind(doc, name) != nil {
			t.Errorf("%s 会让 sing-box 拒载整份配置,不该下发", name)
		}
	}
	if ob := sbFind(doc, "SNELL-01"); ob == nil || ob["type"] != "snell" {
		t.Fatalf("sing-box 1.14 原生支持 snell，应照常下发:\n%s", out)
	}
	if ob := sbFind(doc, "REALITY-好"); ob == nil || ob["type"] != "vless" {
		t.Fatalf("公钥合法的 REALITY 节点应照常下发:\n%s", out)
	}
	if got := strings.Join(sbMembers(sbFind(doc, "代理")), ","); got != "自动,SNELL-01,REALITY-好,HK-01,直连" {
		t.Errorf("分组里应包含 snell、合法 REALITY 和 SS 节点,实际 %s", got)
	}
}

// 模板里没有直连出站、分组又被筛空时,补一个直连兜底。
func TestInjectSingboxTemplate_AddsDirectWhenTemplateHasNone(t *testing.T) {
	tpl := `{"outbounds":[{"type":"selector","tag":"日本","outbounds":["{all}"],"filter":[{"action":"include","keywords":["JP"]}]}]}`
	out, err := injectProxiesIntoSingboxTemplate(tpl, []map[string]any{sbSS("HK-01")}, nil)
	if err != nil {
		t.Fatalf("注入失败: %v", err)
	}
	doc := parseSBTestDoc(t, out)
	if got := strings.Join(sbMembers(sbFind(doc, "日本")), ","); got != "direct" {
		t.Errorf("筛空的分组应指向补上的直连,实际 %s", got)
	}
	if ob := sbFind(doc, "direct"); ob == nil || ob["type"] != "direct" {
		t.Errorf("应补一个直连出站")
	}
}

// 社区模板的关键字是照 Python 正则写的。里面有一段 Go 不支持的写法(这里是前瞻)时,
// 退回「按 | 拆开逐个做子串匹配」:那一段匹配不上,但其余的照常生效,不能让整条筛选失效。
func TestApplySingboxFilters_FallsBackOnUnsupportedRegex(t *testing.T) {
	raw := json.RawMessage(`[{"action":"exclude","keywords":["(?!x)剩余", "官网|到期"]}]`)
	got := applySingboxFilters([]string{"HK-01", "到期时间", "官网地址"}, raw)
	if strings.Join(got, ",") != "HK-01" {
		t.Errorf("实际 %v", got)
	}
}

func TestValidateSingboxTemplate(t *testing.T) {
	cases := []struct {
		name    string
		content string
		wantErr string
	}{
		{"合格", sbTestTemplate, ""},
		{"空", "  ", "为空"},
		{"不是 JSON", "proxies:\n  - a", "JSON"},
		{"少逗号", `{"outbounds": [{"type":"direct" "tag":"d"}]}`, "行"},
		{"没有 outbounds", `{"route": {}}`, "outbounds"},
		{"outbounds 不是数组", `{"outbounds": {}}`, "数组"},
		{"出站没有 tag", `{"outbounds": [{"type":"direct"}]}`, "tag"},
		{"tag 重复", `{"outbounds": [{"type":"direct","tag":"a"},{"type":"block","tag":"a"}]}`, "重复"},
		{"成员不是字符串", `{"outbounds": [{"type":"selector","tag":"a","outbounds":[1]}]}`, "字符串数组"},
		{"弃用 download_detour", `{"outbounds":[{"type":"direct","tag":"direct"}],"route":{"rule_set":[{"type":"remote","tag":"cn","format":"binary","url":"https://example.com/cn.srs","download_detour":"direct"}]}}`, "download_detour"},
		{"未定义 default_http_client", `{"outbounds":[{"type":"direct","tag":"direct"}],"route":{"default_http_client":"missing_client"}}`, "default_http_client"},
		{"legacy DNS address 缺少 type", `{"dns":{"servers":[{"tag":"legacy","address":"https://1.1.1.1/dns-query"}]},"outbounds":[{"type":"direct","tag":"direct"}]}`, "address"},
		{"http_clients 缺少 tag", `{"http_clients":[{"detour":"direct"}],"outbounds":[{"type":"direct","tag":"direct"}]}`, "tag"},
		{"services 缺少 type", `{"services":[{"tag":"api"}],"outbounds":[{"type":"direct","tag":"direct"}]}`, "type"},
		{"内置 1.14 模板", builtinSingboxTemplate, ""},
	}
	for _, c := range cases {
		res := validateSingboxTemplateDetailed(c.content)
		switch {
		case c.wantErr == "" && !res.Valid:
			t.Errorf("%s: 不该报错,实际 %+v", c.name, res.Diagnostics)
		case c.wantErr != "" && res.Valid:
			t.Errorf("%s: 应该报错", c.name)
		case c.wantErr != "":
			matched := false
			for _, d := range res.Diagnostics {
				if d.Level == "error" && strings.Contains(d.Message, c.wantErr) {
					matched = true
					break
				}
			}
			if !matched {
				t.Errorf("%s: 报错里应提到 %q,实际 %+v", c.name, c.wantErr, res.Diagnostics)
			}
		}
	}
}

func TestValidateSingboxTemplateDetailed_DeprecatedAndSections(t *testing.T) {
	tpl := `{
  "http_clients": [{ "tag": "hc1", "engine": "invalid" }],
  "dns": { "servers": [{ "tag": "d1", "address": "1.1.1.1" }] },
  "outbounds": [{ "type": "direct", "tag": "direct" }],
  "route": {
    "default_http_client": "missing",
    "rule_set": [
      { "type": "remote", "tag": "cn", "format": "binary", "url": "https://example.com/cn.srs", "download_detour": "direct" }
    ]
  }
}`
	res := validateSingboxTemplateDetailed(tpl)
	if res.Valid {
		t.Fatalf("expected invalid template")
	}
	if res.DeprecatedCount < 2 {
		t.Errorf("expected at least 2 deprecated diagnostics (download_detour + legacy dns address), got %d: %+v", res.DeprecatedCount, res.Diagnostics)
	}
	sections := map[string]bool{}
	for _, d := range res.Diagnostics {
		sections[d.Section] = true
	}
	for _, want := range []string{"http_clients", "dns", "route"} {
		if !sections[want] {
			t.Errorf("expected diagnostic in section %q, got %+v", want, res.Diagnostics)
		}
	}
}

func TestRuleTemplatesEnsure_SeedsWithoutOverwriting(t *testing.T) {
	dir := t.TempDir()
	if err := ruletemplates.Ensure(dir); err != nil {
		t.Fatalf("Ensure failed: %v", err)
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("ReadDir failed: %v", err)
	}
	jsonCount := 0
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		jsonCount++
		raw, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			t.Fatalf("ReadFile %s: %v", e.Name(), err)
		}
		text := string(raw)
		if !strings.Contains(text, `"$schema"`) {
			t.Errorf("starter preset %s missing $schema", e.Name())
		}
		if !strings.Contains(text, `"http_clients"`) || !strings.Contains(text, `"default_http_client"`) {
			t.Errorf("starter preset %s missing http_clients / default_http_client", e.Name())
		}
		if strings.Contains(text, `"download_detour"`) {
			t.Errorf("starter preset %s must not contain deprecated download_detour", e.Name())
		}
		if vres := validateSingboxTemplateDetailed(text); !vres.Valid {
			t.Errorf("starter preset %s failed 1.14 validation: %+v", e.Name(), vres.Diagnostics)
		}
	}
	if jsonCount == 0 {
		t.Fatalf("expected at least one embedded .json starter preset")
	}

	// Modify a seeded file and re-run Ensure to confirm it is never overwritten
	target := filepath.Join(dir, "singbox_v114_default.json")
	custom := `{"custom_user_marker": true}`
	if err := os.WriteFile(target, []byte(custom), 0o644); err != nil {
		t.Fatalf("WriteFile custom: %v", err)
	}
	if err := ruletemplates.Ensure(dir); err != nil {
		t.Fatalf("second Ensure failed: %v", err)
	}
	after, err := os.ReadFile(target)
	if err != nil {
		t.Fatalf("ReadFile after second Ensure: %v", err)
	}
	if string(after) != custom {
		t.Fatalf("Ensure overwrote existing user-modified template: got %q, want %q", string(after), custom)
	}
}

func TestRuleTemplatesHandler_ValidateEndpoint(t *testing.T) {
	h := NewRuleTemplatesHandler(nil)

	body, _ := json.Marshal(map[string]string{"content": builtinSingboxTemplate})
	req := httptest.NewRequest(http.MethodPost, "/api/admin/rule-templates/validate", bytes.NewReader(body))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var res SingboxTemplateValidationResult
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
		t.Fatalf("unmarshal response: %v", err)
	}
	if !res.Valid || res.ErrorCount != 0 || res.DeprecatedCount != 0 {
		t.Fatalf("expected valid builtin template result, got %+v", res)
	}

	badBody, _ := json.Marshal(map[string]string{
		"content": `{"outbounds":[{"type":"direct","tag":"d"}],"route":{"rule_set":[{"type":"remote","tag":"cn","format":"binary","url":"https://example.com/cn.srs","download_detour":"d"}]}}`,
	})
	req2 := httptest.NewRequest(http.MethodPost, "/api/admin/rule-templates/validate", bytes.NewReader(badBody))
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, req2)

	if rec2.Code != http.StatusOK {
		t.Fatalf("expected 200 for validate endpoint, got %d", rec2.Code)
	}
	var badRes SingboxTemplateValidationResult
	if err := json.Unmarshal(rec2.Body.Bytes(), &badRes); err != nil {
		t.Fatalf("unmarshal bad response: %v", err)
	}
	if badRes.Valid || badRes.DeprecatedCount == 0 {
		t.Fatalf("expected invalid result with deprecated_count > 0, got %+v", badRes)
	}
}

func TestRuleTemplatesHandler_PreviewEndpoint(t *testing.T) {
	repo := relayTestRepo(t)
	ctx := context.Background()
	const adminUser = "admin"
	const normalUser = "alice"

	if err := repo.CreateUser(ctx, adminUser, adminUser+"@example.com", "Admin", "hash", storage.RoleAdmin, ""); err != nil {
		t.Fatalf("CreateUser admin: %v", err)
	}
	if err := repo.CreateUser(ctx, normalUser, normalUser+"@example.com", "Alice", "hash", storage.RoleUser, ""); err != nil {
		t.Fatalf("CreateUser normal: %v", err)
	}

	// Seed one shadowsocks outbound node and one wireguard endpoint node
	ssNode := storage.Node{
		Username:      adminUser,
		NodeName:      "HK-01",
		Protocol:      "shadowsocks",
		ResourceKind:  singbox.ResourceKindOutbound,
		SingboxConfig: `{"type":"shadowsocks","tag":"HK-01","server":"1.1.1.1","server_port":443,"method":"aes-128-gcm","password":"pw"}`,
		Enabled:       true,
	}
	if _, err := repo.CreateNode(ctx, ssNode); err != nil {
		t.Fatalf("CreateNode ss: %v", err)
	}
	wgNode := storage.Node{
		Username:      adminUser,
		NodeName:      "WG-Edge",
		Protocol:      "wireguard",
		ResourceKind:  singbox.ResourceKindEndpoint,
		SingboxConfig: `{"type":"wireguard","tag":"WG-Edge","address":["10.0.0.2/32"],"private_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","peers":[{"address":"wg.example.com","port":51820,"public_key":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=","allowed_ips":["0.0.0.0/0"]}]}`,
		Enabled:       true,
	}
	if _, err := repo.CreateNode(ctx, wgNode); err != nil {
		t.Fatalf("CreateNode wg: %v", err)
	}

	h := NewRuleTemplatesHandler(repo)

	// 1. Non-admin should receive 403 Forbidden
	body, _ := json.Marshal(map[string]string{"content": builtinSingboxTemplate})
	nonAdminReq := httptest.NewRequest(http.MethodPost, "/api/admin/rule-templates/preview", bytes.NewReader(body))
	nonAdminReq = nonAdminReq.WithContext(auth.ContextWithUsername(ctx, normalUser))
	nonAdminRec := httptest.NewRecorder()
	h.ServeHTTP(nonAdminRec, nonAdminReq)
	if nonAdminRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin, got %d: %s", nonAdminRec.Code, nonAdminRec.Body.String())
	}

	// 2. Valid template rendered with saved workspace nodes
	req := httptest.NewRequest(http.MethodPost, "/api/admin/rule-templates/preview", bytes.NewReader(body))
	req = req.WithContext(auth.ContextWithUsername(ctx, adminUser))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var preview SingboxTemplatePreviewResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &preview); err != nil {
		t.Fatalf("unmarshal preview response: %v", err)
	}
	if !preview.Valid {
		t.Fatalf("expected valid preview, got diagnostics: %+v", preview.Validation.Diagnostics)
	}
	if preview.NodeCount != 2 || preview.TotalNodeCount != 2 || preview.Truncated {
		t.Fatalf("unexpected node counts: node=%d total=%d truncated=%v", preview.NodeCount, preview.TotalNodeCount, preview.Truncated)
	}
	if preview.OutboundCount == 0 || preview.EndpointCount != 1 {
		t.Fatalf("unexpected outbound/endpoint counts: outbounds=%d endpoints=%d", preview.OutboundCount, preview.EndpointCount)
	}
	if !strings.Contains(preview.Rendered, `"HK-01"`) || !strings.Contains(preview.Rendered, `"WG-Edge"`) {
		t.Fatalf("expected rendered preview to include injected nodes, got:\n%s", preview.Rendered)
	}

	// 3. Invalid JSON should return 200 with structured validation diagnostics (never 500)
	invalidBody, _ := json.Marshal(map[string]string{"content": `{"outbounds": [`})
	invalidReq := httptest.NewRequest(http.MethodPost, "/api/admin/rule-templates/preview", bytes.NewReader(invalidBody))
	invalidReq = invalidReq.WithContext(auth.ContextWithUsername(ctx, adminUser))
	invalidRec := httptest.NewRecorder()
	h.ServeHTTP(invalidRec, invalidReq)
	if invalidRec.Code != http.StatusOK {
		t.Fatalf("expected 200 with diagnostics for invalid JSON, got %d: %s", invalidRec.Code, invalidRec.Body.String())
	}
	var invalidPreview SingboxTemplatePreviewResponse
	if err := json.Unmarshal(invalidRec.Body.Bytes(), &invalidPreview); err != nil {
		t.Fatalf("unmarshal invalid preview response: %v", err)
	}
	if invalidPreview.Valid || invalidPreview.Validation.ErrorCount == 0 || len(invalidPreview.Validation.Diagnostics) == 0 {
		t.Fatalf("expected invalid preview with diagnostics, got %+v", invalidPreview)
	}

	// 4. Cap previewed nodes when workspace exceeds maxTemplatePreviewNodes
	for i := range maxTemplatePreviewNodes + 5 {
		name := fmt.Sprintf("Extra-%03d", i)
		node := storage.Node{
			Username:      adminUser,
			NodeName:      name,
			Protocol:      "shadowsocks",
			ResourceKind:  singbox.ResourceKindOutbound,
			SingboxConfig: fmt.Sprintf(`{"type":"shadowsocks","tag":%q,"server":"2.2.2.2","server_port":443,"method":"aes-128-gcm","password":"pw"}`, name),
			Enabled:       true,
		}
		if _, err := repo.CreateNode(ctx, node); err != nil {
			t.Fatalf("CreateNode extra %d: %v", i, err)
		}
	}
	cappedReq := httptest.NewRequest(http.MethodPost, "/api/admin/rule-templates/preview", bytes.NewReader(body))
	cappedReq = cappedReq.WithContext(auth.ContextWithUsername(ctx, adminUser))
	cappedRec := httptest.NewRecorder()
	h.ServeHTTP(cappedRec, cappedReq)
	if cappedRec.Code != http.StatusOK {
		t.Fatalf("expected 200 for capped preview, got %d", cappedRec.Code)
	}
	var cappedPreview SingboxTemplatePreviewResponse
	if err := json.Unmarshal(cappedRec.Body.Bytes(), &cappedPreview); err != nil {
		t.Fatalf("unmarshal capped preview: %v", err)
	}
	if !cappedPreview.Valid || !cappedPreview.Truncated || cappedPreview.NodeCount != maxTemplatePreviewNodes || cappedPreview.TotalNodeCount != maxTemplatePreviewNodes+7 {
		t.Fatalf("expected capped preview at %d/%d, got %+v", maxTemplatePreviewNodes, maxTemplatePreviewNodes+7, cappedPreview)
	}
}

func TestValidateSingboxTemplateDetailed_NativeDeprecationsAndNoDuplicateDownloadDetour(t *testing.T) {
	tplWithDeprecated := `{
  "dns": {
    "servers": [{"type": "local", "tag": "dns-local"}],
    "independent_cache": true
  },
  "outbounds": [
    {"type": "direct", "tag": "direct"}
  ],
  "route": {
    "final": "direct",
    "default_domain_resolver": "dns-local"
  },
  "experimental": {
    "cache_file": {"enabled": true, "store_rdrc": true}
  }
}`
	res := validateSingboxTemplateDetailed(tplWithDeprecated)
	if !res.Valid {
		t.Fatalf("expected template with only deprecation warnings to remain valid, got: %+v", res)
	}
	if res.ErrorCount != 0 {
		t.Fatalf("ErrorCount = %d, want 0", res.ErrorCount)
	}
	if res.WarningCount < 2 || res.DeprecatedCount < 2 {
		t.Fatalf("expected WarningCount >= 2 and DeprecatedCount >= 2, got warnings=%d deprecated=%d diagnostics=%+v",
			res.WarningCount, res.DeprecatedCount, res.Diagnostics)
	}

	// Ensure download_detour remains a blocking error and is not duplicated.
	tplDownloadDetour := `{
  "outbounds": [{"type": "direct", "tag": "direct"}],
  "route": {
    "final": "direct",
    "rule_set": [
      {"type": "remote", "tag": "cn", "format": "binary", "url": "https://example.com/cn.srs", "download_detour": "direct"}
    ]
  }
}`
	depRes := validateSingboxTemplateDetailed(tplDownloadDetour)
	if depRes.Valid {
		t.Fatalf("expected download_detour template to be invalid")
	}
	depCount := 0
	for _, d := range depRes.Diagnostics {
		if strings.Contains(strings.ToLower(d.Message), "download_detour") || d.Field == "route.rule_set[0].download_detour" {
			depCount++
			if d.Level != "error" || !d.Deprecated {
				t.Fatalf("expected download_detour diagnostic to be blocking error+deprecated, got %+v", d)
			}
		}
	}
	if depCount != 1 {
		t.Fatalf("expected exactly 1 download_detour diagnostic (deduplicated), got %d: %+v", depCount, depRes.Diagnostics)
	}
}

func TestValidateSingboxTemplateDetailed_InlineRuleSetHTTPClient(t *testing.T) {
	validInline := `{
  "dns": {
    "servers": [{"type": "local", "tag": "dns-local"}]
  },
  "outbounds": [
    {"type": "direct", "tag": "direct"}
  ],
  "route": {
    "final": "direct",
    "default_domain_resolver": "dns-local",
    "rule_set": [
      {
        "type": "remote",
        "tag": "cn",
        "format": "binary",
        "url": "https://example.com/cn.srs",
        "http_client": {
          "engine": "go",
          "version": 2,
          "detour": "direct"
        }
      }
    ]
  }
}`
	res := validateSingboxTemplateDetailed(validInline)
	if !res.Valid || res.ErrorCount != 0 {
		t.Fatalf("expected valid inline rule_set[].http_client template, got: %+v", res)
	}

	invalidEngine := strings.Replace(validInline, `"engine": "go"`, `"engine": "bogus"`, 1)
	if bad := validateSingboxTemplateDetailed(invalidEngine); bad.Valid || bad.ErrorCount == 0 {
		t.Fatalf("expected invalid inline http_client engine to fail, got: %+v", bad)
	}

	invalidDetour := strings.Replace(validInline, `"detour": "direct"`, `"detour": "missing-group"`, 1)
	if bad := validateSingboxTemplateDetailed(invalidDetour); bad.Valid || bad.ErrorCount == 0 {
		t.Fatalf("expected invalid inline http_client detour to fail, got: %+v", bad)
	}

	invalidType := strings.Replace(validInline, `"http_client": {
          "engine": "go",
          "version": 2,
          "detour": "direct"
        }`, `"http_client": 123`, 1)
	if bad := validateSingboxTemplateDetailed(invalidType); bad.Valid || bad.ErrorCount == 0 {
		t.Fatalf("expected non-string/non-object http_client to fail, got: %+v", bad)
	}
}

func TestPruneSingboxDanglingRefs_RecursiveDetourPruning(t *testing.T) {
	tpl := `{
  "log": {"level": "warn"},
  "http_clients": [
    {"tag": "hc-main", "detour": "gone-group"}
  ],
  "dns": {
    "servers": [
      {"type": "https", "tag": "dns-remote", "server": "1.1.1.1", "detour": "gone-group"},
      {"type": "local", "tag": "dns-local"}
    ],
    "final": "dns-local"
  },
  "endpoints": [
    {
      "type": "wireguard",
      "tag": "wg-tpl",
      "detour": "gone-group",
      "address": ["10.0.0.2/32"],
      "private_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      "peers": [
        {"address": "1.2.3.4", "port": 51820, "public_key": "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=", "allowed_ips": ["0.0.0.0/0"]}
      ]
    }
  ],
  "outbounds": [
    {"type": "selector", "tag": "proxy", "outbounds": ["{all}", "direct"]},
    {"type": "direct", "tag": "direct"}
  ],
  "route": {
    "final": "proxy",
    "default_domain_resolver": "dns-local",
    "rule_set": [
      {
        "type": "remote",
        "tag": "geosite-cn",
        "format": "binary",
        "url": "https://example.com/cn.srs",
        "http_client": {
          "engine": "go",
          "detour": "gone-group"
        }
      }
    ]
  },
  "services": [
    {
      "type": "api",
      "tag": "api",
      "listen": "127.0.0.1",
      "listen_port": 9091,
      "detour": "gone-group"
    }
  ]
}`
	nodes := []singboxNodeInput{
		{
			Tag:          "SS-01",
			ResourceKind: singbox.ResourceKindOutbound,
			Data: map[string]any{
				"type":        "shadowsocks",
				"tag":         "SS-01",
				"server":      "1.1.1.1",
				"server_port": 443,
				"method":      "aes-128-gcm",
				"password":    "pw",
			},
			Selectable: true,
		},
	}
	out, err := injectSingboxNodesIntoTemplate(tpl, nodes, nil)
	if err != nil {
		t.Fatalf("injectSingboxNodesIntoTemplate failed: %v", err)
	}
	if strings.Contains(out, `"gone-group"`) {
		t.Fatalf("expected all dangling detour references to gone-group to be stripped, got:\n%s", out)
	}
	// Key ordering preserved at top level.
	if strings.Index(out, `"log"`) > strings.Index(out, `"http_clients"`) ||
		strings.Index(out, `"http_clients"`) > strings.Index(out, `"dns"`) {
		t.Fatalf("expected top-level JSON key order to be preserved:\n%s", out)
	}
	// Rendered config must pass full sing-box validation.
	vRes := validator.ValidateSingboxConfig([]byte(out))
	if !vRes.Valid {
		t.Fatalf("expected pruned rendered config to pass ValidateSingboxConfig, got issues: %+v\n%s", vRes.Issues, out)
	}
}

func TestBuiltinAndStarterTemplates_ZeroErrorsZeroDeprecations(t *testing.T) {
	res := validateSingboxTemplateDetailed(builtinSingboxTemplate)
	if !res.Valid || res.ErrorCount != 0 || res.DeprecatedCount != 0 {
		t.Fatalf("builtinSingboxTemplate expected valid with 0 errors and 0 deprecations, got: %+v", res)
	}
	dir := t.TempDir()
	if err := ruletemplates.Ensure(dir); err != nil {
		t.Fatalf("Ensure: %v", err)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("ReadDir: %v", err)
	}
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if err != nil {
			t.Fatalf("ReadFile %s: %v", e.Name(), err)
		}
		r := validateSingboxTemplateDetailed(string(raw))
		if !r.Valid || r.ErrorCount != 0 || r.DeprecatedCount != 0 {
			t.Errorf("starter preset %s expected 0 errors and 0 deprecations, got: %+v", e.Name(), r)
		}
	}
}

func TestRuleTemplatesHandler_ListSummaries(t *testing.T) {
	tmpDir := t.TempDir()
	origDir, err := os.Getwd()
	if err != nil {
		t.Fatalf("Getwd: %v", err)
	}
	if err := os.Chdir(tmpDir); err != nil {
		t.Fatalf("Chdir: %v", err)
	}
	t.Cleanup(func() {
		_ = os.Chdir(origDir)
	})

	if err := os.MkdirAll(storage.RuleTemplatesDir(), 0o755); err != nil {
		t.Fatalf("MkdirAll: %v", err)
	}
	if err := os.WriteFile(filepath.Join(storage.RuleTemplatesDir(), "valid.json"), []byte(builtinSingboxTemplate), 0o644); err != nil {
		t.Fatalf("WriteFile valid: %v", err)
	}
	invalidTpl := `{"outbounds":[{"type":"block","tag":"blk"}],"route":{"rule_set":[{"type":"remote","tag":"cn","format":"binary","url":"https://example.com/cn.srs","download_detour":"blk"}]}}`
	if err := os.WriteFile(filepath.Join(storage.RuleTemplatesDir(), "legacy.json"), []byte(invalidTpl), 0o644); err != nil {
		t.Fatalf("WriteFile legacy: %v", err)
	}

	h := NewRuleTemplatesHandler(nil)
	req := httptest.NewRequest(http.MethodGet, "/api/admin/rule-templates", nil)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	var payload struct {
		Templates []string                 `json:"templates"`
		Summaries []SingboxTemplateSummary `json:"summaries"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("unmarshal response: %v", err)
	}
	if len(payload.Templates) != 2 || len(payload.Summaries) != 2 {
		t.Fatalf("expected 2 templates and 2 summaries, got %+v", payload)
	}

	byName := make(map[string]SingboxTemplateSummary)
	for _, s := range payload.Summaries {
		byName[s.Name] = s
	}
	validSum, ok := byName["valid.json"]
	if !ok || !validSum.Valid || validSum.OutboundCount == 0 || validSum.RuleCount == 0 || validSum.ErrorCount != 0 {
		t.Fatalf("unexpected valid.json summary: %+v", validSum)
	}
	legacySum, ok := byName["legacy.json"]
	if !ok || legacySum.Valid || legacySum.ErrorCount == 0 || legacySum.DeprecatedCount == 0 {
		t.Fatalf("unexpected legacy.json summary: %+v", legacySum)
	}
}

func TestInferSingboxSectionFromMessage_ExtraSections(t *testing.T) {
	if got := inferSingboxSectionFromMessage("decode experimental.cache_file: unknown field"); got != "experimental" {
		t.Fatalf("expected experimental, got %q", got)
	}
	if got := inferSingboxSectionFromMessage("decode log.level: invalid level"); got != "log" {
		t.Fatalf("expected log, got %q", got)
	}
}
