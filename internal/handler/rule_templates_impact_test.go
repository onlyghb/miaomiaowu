package handler

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/storage"
)

func setupRuleTemplatesTestEnv(t *testing.T) (*storage.TrafficRepository, *RuleTemplatesHandler, string) {
	t.Helper()

	tmpDir := t.TempDir()
	origWD, err := os.Getwd()
	if err != nil {
		t.Fatalf("getwd: %v", err)
	}
	if err := os.Chdir(tmpDir); err != nil {
		t.Fatalf("chdir: %v", err)
	}
	t.Cleanup(func() {
		_ = os.Chdir(origWD)
	})

	if err := os.MkdirAll(storage.RuleTemplatesDir(), 0o755); err != nil {
		t.Fatalf("mkdir rule_templates: %v", err)
	}

	repo, err := storage.NewTrafficRepository(filepath.Join(tmpDir, "test.db"))
	if err != nil {
		t.Fatalf("new repo: %v", err)
	}
	t.Cleanup(func() {
		_ = repo.Close()
	})

	ctx := context.Background()
	if err := repo.CreateUser(ctx, "admin", "admin@example.com", "Admin", "hash", storage.RoleAdmin, ""); err != nil {
		t.Fatalf("create admin: %v", err)
	}
	if err := repo.CreateUser(ctx, "alice", "alice@example.com", "Alice", "hash", storage.RoleUser, ""); err != nil {
		t.Fatalf("create alice: %v", err)
	}

	h := NewRuleTemplatesHandler(repo)
	return repo, h, tmpDir
}

func withAuthUser(req *http.Request, username string) *http.Request {
	return req.WithContext(auth.ContextWithUsername(req.Context(), username))
}

