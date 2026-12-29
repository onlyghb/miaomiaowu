package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"testing"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/storage"

	"gopkg.in/yaml.v3"
)

// 同一条 token 链接和短链接在节点增删改、禁用及重新启用后均返回最新节点。
func TestPermanentSubscriptionTracksAllNodes(t *testing.T) {
	t.Chdir(t.TempDir())
	repo := relayTestRepo(t)
	t.Cleanup(func() { _ = repo.Close() })
	ctx := context.Background()
	for _, user := range []struct{ name, role string }{{"admin", storage.RoleAdmin}, {"alice", storage.RoleUser}, {"bob", storage.RoleUser}} {
		if err := repo.CreateUser(ctx, user.name, "", "", "h", user.role, ""); err != nil {
			t.Fatal(err)
		}
	}
	addNode := func(owner, name, tag string, enabled bool) storage.Node {
		t.Helper()
		return mustNode(t, repo, storage.Node{
			Username: owner, NodeName: name, Protocol: "ss", ParsedConfig: "{}", Enabled: enabled, Tags: []string{tag},
			ClashConfig: `{"type":"ss","server":"1.2.3.4","port":443,"cipher":"aes-128-gcm","password":"p"}`,
		})
	}
	first := addNode("admin", "HK", "personal", true)
	disabled := addNode("admin", "disabled", "other", false)
	addNode("bob", "private-node", "personal", true)

	h := NewSubscribeFilesHandler(repo)
	create := func(body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, "/api/admin/subscribe-files/create-aggregate", strings.NewReader(body))
		r = r.WithContext(auth.ContextWithUsername(ctx, "admin"))
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	// 原有聚合订阅仍要求显式选择标签。
	if w := create(`{"name":"invalid"}`); w.Code != http.StatusBadRequest {
		t.Fatalf("empty aggregate: %d %s", w.Code, w.Body.String())
	}
	w := create(`{"name":"permanent","filename":"permanent","all_nodes":true,"selected_tags":["ignored"]}`)
	if w.Code != http.StatusCreated {
		t.Fatalf("create permanent: %d %s", w.Code, w.Body.String())
	}
	var response struct {
		File subscribeFileDTO `json:"file"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	sf, err := repo.GetSubscribeFileByID(ctx, response.File.ID)
	if err != nil {
		t.Fatal(err)
	}
	if !sf.AllNodes || !response.File.AllNodes || sf.ExpireAt != nil || len(sf.SelectedTags) != 0 || len(sf.SelectedNodeIDs) != 0 {
		t.Fatalf("unexpected permanent metadata: %+v", sf)
	}
	if err := repo.SetUserSubscriptions(ctx, "alice", []int64{sf.ID}); err != nil {
		t.Fatal(err)
	}
	token, err := repo.GetOrCreateUserToken(ctx, "alice")
	if err != nil {
		t.Fatal(err)
	}
	userCode, err := repo.GetEffectiveUserShortCode(ctx, "alice")
	if err != nil {
		t.Fatal(err)
	}
	sub := NewSubscriptionHandlerConcrete(repo, "subscribes")
	endpoint := NewSubscriptionEndpoint(auth.NewTokenStore(0), repo, "subscribes")
	shortLink := NewShortLinkHandler(repo, sub)
	assertNodes := func(want ...string) {
		t.Helper()
		sort.Strings(want)
		for _, viaShortLink := range []bool{false, true} {
			w := httptest.NewRecorder()
			if viaShortLink {
				if !shortLink.TryServe(w, subFetchReq("/"+sf.FileShortCode+userCode)) {
					t.Fatal("short link was not handled")
				}
			} else {
				endpoint.ServeHTTP(w, subFetchReq("/api/clash/subscribe?filename=permanent.yaml&token="+token))
			}
			if w.Code != http.StatusOK {
				t.Fatalf("fetch short=%v: %d %s", viaShortLink, w.Code, w.Body.String())
			}
			var cfg struct {
				Proxies []struct{ Name string } `yaml:"proxies"`
				Groups  []struct {
					Name    string
					Proxies []string
				} `yaml:"proxy-groups"`
			}
			if err := yaml.Unmarshal(w.Body.Bytes(), &cfg); err != nil {
				t.Fatal(err)
			}
			var got []string
			for _, p := range cfg.Proxies {
				got = append(got, p.Name)
			}
			sort.Strings(got)
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("proxies short=%v: got %v, want %v", viaShortLink, got, want)
			}
			for _, group := range cfg.Groups {
				if group.Name == "PROXY" {
					members := append([]string(nil), group.Proxies...)
					sort.Strings(members)
					expected := append([]string{"DIRECT"}, want...)
					sort.Strings(expected)
					if !reflect.DeepEqual(members, expected) {
						t.Fatalf("group members = %v, want %v", members, expected)
					}
				}
			}
		}
	}
	assertNodes("HK")
	second := addNode("admin", "JP", "brand-new-tag", true)
	assertNodes("HK", "JP")
	second.NodeName = "JP-renamed"
	if _, err := repo.UpdateNode(ctx, second); err != nil {
		t.Fatal(err)
	}
	if err := repo.DeleteNode(ctx, first.ID, "admin"); err != nil {
		t.Fatal(err)
	}
	assertNodes("JP-renamed")
	second.Enabled = false
	if _, err := repo.UpdateNode(ctx, second); err != nil {
		t.Fatal(err)
	}
	assertNodes(noAvailableNodeName)
	disabled.Enabled = true
	if _, err := repo.UpdateNode(ctx, disabled); err != nil {
		t.Fatal(err)
	}
	// 磁盘快照已删除也不能阻止动态获取。
	if err := os.Remove(filepath.Join("subscribes", sf.Filename)); err != nil {
		t.Fatal(err)
	}
	assertNodes("disabled")
	// 元信息编辑不会把永久订阅退化为固定节点/标签订阅。
	r := httptest.NewRequest(http.MethodPut, "/api/admin/subscribe-files/"+strconv.FormatInt(sf.ID, 10), strings.NewReader(`{"name":"renamed","selected_tags":["stale"],"selected_node_ids":[999]}`))
	r = r.WithContext(auth.ContextWithUsername(ctx, "admin"))
	w = httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != http.StatusOK {
		t.Fatalf("update metadata: %d %s", w.Code, w.Body.String())
	}
	assertNodes("disabled")
}

func TestPermanentSubscriptionStartsEmptyAndUsesBoundTemplate(t *testing.T) {
	t.Chdir(t.TempDir())
	repo := relayTestRepo(t)
	t.Cleanup(func() { _ = repo.Close() })
	ctx := context.Background()
	if err := repo.CreateUser(ctx, "admin", "", "", "h", storage.RoleAdmin, ""); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest(http.MethodPost, "/api/admin/subscribe-files/create-aggregate", strings.NewReader(`{"name":"empty","all_nodes":true}`))
	r = r.WithContext(auth.ContextWithUsername(ctx, "admin"))
	w := httptest.NewRecorder()
	NewSubscribeFilesHandler(repo).ServeHTTP(w, r)
	if w.Code != http.StatusCreated {
		t.Fatalf("create with no nodes: %d %s", w.Code, w.Body.String())
	}
	sf, err := repo.GetSubscribeFileByName(ctx, "empty")
	if err != nil {
		t.Fatal(err)
	}
	content, err := os.ReadFile(filepath.Join("subscribes", sf.Filename))
	if err != nil || !strings.Contains(string(content), noAvailableNodeName) {
		t.Fatalf("empty initial configuration: err=%v content=%s", err, content)
	}
	member := mustNode(t, repo, storage.Node{
		Username: "admin", NodeName: "relay", Protocol: "ss", ParsedConfig: "{}", Enabled: true,
		ClashConfig: `{"type":"ss","server":"1.2.3.4","port":443,"cipher":"aes-128-gcm","password":"p"}`,
	})
	mustNode(t, repo, storage.Node{
		Username: "admin", NodeName: "landing", Protocol: "ss", ParsedConfig: "{}", Enabled: true,
		ClashConfig:    `{"type":"ss","server":"5.6.7.8","port":443,"cipher":"aes-128-gcm","password":"p"}`,
		RelayGroupName: "relay-group", RelayGroupNodeIDs: []int64{member.ID},
	})
	if err := os.MkdirAll("rule_templates", 0755); err != nil {
		t.Fatal(err)
	}
	const template = "proxies: []\nproxy-groups:\n  - name: Custom\n    type: select\n    proxies: [__PROXY_NODES__]\nrules:\n  - MATCH,Custom\n"
	if err := os.WriteFile("rule_templates/test.yaml", []byte(template), 0644); err != nil {
		t.Fatal(err)
	}
	sf.TemplateFilename = "test.yaml"
	// 即使带有旧筛选值，全节点模式也不应遗漏新节点。
	sf.SelectedTags = []string{"stale"}
	sf.SelectedNodeIDs = []int64{999}
	if _, err := repo.UpdateSubscribeFile(ctx, sf); err != nil {
		t.Fatal(err)
	}
	h := NewSubscriptionHandlerConcrete(repo, "subscribes")
	fetch := func() *httptest.ResponseRecorder {
		r := subFetchReq("/api/clash/subscribe?filename=empty.yaml")
		r = r.WithContext(auth.ContextWithUsername(ctx, "admin"))
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	w = fetch()
	if w.Code != http.StatusOK {
		t.Fatalf("bound template: %d %s", w.Code, w.Body.String())
	}
	root := rootMappingFromYAML(t, w.Body.String())
	if got := proxyNamesOf(root); !got["relay"] || !got["landing"] || got[noAvailableNodeName] {
		t.Fatalf("template proxies = %v", got)
	}
	if got, ok := findGroupProxies(root, "relay-group"); !ok || !reflect.DeepEqual(got, []string{"relay"}) {
		t.Fatalf("relay group = %v (exists=%v)", got, ok)
	}
	if !strings.Contains(w.Body.String(), "dialer-proxy: relay-group") || !strings.Contains(w.Body.String(), "MATCH,Custom") {
		t.Fatalf("lost relay or template rules: %s", w.Body.String())
	}
	// 模板不可读时报告失败，不能成功返回创建时的空节点快照。
	if err := os.Remove("rule_templates/test.yaml"); err != nil {
		t.Fatal(err)
	}
	if w := fetch(); w.Code != http.StatusInternalServerError {
		t.Fatalf("missing bound template must fail, got %d %s", w.Code, w.Body.String())
	}
	// Clash 客户端忽略 sing-box 模板时，仍可用内置 Clash 模板动态获取全节点。
	sf.TemplateFilename = "singbox.json"
	if _, err := repo.UpdateSubscribeFile(ctx, sf); err != nil {
		t.Fatal(err)
	}
	w = fetch()
	if w.Code != http.StatusOK {
		t.Fatalf("Clash fallback from sing-box template: %d %s", w.Code, w.Body.String())
	}
	if got := proxyNamesOf(rootMappingFromYAML(t, w.Body.String())); !got["relay"] || !got["landing"] {
		t.Fatalf("Clash fallback proxies = %v", got)
	}
}
