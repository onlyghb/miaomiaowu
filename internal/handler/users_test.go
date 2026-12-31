package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/storage"
)

func execHandlerRequest(t *testing.T, h http.Handler, method, path, body, authedUser string) *httptest.ResponseRecorder {
	t.Helper()
	var req *http.Request
	if body != "" {
		req = httptest.NewRequest(method, path, strings.NewReader(body))
	} else {
		req = httptest.NewRequest(method, path, nil)
	}
	if authedUser != "" {
		req = req.WithContext(auth.ContextWithUsername(context.Background(), authedUser))
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func decodeErrorBody(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	var body map[string]string
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("unmarshal error body %q: %v", rec.Body.String(), err)
	}
	return body["error"]
}

func seedAdminAndUser(t *testing.T, repo *storage.TrafficRepository) {
	t.Helper()
	ctx := context.Background()
	if err := repo.CreateUser(ctx, "admin", "admin@example.com", "Admin", "hash", storage.RoleAdmin, ""); err != nil {
		t.Fatalf("create admin: %v", err)
	}
	if err := repo.CreateUser(ctx, "alice", "alice@example.com", "Alice", "hash", storage.RoleUser, ""); err != nil {
		t.Fatalf("create alice: %v", err)
	}
}

func TestUserStatusHandler(t *testing.T) {
	repo := relayTestRepo(t)
	seedAdminAndUser(t, repo)
	store := auth.NewTokenStore(time.Hour)
	h := NewUserStatusHandler(repo, store)

	// Method not allowed
	rec := execHandlerRequest(t, h, http.MethodGet, "/api/admin/users/status", "", "")
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET status=%d, want 405", rec.Code)
	}

	// Invalid JSON
	rec = execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/status", "{bad", "")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad JSON status=%d, want 400", rec.Code)
	}

	// Blank username
	rec = execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/status", `{"username":"  ","is_active":false}`, "")
	if rec.Code != http.StatusBadRequest || decodeErrorBody(t, rec) != "username is required" {
		t.Fatalf("blank username status=%d body=%s", rec.Code, rec.Body.String())
	}

	// User not found
	rec = execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/status", `{"username":"ghost","is_active":false}`, "")
	if rec.Code != http.StatusNotFound || decodeErrorBody(t, rec) != "user not found" {
		t.Fatalf("not found status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Admin protection
	rec = execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/status", `{"username":"admin","is_active":false}`, "")
	if rec.Code != http.StatusBadRequest || decodeErrorBody(t, rec) != "不能修改管理员状态" {
		t.Fatalf("admin protection status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Disabling user revokes sessions in TokenStore and DB
	tok, exp, err := store.IssueWithTTL("alice", time.Hour)
	if err != nil {
		t.Fatalf("IssueWithTTL: %v", err)
	}
	if err := repo.CreateSession(context.Background(), tok, "alice", exp); err != nil {
		t.Fatalf("CreateSession: %v", err)
	}

	rec = execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/status", `{"username":" alice ","is_active":false}`, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("disable alice status=%d body=%s", rec.Code, rec.Body.String())
	}
	if _, ok := store.Lookup(tok); ok {
		t.Errorf("expected alice token to be revoked in TokenStore")
	}
	u, err := repo.GetUser(context.Background(), "alice")
	if err != nil || u.IsActive {
		t.Errorf("expected alice inactive, got active=%v err=%v", u.IsActive, err)
	}

	// Re-enabling with nil TokenStore succeeds without panic
	hNilStore := NewUserStatusHandler(repo, nil)
	rec = execHandlerRequest(t, hNilStore, http.MethodPost, "/api/admin/users/status", `{"username":"alice","is_active":true}`, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("enable alice with nil store status=%d body=%s", rec.Code, rec.Body.String())
	}
	// Disabling with nil TokenStore succeeds without panic
	rec = execHandlerRequest(t, hNilStore, http.MethodPost, "/api/admin/users/status", `{"username":"alice","is_active":false}`, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("disable alice with nil store status=%d body=%s", rec.Code, rec.Body.String())
	}
}

func TestUserResetPasswordHandler(t *testing.T) {
	repo := relayTestRepo(t)
	seedAdminAndUser(t, repo)
	h := NewUserResetPasswordHandler(repo)

	if rec := execHandlerRequest(t, h, http.MethodGet, "/api/admin/users/reset-password", "", ""); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET status=%d, want 405", rec.Code)
	}
	if rec := execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/reset-password", "{", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad JSON status=%d, want 400", rec.Code)
	}
	if rec := execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/reset-password", `{"username":""}`, ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("blank username status=%d, want 400", rec.Code)
	}
	if rec := execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/reset-password", `{"username":"nobody"}`, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("not found status=%d, want 404", rec.Code)
	}

	// Admin protection
	rec := execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/reset-password", `{"username":"admin","new_password":"secret"}`, "")
	if rec.Code != http.StatusBadRequest || decodeErrorBody(t, rec) != "不能重置管理员密码" {
		t.Fatalf("admin protection status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Explicit password
	rec = execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/reset-password", `{"username":"alice","new_password":" NewPass123 "}`, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("explicit reset status=%d body=%s", rec.Code, rec.Body.String())
	}
	var resp userResetResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal reset response: %v", err)
	}
	if resp.Username != "alice" || resp.Password != "NewPass123" {
		t.Fatalf("unexpected reset response: %+v", resp)
	}
	u, err := repo.GetUser(context.Background(), "alice")
	if err != nil {
		t.Fatalf("GetUser: %v", err)
	}
	if err := bcrypt.CompareHashAndPassword([]byte(u.PasswordHash), []byte("NewPass123")); err != nil {
		t.Errorf("stored bcrypt hash does not match explicit password: %v", err)
	}

	// Blank password generates 12-char random password
	rec = execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/reset-password", `{"username":"alice","new_password":"   "}`, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("blank reset status=%d body=%s", rec.Code, rec.Body.String())
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal blank reset response: %v", err)
	}
	if len(resp.Password) != 12 {
		t.Fatalf("expected 12-char generated password, got %q", resp.Password)
	}
	u, err = repo.GetUser(context.Background(), "alice")
	if err != nil {
		t.Fatalf("GetUser: %v", err)
	}
	if err := bcrypt.CompareHashAndPassword([]byte(u.PasswordHash), []byte(resp.Password)); err != nil {
		t.Errorf("stored bcrypt hash does not match generated password: %v", err)
	}
}

