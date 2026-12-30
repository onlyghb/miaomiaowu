package handler

import (
	"context"
	"encoding/json"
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
	if f.Name != "精选节点" || f.Filename != "picked.yaml" || f.AllNodes || f.CustomShortCode != "vip01" || f.ExpireAt == nil {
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
	filePath := filepath.Join("subscribes", updatedResp.File.Filename)
	if _, err := os.Stat(filePath); err != nil {
		t.Fatalf("expected subscribe file on disk before delete: %v", err)
	}
	w = doReq(http.MethodDelete, editPath, "")
	if w.Code != http.StatusOK {
		t.Fatalf("delete subscription: %d %s", w.Code, w.Body.String())
	}
	if _, err := os.Stat(filePath); !os.IsNotExist(err) {
		t.Fatalf("expected physical file removed after delete, got err=%v", err)
	}
	if _, err := repo.GetSubscribeFileByID(ctx, f.ID); err != storage.ErrSubscribeFileNotFound {
		t.Fatalf("expected ErrSubscribeFileNotFound after delete, got %v", err)
	}
}