func TestRuleTemplatesReferencesAndUsage(t *testing.T) {
	repo, h, _ := setupRuleTemplatesTestEnv(t)
	ctx := context.Background()

	if err := os.WriteFile(filepath.Join(storage.RuleTemplatesDir(), "prod.json"), []byte(`{"outbounds":[]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(storage.RuleTemplatesDir(), "unused.json"), []byte(`{"outbounds":[]}`), 0o644); err != nil {
		t.Fatal(err)
	}

	sub1, err := repo.CreateSubscribeFile(ctx, storage.SubscribeFile{
		Name:             "全节点主力",
		Type:             storage.SubscribeTypeCreate,
		Filename:         "prod_all.json",
		TemplateFilename: "prod.json",
		AllNodes:         true,
	})
	if err != nil {
		t.Fatal(err)
	}
	sub2, err := repo.CreateSubscribeFile(ctx, storage.SubscribeFile{
		Name:             "标签专线",
		Type:             storage.SubscribeTypeCreate,
		Filename:         "prod_tags.json",
		TemplateFilename: "prod.json",
		AllNodes:         false,
	})
	if err != nil {
		t.Fatal(err)
	}

	if err := repo.UpsertUserSettings(ctx, storage.UserSettings{
		Username:                       "alice",
		DefaultSingboxTemplateFilename: "prod.json",
	}); err != nil {
		t.Fatal(err)
	}

	// 1. GET /api/admin/rule-templates returns templates[] and additive usage map for admin.
	listReq := withAuthUser(httptest.NewRequest(http.MethodGet, "/api/admin/rule-templates", nil), "admin")
	listRec := httptest.NewRecorder()
	h.ServeHTTP(listRec, listReq)
	if listRec.Code != http.StatusOK {
		t.Fatalf("list status = %d, body = %s", listRec.Code, listRec.Body.String())
	}

	var listResp struct {
		Templates []string                                `json:"templates"`
		Usage     map[string]storage.TemplateUsageSummary `json:"usage"`
	}
	if err := json.Unmarshal(listRec.Body.Bytes(), &listResp); err != nil {
		t.Fatalf("decode list response: %v", err)
	}
	if len(listResp.Templates) != 2 {
		t.Fatalf("expected 2 templates, got %v", listResp.Templates)
	}
	if got := listResp.Usage["prod.json"]; got.SubscriptionCount != 2 || got.UserDefaultCount != 1 {
		t.Fatalf("unexpected usage for prod.json: %+v", got)
	}

	// 2. GET /api/admin/rule-templates/prod.json/references returns bound subscriptions and user_default_count.
	refReq := withAuthUser(httptest.NewRequest(http.MethodGet, "/api/admin/rule-templates/prod.json/references", nil), "admin")
	refRec := httptest.NewRecorder()
	h.ServeHTTP(refRec, refReq)
	if refRec.Code != http.StatusOK {
		t.Fatalf("references status = %d, body = %s", refRec.Code, refRec.Body.String())
	}

	var refs storage.TemplateReferences
	if err := json.Unmarshal(refRec.Body.Bytes(), &refs); err != nil {
		t.Fatalf("decode references: %v", err)
	}
	if refs.UserDefaultCount != 1 {
		t.Fatalf("expected user_default_count=1, got %d", refs.UserDefaultCount)
	}
	if len(refs.Subscriptions) != 2 {
		t.Fatalf("expected 2 referenced subscriptions, got %d", len(refs.Subscriptions))
	}
	foundAllNodes := false
	foundStandard := false
	for _, s := range refs.Subscriptions {
		if s.ID == sub1.ID && s.AllNodes {
			foundAllNodes = true
		}
		if s.ID == sub2.ID && !s.AllNodes {
			foundStandard = true
		}
	}
	if !foundAllNodes || !foundStandard {
		t.Fatalf("unexpected subscription refs: %+v", refs.Subscriptions)
	}

	// 3. Non-admin is forbidden from querying /references.
	nonAdminReq := withAuthUser(httptest.NewRequest(http.MethodGet, "/api/admin/rule-templates/prod.json/references", nil), "alice")
	nonAdminRec := httptest.NewRecorder()
	h.ServeHTTP(nonAdminRec, nonAdminReq)
	if nonAdminRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for non-admin references query, got %d", nonAdminRec.Code)
	}
}

func TestRuleTemplatesRenameCascadeAndRollback(t *testing.T) {
	repo, h, _ := setupRuleTemplatesTestEnv(t)
	ctx := context.Background()

	if err := os.WriteFile(filepath.Join(storage.RuleTemplatesDir(), "old.json"), []byte(`{"outbounds":[]}`), 0o644); err != nil {
		t.Fatal(err)
	}

	sub, err := repo.CreateSubscribeFile(ctx, storage.SubscribeFile{
		Name:             "绑定订阅",
		Type:             storage.SubscribeTypeCreate,
		Filename:         "bound.json",
		TemplateFilename: "old.json",
		AllNodes:         true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := repo.UpsertUserSettings(ctx, storage.UserSettings{
		Username:                       "alice",
		DefaultSingboxTemplateFilename: "old.json",
	}); err != nil {
		t.Fatal(err)
	}

	// Rename old.json -> new.json
	body := bytes.NewBufferString(`{"old_name":"old.json","new_name":"new.json"}`)
	req := withAuthUser(httptest.NewRequest(http.MethodPost, "/api/admin/rule-templates/rename", body), "admin")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("rename status = %d, body = %s", rec.Code, rec.Body.String())
	}

	if _, err := os.Stat(filepath.Join(storage.RuleTemplatesDir(), "new.json")); err != nil {
		t.Fatalf("expected new.json to exist: %v", err)
	}
	if _, err := os.Stat(filepath.Join(storage.RuleTemplatesDir(), "old.json")); !os.IsNotExist(err) {
		t.Fatalf("expected old.json to be gone")
	}

	updatedSub, err := repo.GetSubscribeFileByID(ctx, sub.ID)
	if err != nil {
		t.Fatal(err)
	}
	if updatedSub.TemplateFilename != "new.json" {
		t.Fatalf("expected subscribe_files.template_filename=new.json, got %q", updatedSub.TemplateFilename)
	}

	settings, err := repo.GetUserSettings(ctx, "alice")
	if err != nil {
		t.Fatal(err)
	}
	if settings.DefaultSingboxTemplateFilename != "new.json" {
		t.Fatalf("expected user_settings.default_singbox_template_filename=new.json, got %q", settings.DefaultSingboxTemplateFilename)
	}

	t.Run("rollback_on_db_error", func(t *testing.T) {
		// Trigger a DB error inside RenameTemplateReferences by dropping user_settings in a fresh env.
		_, h2, tmpDir2 := setupRuleTemplatesTestEnv(t)
		if err := os.WriteFile(filepath.Join(storage.RuleTemplatesDir(), "rb_old.json"), []byte(`{"outbounds":[]}`), 0o644); err != nil {
			t.Fatal(err)
		}
		rawDB, err := sql.Open("sqlite", filepath.Join(tmpDir2, "test.db"))
		if err != nil {
			t.Fatalf("open sqlite db: %v", err)
		}
		t.Cleanup(func() { _ = rawDB.Close() })
		if _, err := rawDB.Exec(`DROP TABLE user_settings`); err != nil {
			t.Fatalf("drop user_settings: %v", err)
		}

		rbBody := bytes.NewBufferString(`{"old_name":"rb_old.json","new_name":"rb_new.json"}`)
		rbReq := withAuthUser(httptest.NewRequest(http.MethodPost, "/api/admin/rule-templates/rename", rbBody), "admin")
		rbRec := httptest.NewRecorder()
		h2.ServeHTTP(rbRec, rbReq)
		if rbRec.Code != http.StatusInternalServerError {
			t.Fatalf("expected 500 on DB rename failure, got %d (%s)", rbRec.Code, rbRec.Body.String())
		}
		if _, err := os.Stat(filepath.Join(storage.RuleTemplatesDir(), "rb_old.json")); err != nil {
			t.Fatalf("expected rb_old.json to be restored after rollback: %v", err)
		}
		if _, err := os.Stat(filepath.Join(storage.RuleTemplatesDir(), "rb_new.json")); !os.IsNotExist(err) {
			t.Fatalf("expected rb_new.json to not exist after rollback")
		}
	})
}

func TestRuleTemplatesDeleteClearBindings(t *testing.T) {
	repo, h, _ := setupRuleTemplatesTestEnv(t)
	ctx := context.Background()

	if err := os.WriteFile(filepath.Join(storage.RuleTemplatesDir(), "keep_compat.json"), []byte(`{"outbounds":[]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(storage.RuleTemplatesDir(), "clear_me.json"), []byte(`{"outbounds":[]}`), 0o644); err != nil {
		t.Fatal(err)
	}

	subKeep, err := repo.CreateSubscribeFile(ctx, storage.SubscribeFile{
		Name:             "compat-sub",
		Type:             storage.SubscribeTypeCreate,
		Filename:         "compat.json",
		TemplateFilename: "keep_compat.json",
	})
	if err != nil {
		t.Fatal(err)
	}
	subClear, err := repo.CreateSubscribeFile(ctx, storage.SubscribeFile{
		Name:             "clear-sub",
		Type:             storage.SubscribeTypeCreate,
		Filename:         "clear.json",
		TemplateFilename: "clear_me.json",
		AllNodes:         true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := repo.UpsertUserSettings(ctx, storage.UserSettings{
		Username:                       "alice",
		DefaultSingboxTemplateFilename: "clear_me.json",
	}); err != nil {
		t.Fatal(err)
	}

	// Default DELETE without clear_bindings preserves existing behavior (deletes file only).
	delCompatReq := withAuthUser(httptest.NewRequest(http.MethodDelete, "/api/admin/rule-templates/keep_compat.json", nil), "admin")
	delCompatRec := httptest.NewRecorder()
	h.ServeHTTP(delCompatRec, delCompatReq)
	if delCompatRec.Code != http.StatusOK {
		t.Fatalf("default delete status = %d, body = %s", delCompatRec.Code, delCompatRec.Body.String())
	}
	gotKeep, err := repo.GetSubscribeFileByID(ctx, subKeep.ID)
	if err != nil {
		t.Fatal(err)
	}
	if gotKeep.TemplateFilename != "keep_compat.json" {
		t.Fatalf("default delete should preserve binding for backwards compatibility, got %q", gotKeep.TemplateFilename)
	}

	// DELETE with ?clear_bindings=true clears subscribe_files and user_settings before removing file.
	delClearReq := withAuthUser(httptest.NewRequest(http.MethodDelete, "/api/admin/rule-templates/clear_me.json?clear_bindings=true", nil), "admin")
	delClearRec := httptest.NewRecorder()
	h.ServeHTTP(delClearRec, delClearReq)
	if delClearRec.Code != http.StatusOK {
		t.Fatalf("clear_bindings delete status = %d, body = %s", delClearRec.Code, delClearRec.Body.String())
	}

	if _, err := os.Stat(filepath.Join(storage.RuleTemplatesDir(), "clear_me.json")); !os.IsNotExist(err) {
		t.Fatalf("expected clear_me.json to be deleted")
	}
	gotClear, err := repo.GetSubscribeFileByID(ctx, subClear.ID)
	if err != nil {
		t.Fatal(err)
	}
	if gotClear.TemplateFilename != "" {
		t.Fatalf("expected subscribe_files.template_filename cleared to empty string, got %q", gotClear.TemplateFilename)
	}
	aliceSettings, err := repo.GetUserSettings(ctx, "alice")
	if err != nil {
		t.Fatal(err)
	}
	if aliceSettings.DefaultSingboxTemplateFilename != "" {
		t.Fatalf("expected user_settings.default_singbox_template_filename cleared, got %q", aliceSettings.DefaultSingboxTemplateFilename)
	}
}