func TestUserCreateHandler(t *testing.T) {
	repo := relayTestRepo(t)
	h := NewUserCreateHandler(repo)

	if rec := execHandlerRequest(t, h, http.MethodGet, "/api/admin/users/create", "", ""); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET status=%d, want 405", rec.Code)
	}
	if rec := execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/create", "{bad", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad JSON status=%d, want 400", rec.Code)
	}
	if rec := execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/create", `{"username":" "}`, ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("blank username status=%d, want 400", rec.Code)
	}

	// Create user with blank password and blank nickname
	rec := execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/create", `{"username":" charlie ","email":" c@example.com ","remark":" vip "}`, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("create charlie status=%d body=%s", rec.Code, rec.Body.String())
	}
	var resp userCreateResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("unmarshal create response: %v", err)
	}
	if resp.Username != "charlie" || resp.Nickname != "charlie" || resp.Email != "c@example.com" || resp.Role != storage.RoleUser {
		t.Fatalf("unexpected create response: %+v", resp)
	}
	if len(resp.Password) != 12 {
		t.Fatalf("expected 12-char generated password, got %q", resp.Password)
	}
	u, err := repo.GetUser(context.Background(), "charlie")
	if err != nil {
		t.Fatalf("GetUser charlie: %v", err)
	}
	if err := bcrypt.CompareHashAndPassword([]byte(u.PasswordHash), []byte(resp.Password)); err != nil {
		t.Errorf("stored hash does not match generated password: %v", err)
	}

	// Duplicate user returns 409
	rec = execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/create", `{"username":"charlie","password":"pw"}`, "")
	if rec.Code != http.StatusConflict || decodeErrorBody(t, rec) != "用户已存在" {
		t.Fatalf("duplicate create status=%d body=%s", rec.Code, rec.Body.String())
	}
}

