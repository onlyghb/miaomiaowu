package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/storage"
)

func TestSubscribeFilesAdminCRUD(t *testing.T) {
	t.Chdir(t.TempDir())
	repo := relayTestRepo(t)
	ctx := context.Background()

	if err := repo.CreateUser(ctx, "admin", "", "", "h", storage.RoleAdmin, ""); err != nil {
		t.Fatal(err)
	}

	hk := mustNode(t, repo, storage.Node{
		Username: "admin", NodeName: "HK-01", Protocol: "shadowsocks", ParsedConfig: "{}", Enabled: true, Tags: []string{"香港"},
		SingboxConfig: `{"type":"shadowsocks","tag":"HK-01","server":"1.2.3.4","server_port":443,"method":"aes-128-gcm","password":"p"}`,
	})
	jp := mustNode(t, repo, storage.Node{
		Username: "admin", NodeName: "JP-01", Protocol: "shadowsocks", ParsedConfig: "{}", Enabled: true, Tags: []string{"日本"},
		SingboxConfig: `{"type":"shadowsocks","tag":"JP-01","server":"5.6.7.8","server_port":443,"method":"aes-128-gcm","password":"p"}`,
	})

	h := NewSubscribeFilesHandler(repo)
	doReq := func(method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		var reader *strings.Reader
		if body != "" {
			reader = strings.NewReader(body)
		} else {
			reader = strings.NewReader("")
		}
		r := httptest.NewRequest(method, path, reader)
		r = r.WithContext(auth.ContextWithUsername(ctx, "admin"))
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}

	// 1. Validation failures on create-aggregate
	if w := doReq(http.MethodPost, "/api/admin/subscribe-files/create-aggregate", `{"name":"bad-code","all_nodes":true,"custom_short_code":"bad-code!"}`); w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid custom_short_code, got %d %s", w.Code, w.Body.String())
	}
	if w := doReq(http.MethodPost, "/api/admin/subscribe-files/create-aggregate", `{"name":"bad-expire","all_nodes":true,"expire_at":"not-a-date"}`); w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for invalid expire_at, got %d %s", w.Code, w.Body.String())
	}

	// 2. Create subscription with specific node IDs, expire_at, and custom_short_code
	createPayload := `{"name":"精选节点","description":"自选节点","filename":"picked","selected_node_ids":[` + strconv.FormatInt(hk.ID, 10) + `],"expire_at":"2028-01-01T00:00:00Z","custom_short_code":"vip01"}`
	w := doReq(http.MethodPost, "/api/admin/subscribe-files/create-aggregate", createPayload)
	if w.Code != http.StatusCreated {
		t.Fatalf("create-aggregate by node ids: %d %s", w.Code, w.Body.String())
	}
	var createdResp struct {
		File subscribeFileDTO `json:"file"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &createdResp); err != nil {
		t.Fatal(err)
	}
	f := createdResp.File
	if f.Name != "精选节点" || f.Filename != "picked.json" || f.AllNodes || f.CustomShortCode != "vip01" || f.ExpireAt == nil {
		t.Fatalf("unexpected created file: %+v", f)
	}
	if !reflect.DeepEqual(f.SelectedNodeIDs, []int64{hk.ID}) || len(f.SelectedTags) != 0 {
		t.Fatalf("unexpected node selection: ids=%v tags=%v", f.SelectedNodeIDs, f.SelectedTags)
	}

	// Duplicate custom_short_code should be rejected
	if w := doReq(http.MethodPost, "/api/admin/subscribe-files/create-aggregate", `{"name":"dup-code","all_nodes":true,"custom_short_code":"vip01"}`); w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for duplicate custom_short_code, got %d %s", w.Code, w.Body.String())
	}

	// 3. Edit subscription: switch from selected_node_ids to selected_tags, clear description and expire_at, update custom_short_code
	editPath := "/api/admin/subscribe-files/" + strconv.FormatInt(f.ID, 10)
	editPayload := `{"name":"日本专线","description":"","all_nodes":false,"selected_tags":["日本"],"selected_node_ids":[],"expire_at":"","custom_short_code":"jp01"}`
	w = doReq(http.MethodPut, editPath, editPayload)
	if w.Code != http.StatusOK {
		t.Fatalf("update to selected_tags: %d %s", w.Code, w.Body.String())
	}
	var updatedResp struct {
		File subscribeFileDTO `json:"file"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &updatedResp); err != nil {
		t.Fatal(err)
	}
	u := updatedResp.File
	if u.Name != "日本专线" || u.Description != "" || u.ExpireAt != nil || u.CustomShortCode != "jp01" || u.AllNodes {
		t.Fatalf("unexpected updated file: %+v", u)
	}
	if !reflect.DeepEqual(u.SelectedTags, []string{"日本"}) || len(u.SelectedNodeIDs) != 0 {
		t.Fatalf("unexpected updated selection: tags=%v ids=%v", u.SelectedTags, u.SelectedNodeIDs)
	}

	// 4. Edit subscription: switch to all_nodes=true
	w = doReq(http.MethodPut, editPath, `{"all_nodes":true}`)
	if w.Code != http.StatusOK {
		t.Fatalf("update to all_nodes: %d %s", w.Code, w.Body.String())
	}
	if err := json.Unmarshal(w.Body.Bytes(), &updatedResp); err != nil {
		t.Fatal(err)
	}
	if !updatedResp.File.AllNodes || len(updatedResp.File.SelectedTags) != 0 || len(updatedResp.File.SelectedNodeIDs) != 0 {
		t.Fatalf("expected all_nodes=true with cleared filters: %+v", updatedResp.File)
	}

	// 5. Edit subscription: switch back from all_nodes=true to specific node ID (jp)
	w = doReq(http.MethodPut, editPath, `{"all_nodes":false,"selected_node_ids":[`+strconv.FormatInt(jp.ID, 10)+`]}`)
	if w.Code != http.StatusOK {
		t.Fatalf("switch back from all_nodes: %d %s", w.Code, w.Body.String())
	}
	if err := json.Unmarshal(w.Body.Bytes(), &updatedResp); err != nil {
		t.Fatal(err)
	}
	if updatedResp.File.AllNodes || !reflect.DeepEqual(updatedResp.File.SelectedNodeIDs, []int64{jp.ID}) {
		t.Fatalf("expected all_nodes=false with jp node: %+v", updatedResp.File)
	}

	// 6. Delete subscription removes both DB record and physical file
	filePath := filepath.Join(storage.SubscribesDir(), updatedResp.File.Filename)
	if _, err := os.Stat(filePath); err != nil {
		t.Fatalf("expected subscribe file on disk before delete: %v", err)
	}
	w = doReq(http.MethodDelete, editPath, "")
	if w.Code != http.StatusOK {
		t.Fatalf("delete subscription: %d %s", w.Code, w.Body.String())
	}
	if _, err := os.Stat(filePath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected physical file removed after delete, got err=%v", err)
	}
	if _, err := repo.GetSubscribeFileByID(ctx, f.ID); !errors.Is(err, storage.ErrSubscribeFileNotFound) {
		t.Fatalf("expected ErrSubscribeFileNotFound after delete, got %v", err)
	}
}

