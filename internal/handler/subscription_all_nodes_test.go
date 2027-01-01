package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/storage"
)

// 短链接在节点增删改、禁用及重新启用后均返回最新 sing-box 节点。
func TestPermanentSubscriptionTracksAllNodes(t *testing.T) {
	t.Chdir(t.TempDir())
	repo := relayTestRepo(t)
	ctx := context.Background()
	for _, user := range []struct{ name, role string }{{"admin", storage.RoleAdmin}, {"alice", storage.RoleUser}, {"bob", storage.RoleUser}} {
		if err := repo.CreateUser(ctx, user.name, "", "", "h", user.role, ""); err != nil {
			t.Fatal(err)
		}
	}
	addNode := func(owner, name, tag string, enabled bool) storage.Node {
		t.Helper()
		return mustNode(t, repo, storage.Node{
			Username: owner, NodeName: name, Protocol: "shadowsocks", ParsedConfig: "{}", Enabled: enabled, Tags: []string{tag},
			SingboxConfig: `{"type":"shadowsocks","tag":"` + name + `","server":"1.2.3.4","server_port":443,"method":"aes-128-gcm","password":"p"}`,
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
	if _, err := repo.GetOrCreateUserToken(ctx, "alice"); err != nil {
		t.Fatal(err)
	}
	userCode, err := repo.GetEffectiveUserShortCode(ctx, "alice")
	if err != nil {
		t.Fatal(err)
	}
	sub := NewSubscriptionHandlerConcrete(repo, storage.SubscribesDir())
	shortLink := NewShortLinkHandler(repo, sub)
	assertNodes := func(want ...string) {
		t.Helper()
		slices.Sort(want)
		req := httptest.NewRequest(http.MethodGet, "/"+sf.FileShortCode+userCode, nil)
		req.Header.Set("User-Agent", "sing-box/1.14.12")
		w := httptest.NewRecorder()
		if !shortLink.TryServe(w, req) {
			t.Fatal("short link was not handled")
		}
		if w.Code != http.StatusOK {
			t.Fatalf("fetch short link: %d %s", w.Code, w.Body.String())
		}
		var cfg struct {
			Outbounds []struct {
				Type string `json:"type"`
				Tag  string `json:"tag"`
			} `json:"outbounds"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &cfg); err != nil {
			t.Fatalf("unmarshal sing-box json: %v\n%s", err, w.Body.String())
		}
		var got []string
		for _, ob := range cfg.Outbounds {
			if ob.Type == "shadowsocks" {
				got = append(got, ob.Tag)
			}
		}
		slices.Sort(got)
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("outbounds: got %v, want %v", got, want)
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
	if err := os.Remove(filepath.Join(storage.SubscribesDir(), sf.Filename)); err != nil {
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

func TestPermanentSubscriptionStartsEmptyAndUsesBoundSingboxTemplate(t *testing.T) {
	t.Chdir(t.TempDir())
	repo := relayTestRepo(t)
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
	content, err := os.ReadFile(filepath.Join(storage.SubscribesDir(), sf.Filename))
	if err != nil || !strings.Contains(string(content), noAvailableNodeName) {
		t.Fatalf("empty initial configuration: err=%v content=%s", err, content)
	}
	member := mustNode(t, repo, storage.Node{
		Username: "admin", NodeName: "relay", Protocol: "shadowsocks", ParsedConfig: "{}", Enabled: true,
		SingboxConfig: `{"type":"shadowsocks","tag":"relay","server":"1.2.3.4","server_port":443,"method":"aes-128-gcm","password":"p"}`,
	})
	mustNode(t, repo, storage.Node{
		Username: "admin", NodeName: "landing", Protocol: "shadowsocks", ParsedConfig: "{}", Enabled: true,
		SingboxConfig:  `{"type":"shadowsocks","tag":"landing","server":"5.6.7.8","server_port":443,"method":"aes-128-gcm","password":"p"}`,
		RelayGroupName: "relay-group", RelayGroupNodeIDs: []int64{member.ID},
	})
	if err := os.MkdirAll(storage.RuleTemplatesDir(), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(storage.RuleTemplatesDir(), "singbox.json"), []byte(sbTestTemplate), 0644); err != nil {
		t.Fatal(err)
	}
	sf.TemplateFilename = "singbox.json"
	sf.SelectedTags = []string{"stale"}
	sf.SelectedNodeIDs = []int64{999}
	if _, err := repo.UpdateSubscribeFile(ctx, sf); err != nil {
		t.Fatal(err)
	}
	h := NewSubscriptionHandlerConcrete(repo, storage.SubscribesDir())
	fetch := func() *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, "/?filename=empty.json", nil)
		r.Header.Set("User-Agent", "sing-box/1.14.12")
		r = r.WithContext(auth.ContextWithUsername(ctx, "admin"))
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	w = fetch()
	if w.Code != http.StatusOK {
		t.Fatalf("bound sing-box template: %d %s", w.Code, w.Body.String())
	}
	doc := parseSBTestDoc(t, w.Body.String())
	if sbFind(doc, "relay") == nil || sbFind(doc, "landing") == nil || sbFind(doc, noAvailableNodeName) != nil {
		t.Fatalf("unexpected template outbounds:\n%s", w.Body.String())
	}
	if rg := sbFind(doc, "relay-group"); rg == nil {
		t.Fatalf("missing relay-group outbound:\n%s", w.Body.String())
	}
	// 模板不可读时报告失败，不能成功返回创建时的空节点快照。
	if err := os.Remove(filepath.Join(storage.RuleTemplatesDir(), "singbox.json")); err != nil {
		t.Fatal(err)
	}
	if w := fetch(); w.Code != http.StatusInternalServerError {
		t.Fatalf("missing bound template must fail, got %d %s", w.Code, w.Body.String())
	}
}