func TestUserDeleteHandler(t *testing.T) {
	repo := relayTestRepo(t)
	seedAdminAndUser(t, repo)
	store := auth.NewTokenStore(time.Hour)
	h := NewUserDeleteHandler(repo, store)

	if rec := execHandlerRequest(t, h, http.MethodGet, "/api/admin/users/delete", "", ""); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET status=%d, want 405", rec.Code)
	}
	if rec := execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/delete", "{", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad JSON status=%d, want 400", rec.Code)
	}
	if rec := execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/delete", `{"username":""}`, ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("blank username status=%d, want 400", rec.Code)
	}
	if rec := execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/delete", `{"username":"ghost"}`, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("not found status=%d, want 404", rec.Code)
	}

	// Admin protection
	rec := execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/delete", `{"username":"admin"}`, "")
	if rec.Code != http.StatusBadRequest || decodeErrorBody(t, rec) != "不能删除管理员账号" {
		t.Fatalf("admin protection status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Delete regular user revokes sessions
	tok, exp, err := store.IssueWithTTL("alice", time.Hour)
	if err != nil {
		t.Fatalf("IssueWithTTL: %v", err)
	}
	if err := repo.CreateSession(context.Background(), tok, "alice", exp); err != nil {
		t.Fatalf("CreateSession: %v", err)
	}
	rec = execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/delete", `{"username":"alice"}`, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("delete alice status=%d body=%s", rec.Code, rec.Body.String())
	}
	if _, ok := store.Lookup(tok); ok {
		t.Errorf("expected alice token revoked after delete")
	}
	if _, err := repo.GetUser(context.Background(), "alice"); err == nil {
		t.Errorf("expected alice deleted from DB")
	}

	// Nil TokenStore safety
	if err := repo.CreateUser(context.Background(), "bob", "", "", "hash", storage.RoleUser, ""); err != nil {
		t.Fatalf("create bob: %v", err)
	}
	hNilStore := NewUserDeleteHandler(repo, nil)
	rec = execHandlerRequest(t, hNilStore, http.MethodPost, "/api/admin/users/delete", `{"username":"bob"}`, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("delete bob with nil store status=%d body=%s", rec.Code, rec.Body.String())
	}
}

func TestUserRemarkHandler(t *testing.T) {
	repo := relayTestRepo(t)
	seedAdminAndUser(t, repo)
	h := NewUserRemarkHandler(repo)

	if rec := execHandlerRequest(t, h, http.MethodGet, "/api/admin/users/remark", "", ""); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET status=%d, want 405", rec.Code)
	}
	if rec := execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/remark", "{", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad JSON status=%d, want 400", rec.Code)
	}
	if rec := execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/remark", `{"username":""}`, ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("blank username status=%d, want 400", rec.Code)
	}

	rec := execHandlerRequest(t, h, http.MethodPost, "/api/admin/users/remark", `{"username":"alice","remark":"VIP user"}`, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("remark update status=%d body=%s", rec.Code, rec.Body.String())
	}
	users, err := repo.ListUsers(context.Background(), 100)
	if err != nil {
		t.Fatalf("ListUsers: %v", err)
	}
	foundRemark := ""
	for _, u := range users {
		if u.Username == "alice" {
			foundRemark = u.Remark
			break
		}
	}
	if foundRemark != "VIP user" {
		t.Fatalf("expected remark 'VIP user', got %q", foundRemark)
	}
}