func TestSubscribeFilesFilenameDefaultsAndRenames(t *testing.T) {
	t.Chdir(t.TempDir())
	repo := relayTestRepo(t)
	ctx := context.Background()

	if err := repo.CreateUser(ctx, "admin", "", "", "h", storage.RoleAdmin, ""); err != nil {
		t.Fatal(err)
	}
	mustNode(t, repo, storage.Node{
		Username: "admin", NodeName: "HK-01", Protocol: "shadowsocks", ParsedConfig: "{}", Enabled: true, Tags: []string{"香港"},
		SingboxConfig: `{"type":"shadowsocks","tag":"HK-01","server":"1.2.3.4","server_port":443,"method":"aes-128-gcm","password":"p"}`,
	})

	h := NewSubscribeFilesHandler(repo)
	doReq := func(method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r = r.WithContext(auth.ContextWithUsername(ctx, "admin"))
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}

	// Blank filename defaults to <name>.json
	w := doReq(http.MethodPost, "/api/admin/subscribe-files/create-aggregate", `{"name":"default-json","all_nodes":true}`)
	if w.Code != http.StatusCreated {
		t.Fatalf("blank filename create failed: %d %s", w.Code, w.Body.String())
	}
	var resp struct {
		File subscribeFileDTO `json:"file"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.File.Filename != "default-json.json" {
		t.Fatalf("expected default-json.json, got %q", resp.File.Filename)
	}

	// Same-name no-op rename ("default-json" -> "default-json.json") succeeds without error
	editJSONPath := "/api/admin/subscribe-files/" + strconv.FormatInt(resp.File.ID, 10)
	w = doReq(http.MethodPut, editJSONPath, `{"filename":"default-json"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("same-name no-op rename failed: %d %s", w.Code, w.Body.String())
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.File.Filename != "default-json.json" {
		t.Fatalf("expected default-json.json after no-op rename, got %q", resp.File.Filename)
	}

	// Extensionless rename on .json subscription keeps .json
	w = doReq(http.MethodPut, editJSONPath, `{"filename":"renamed-json"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("extensionless rename on json failed: %d %s", w.Code, w.Body.String())
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.File.Filename != "renamed-json.json" {
		t.Fatalf("expected renamed-json.json, got %q", resp.File.Filename)
	}
	if _, err := os.Stat(filepath.Join(storage.SubscribesDir(), "renamed-json.json")); err != nil {
		t.Fatalf("expected renamed-json.json on disk: %v", err)
	}

	// Explicit .yaml aggregate filename is preserved
	w = doReq(http.MethodPost, "/api/admin/subscribe-files/create-aggregate", `{"name":"legacy-yaml","filename":"legacy.yaml","all_nodes":true}`)
	if w.Code != http.StatusCreated {
		t.Fatalf("explicit yaml create failed: %d %s", w.Code, w.Body.String())
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.File.Filename != "legacy.yaml" {
		t.Fatalf("expected legacy.yaml, got %q", resp.File.Filename)
	}

	// Extensionless rename on .yaml subscription preserves .yaml
	editYAMLPath := "/api/admin/subscribe-files/" + strconv.FormatInt(resp.File.ID, 10)
	w = doReq(http.MethodPut, editYAMLPath, `{"filename":"legacy-v2"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("extensionless rename on yaml failed: %d %s", w.Code, w.Body.String())
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.File.Filename != "legacy-v2.yaml" {
		t.Fatalf("expected legacy-v2.yaml, got %q", resp.File.Filename)
	}
}

func TestSubscribeFilesModeAwarePreviewAndRawEditing(t *testing.T) {
	t.Chdir(t.TempDir())
	repo := relayTestRepo(t)
	ctx := context.Background()

	if err := repo.CreateUser(ctx, "admin", "", "", "h", storage.RoleAdmin, ""); err != nil {
		t.Fatal(err)
	}
	mustNode(t, repo, storage.Node{
		Username: "admin", NodeName: "HK-Live", Protocol: "shadowsocks", ParsedConfig: "{}", Enabled: true, Tags: []string{"香港"},
		SingboxConfig: `{"type":"shadowsocks","tag":"HK-Live","server":"1.2.3.4","server_port":443,"method":"aes-128-gcm","password":"p"}`,
	})

	h := NewSubscribeFilesHandler(repo)
	doReq := func(method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r = r.WithContext(auth.ContextWithUsername(ctx, "admin"))
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}

	// 1. Dynamic subscription: GET /content returns live generated content across formats without mutating disk
	w := doReq(http.MethodPost, "/api/admin/subscribe-files/create-aggregate", `{"name":"动态主力","filename":"dyn-main","all_nodes":true}`)
	if w.Code != http.StatusCreated {
		t.Fatalf("create dynamic sub failed: %d %s", w.Code, w.Body.String())
	}
	diskPath := filepath.Join(storage.SubscribesDir(), "dyn-main.json")
	staleMarker := `{"stale":"snapshot"}`
	if err := os.WriteFile(diskPath, []byte(staleMarker), 0644); err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		format       string
		wantFormat   string
		wantContains string
	}{
		{"sing-box", "sing-box", `"HK-Live"`},
		{"clash", "clash", "proxies:"},
		{"surge", "surge", "HK-Live"},
	} {
		w = doReq(http.MethodGet, "/api/admin/subscribe-files/dyn-main.json/content?format="+tc.format, "")
		if w.Code != http.StatusOK {
			t.Fatalf("GET live preview (%s) failed: %d %s", tc.format, w.Code, w.Body.String())
		}
		var contentResp struct {
			Content  string `json:"content"`
			Mode     string `json:"mode"`
			ReadOnly bool   `json:"read_only"`
			Format   string `json:"format"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &contentResp); err != nil {
			t.Fatal(err)
		}
		if contentResp.Mode != subscribeDeliveryModeDynamic || !contentResp.ReadOnly || contentResp.Format != tc.wantFormat {
			t.Fatalf("unexpected preview metadata for %s: %+v", tc.format, contentResp)
		}
		if !strings.Contains(contentResp.Content, tc.wantContains) {
			t.Fatalf("expected live preview (%s) to contain %q, got:\n%s", tc.format, tc.wantContains, contentResp.Content)
		}
		if strings.Contains(contentResp.Content, "stale") {
			t.Fatalf("expected live preview (%s) to ignore stale disk file", tc.format)
		}
	}

	// Disk file must remain untouched after live preview
	diskAfterPreview, err := os.ReadFile(diskPath)
	if err != nil {
		t.Fatal(err)
	}
	if string(diskAfterPreview) != staleMarker {
		t.Fatalf("live preview mutated disk file: got %q", string(diskAfterPreview))
	}

	// PUT /content on dynamic subscription returns HTTP 409 without modifying disk
	w = doReq(http.MethodPut, "/api/admin/subscribe-files/dyn-main.json/content", `{"content":"{\"outbounds\":[]}"}`)
	if w.Code != http.StatusConflict {
		t.Fatalf("expected 409 for PUT content on dynamic subscription, got %d %s", w.Code, w.Body.String())
	}
	diskAfterPut, err := os.ReadFile(diskPath)
	if err != nil {
		t.Fatal(err)
	}
	if string(diskAfterPut) != staleMarker {
		t.Fatalf("rejected PUT mutated disk file: got %q", string(diskAfterPut))
	}

	// 2. Raw-output subscription: non-JSON/YAML text edits succeed and custom extension renames preserve extension
	if err := os.MkdirAll(storage.SubscribesDir(), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(storage.SubscribesDir(), "custom.conf"), []byte("initial raw text"), 0644); err != nil {
		t.Fatal(err)
	}
	rawCreated, err := repo.CreateSubscribeFile(ctx, storage.SubscribeFile{
		Name:      "RawConf",
		Type:      storage.SubscribeTypeUpload,
		Filename:  "custom.conf",
		RawOutput: true,
	})
	if err != nil {
		t.Fatal(err)
	}

	// GET /content returns mode=raw, read_only=false
	w = doReq(http.MethodGet, "/api/admin/subscribe-files/custom.conf/content", "")
	if w.Code != http.StatusOK {
		t.Fatalf("GET raw content failed: %d %s", w.Code, w.Body.String())
	}
	var rawGetResp struct {
		Content   string `json:"content"`
		Mode      string `json:"mode"`
		ReadOnly  bool   `json:"read_only"`
		RawOutput bool   `json:"raw_output"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &rawGetResp); err != nil {
		t.Fatal(err)
	}
	if rawGetResp.Mode != subscribeDeliveryModeRaw || rawGetResp.ReadOnly || !rawGetResp.RawOutput || rawGetResp.Content != "initial raw text" {
		t.Fatalf("unexpected raw GET response: %+v", rawGetResp)
	}

	// PUT /content with plain non-JSON/non-YAML text succeeds
	rawPayload := "[General]\nloglevel = notify\n# not valid json or yaml: : : ["
	bodyBytes, _ := json.Marshal(map[string]string{"content": rawPayload})
	w = doReq(http.MethodPut, "/api/admin/subscribe-files/custom.conf/content", string(bodyBytes))
	if w.Code != http.StatusOK {
		t.Fatalf("PUT raw content failed: %d %s", w.Code, w.Body.String())
	}

	// Runtime subscription delivery serves the updated verbatim bytes
	subHandler := NewSubscriptionHandlerConcrete(repo, storage.SubscribesDir())
	subReq := httptest.NewRequest(http.MethodGet, "/api/singbox/subscribe?filename=custom.conf", nil)
	subReq = subReq.WithContext(auth.ContextWithUsername(ctx, "admin"))
	subRec := httptest.NewRecorder()
	subHandler.ServeHTTP(subRec, subReq)
	if subRec.Code != http.StatusOK || subRec.Body.String() != rawPayload {
		t.Fatalf("expected verbatim raw delivery %q, got %d %q", rawPayload, subRec.Code, subRec.Body.String())
	}

	// Rename raw_output custom.conf -> v2.conf preserves .conf extension
	rawEditPath := "/api/admin/subscribe-files/" + strconv.FormatInt(rawCreated.ID, 10)
	w = doReq(http.MethodPut, rawEditPath, `{"filename":"v2.conf"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("rename raw file failed: %d %s", w.Code, w.Body.String())
	}
	var rawUpdated struct {
		File subscribeFileDTO `json:"file"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &rawUpdated); err != nil {
		t.Fatal(err)
	}
	if rawUpdated.File.Filename != "v2.conf" {
		t.Fatalf("expected v2.conf, got %q", rawUpdated.File.Filename)
	}
	if _, err := os.Stat(filepath.Join(storage.SubscribesDir(), "v2.conf")); err != nil {
		t.Fatalf("expected v2.conf on disk: %v", err)
	}

	// Path traversal and control chars still rejected on raw_output rename
	for _, badName := range []string{"../evil.conf", "dir/v2.conf", "bad\x00.conf"} {
		badBody, _ := json.Marshal(map[string]string{"filename": badName})
		w = doReq(http.MethodPut, rawEditPath, string(badBody))
		if w.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for unsafe raw filename %q, got %d %s", badName, w.Code, w.Body.String())
		}
	}

	// Toggling raw_output off via PUT updates DB
	w = doReq(http.MethodPut, rawEditPath, `{"raw_output":false}`)
	if w.Code != http.StatusOK {
		t.Fatalf("toggle raw_output failed: %d %s", w.Code, w.Body.String())
	}
	if err := json.Unmarshal(w.Body.Bytes(), &rawUpdated); err != nil {
		t.Fatal(err)
	}
	if rawUpdated.File.RawOutput {
		t.Fatalf("expected raw_output=false after toggle")
	}
}

func TestSubscribeFilesTriStateTrafficLimitAndDeliveryHeader(t *testing.T) {
	t.Chdir(t.TempDir())
	repo := relayTestRepo(t)
	ctx := context.Background()

	if err := repo.CreateUser(ctx, "admin", "", "", "h", storage.RoleAdmin, ""); err != nil {
		t.Fatal(err)
	}
	mustNode(t, repo, storage.Node{
		Username: "admin", NodeName: "HK-Quota", Protocol: "shadowsocks", ParsedConfig: "{}", Enabled: true, Tags: []string{"香港"},
		SingboxConfig: `{"type":"shadowsocks","tag":"HK-Quota","server":"1.2.3.4","server_port":443,"method":"aes-128-gcm","password":"p"}`,
	})

	h := NewSubscribeFilesHandler(repo)
	doReq := func(method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r = r.WithContext(auth.ContextWithUsername(ctx, "admin"))
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}

	// Reject 0 and negative traffic_limit on create
	if w := doReq(http.MethodPost, "/api/admin/subscribe-files/create-aggregate", `{"name":"zero-quota","all_nodes":true,"traffic_limit":0}`); w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for traffic_limit=0, got %d %s", w.Code, w.Body.String())
	}
	if w := doReq(http.MethodPost, "/api/admin/subscribe-files/create-aggregate", `{"name":"neg-quota","all_nodes":true,"traffic_limit":-5}`); w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for traffic_limit=-5, got %d %s", w.Code, w.Body.String())
	}

	// Create with positive traffic_limit=500
	w := doReq(http.MethodPost, "/api/admin/subscribe-files/create-aggregate", `{"name":"限流订阅","filename":"quota-sub","all_nodes":true,"traffic_limit":500}`)
	if w.Code != http.StatusCreated {
		t.Fatalf("create with traffic_limit=500 failed: %d %s", w.Code, w.Body.String())
	}
	var resp struct {
		File subscribeFileDTO `json:"file"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.File.TrafficLimit == nil || *resp.File.TrafficLimit != 500 {
		t.Fatalf("expected traffic_limit=500, got %v", resp.File.TrafficLimit)
	}

	// Delivery emits subscription-userinfo with total=536870912000
	subHandler := NewSubscriptionHandlerConcrete(repo, storage.SubscribesDir())
	subReq := httptest.NewRequest(http.MethodGet, "/api/singbox/subscribe?filename=quota-sub.json", nil)
	subReq = subReq.WithContext(auth.ContextWithUsername(ctx, "admin"))
	subRec := httptest.NewRecorder()
	subHandler.ServeHTTP(subRec, subReq)
	if subRec.Code != http.StatusOK {
		t.Fatalf("delivery failed: %d %s", subRec.Code, subRec.Body.String())
	}
	if gotHeader := subRec.Header().Get("subscription-userinfo"); !strings.Contains(gotHeader, "total=536870912000") {
		t.Fatalf("expected total=536870912000 in subscription-userinfo, got %q", gotHeader)
	}

	// /api/subscriptions exposes traffic_limit
	listHandler := NewSubscriptionListHandler(repo)
	listReq := httptest.NewRequest(http.MethodGet, "/api/subscriptions", nil)
	listReq = listReq.WithContext(auth.ContextWithUsername(ctx, "admin"))
	listRec := httptest.NewRecorder()
	listHandler.ServeHTTP(listRec, listReq)
	if listRec.Code != http.StatusOK {
		t.Fatalf("GET /api/subscriptions failed: %d %s", listRec.Code, listRec.Body.String())
	}
	var listResp struct {
		Subscriptions []struct {
			Filename     string   `json:"filename"`
			TrafficLimit *float64 `json:"traffic_limit"`
		} `json:"subscriptions"`
	}
	if err := json.Unmarshal(listRec.Body.Bytes(), &listResp); err != nil {
		t.Fatal(err)
	}
	if len(listResp.Subscriptions) != 1 || listResp.Subscriptions[0].TrafficLimit == nil || *listResp.Subscriptions[0].TrafficLimit != 500 {
		t.Fatalf("expected /api/subscriptions to include traffic_limit=500, got %+v", listResp.Subscriptions)
	}

	editPath := "/api/admin/subscribe-files/" + strconv.FormatInt(resp.File.ID, 10)

	// Partial update omitting traffic_limit preserves 500
	w = doReq(http.MethodPut, editPath, `{"description":"updated desc"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("partial update failed: %d %s", w.Code, w.Body.String())
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.File.TrafficLimit == nil || *resp.File.TrafficLimit != 500 {
		t.Fatalf("expected omitted traffic_limit to preserve 500, got %v", resp.File.TrafficLimit)
	}

	// Reject 0 and negative on update
	if w := doReq(http.MethodPut, editPath, `{"traffic_limit":0}`); w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for update traffic_limit=0, got %d %s", w.Code, w.Body.String())
	}
	if w := doReq(http.MethodPut, editPath, `{"traffic_limit":-1}`); w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for update traffic_limit=-1, got %d %s", w.Code, w.Body.String())
	}

	// Explicit null clears traffic_limit to nil
	w = doReq(http.MethodPut, editPath, `{"traffic_limit":null}`)
	if w.Code != http.StatusOK {
		t.Fatalf("clear traffic_limit failed: %d %s", w.Code, w.Body.String())
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.File.TrafficLimit != nil {
		t.Fatalf("expected traffic_limit=nil after null clear, got %v", *resp.File.TrafficLimit)
	}

	// Delivery no longer emits subscription-userinfo when both traffic_limit and expire_at are nil
	subRec2 := httptest.NewRecorder()
	subHandler.ServeHTTP(subRec2, subReq)
	if subRec2.Code != http.StatusOK {
		t.Fatalf("delivery after clear failed: %d %s", subRec2.Code, subRec2.Body.String())
	}
	if gotHeader := subRec2.Header().Get("subscription-userinfo"); gotHeader != "" {
		t.Fatalf("expected empty subscription-userinfo after clearing traffic_limit, got %q", gotHeader)
	}
}