func TestUserCustomShortCodeHandlerAndSelfHandler(t *testing.T) {
	repo := relayTestRepo(t)
	seedAdminAndUser(t, repo)

	// Set up SilentModeManager to verify cache invalidation.
	prevMgr := globalSilentModeManager
	mgr := NewSilentModeManager(repo, nil)
	t.Cleanup(func() { globalSilentModeManager = prevMgr })

	adminHandler := NewUserCustomShortCodeHandler(repo)
	selfHandler := NewUserCustomShortCodeSelfHandler(repo)

	// Admin handler basic validation
	if rec := execHandlerRequest(t, adminHandler, http.MethodGet, "/api/admin/users/custom-short-code", "", ""); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("admin GET status=%d, want 405", rec.Code)
	}
	if rec := execHandlerRequest(t, adminHandler, http.MethodPost, "/api/admin/users/custom-short-code", "{", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("admin bad JSON status=%d, want 400", rec.Code)
	}
	if rec := execHandlerRequest(t, adminHandler, http.MethodPost, "/api/admin/users/custom-short-code", `{"username":""}`, ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("admin blank username status=%d, want 400", rec.Code)
	}

	// Non-alphanumeric rejected
	rec := execHandlerRequest(t, adminHandler, http.MethodPost, "/api/admin/users/custom-short-code", `{"username":"alice","custom_short_code":"bad_code!"}`, "")
	if rec.Code != http.StatusBadRequest || decodeErrorBody(t, rec) != "自定义连接只能包含字母和数字" {
		t.Fatalf("invalid code status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Valid update sets code and invalidates SilentModeManager cache
	mgr.shortLinkSetMu.Lock()
	mgr.shortLinkSetTime = time.Now()
	mgr.shortLinkSetMu.Unlock()

	rec = execHandlerRequest(t, adminHandler, http.MethodPost, "/api/admin/users/custom-short-code", `{"username":"alice","custom_short_code":" Alice01 "}`, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("valid update status=%d body=%s", rec.Code, rec.Body.String())
	}
	mgr.shortLinkSetMu.RLock()
	invalidated := mgr.shortLinkSetTime.IsZero()
	mgr.shortLinkSetMu.RUnlock()
	if !invalidated {
		t.Errorf("expected SilentModeManager short link cache to be invalidated")
	}

	// Conflict with another user's code returns 409
	rec = execHandlerRequest(t, adminHandler, http.MethodPost, "/api/admin/users/custom-short-code", `{"username":"admin","custom_short_code":"Alice01"}`, "")
	if rec.Code != http.StatusConflict || decodeErrorBody(t, rec) != "该自定义连接已被其他用户使用" {
		t.Fatalf("conflict status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Self handler: unauthenticated -> 401
	if rec := execHandlerRequest(t, selfHandler, http.MethodGet, "/api/user/custom-short-code", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("self unauthed status=%d, want 401", rec.Code)
	}

	// Self handler: non-admin -> 403
	rec = execHandlerRequest(t, selfHandler, http.MethodGet, "/api/user/custom-short-code", "", "alice")
	if rec.Code != http.StatusForbidden || decodeErrorBody(t, rec) != "该功能未开放" {
		t.Fatalf("self non-admin status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Self handler: admin GET
	rec = execHandlerRequest(t, selfHandler, http.MethodGet, "/api/user/custom-short-code", "", "admin")
	if rec.Code != http.StatusOK {
		t.Fatalf("self admin GET status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Self handler: admin POST conflict
	rec = execHandlerRequest(t, selfHandler, http.MethodPost, "/api/user/custom-short-code", `{"custom_short_code":"Alice01"}`, "admin")
	if rec.Code != http.StatusConflict || decodeErrorBody(t, rec) != "该自定义连接已被其他用户使用" {
		t.Fatalf("self conflict status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Self handler: admin POST valid + cache invalidation
	mgr.shortLinkSetMu.Lock()
	mgr.shortLinkSetTime = time.Now()
	mgr.shortLinkSetMu.Unlock()

	rec = execHandlerRequest(t, selfHandler, http.MethodPost, "/api/user/custom-short-code", `{"custom_short_code":"Admin99"}`, "admin")
	if rec.Code != http.StatusOK {
		t.Fatalf("self valid POST status=%d body=%s", rec.Code, rec.Body.String())
	}
	mgr.shortLinkSetMu.RLock()
	invalidated = mgr.shortLinkSetTime.IsZero()
	mgr.shortLinkSetMu.RUnlock()
	if !invalidated {
		t.Errorf("expected SilentModeManager cache invalidated on self POST")
	}

	// Self handler: admin GET reflects updated code
	rec = execHandlerRequest(t, selfHandler, http.MethodGet, "/api/user/custom-short-code", "", "admin")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"custom_short_code":"Admin99"`) {
		t.Fatalf("self GET after update status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Self handler: unsupported method -> 405
	if rec := execHandlerRequest(t, selfHandler, http.MethodDelete, "/api/user/custom-short-code", "", "admin"); rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("self DELETE status=%d, want 405", rec.Code)
	}

	// Clearing custom short code succeeds
	rec = execHandlerRequest(t, adminHandler, http.MethodPost, "/api/admin/users/custom-short-code", `{"username":"alice","custom_short_code":""}`, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("clear code status=%d body=%s", rec.Code, rec.Body.String())
	}
	if code, err := repo.GetUserCustomShortCode(context.Background(), "alice"); err != nil || code != "" {
		t.Fatalf("expected cleared short code, got %q (err=%v)", code, err)
	}
}
