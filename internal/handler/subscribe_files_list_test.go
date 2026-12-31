package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/storage"
)

func TestSubscribeFilesListScoping(t *testing.T) {
	t.Chdir(t.TempDir())
	repo := relayTestRepo(t)
	ctx := context.Background()

	for _, u := range []struct {
		name string
		role string
	}{
		{"admin", storage.RoleAdmin},
		{"alice", storage.RoleUser},
		{"bob", storage.RoleUser},
	} {
		if err := repo.CreateUser(ctx, u.name, "", "", "hash", u.role, ""); err != nil {
			t.Fatalf("create user %s: %v", u.name, err)
		}
	}

	sub1, err := repo.CreateSubscribeFile(ctx, storage.SubscribeFile{
		Name:     "Alpha",
		Type:     storage.SubscribeTypeCreate,
		Filename: "alpha.yaml",
		AllNodes: true,
	})
	if err != nil {
		t.Fatalf("create sub1: %v", err)
	}
	sub2, err := repo.CreateSubscribeFile(ctx, storage.SubscribeFile{
		Name:     "Beta",
		Type:     storage.SubscribeTypeCreate,
		Filename: "beta.yaml",
		AllNodes: true,
	})
	if err != nil {
		t.Fatalf("create sub2: %v", err)
	}

	// Assign only sub1 to alice; bob has no assigned subscriptions.
	if err := repo.SetUserSubscriptions(ctx, "alice", []int64{sub1.ID}); err != nil {
		t.Fatalf("assign sub1 to alice: %v", err)
	}

	h := NewSubscribeFilesListHandler(repo)

	doReq := func(method string, username string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, "/api/subscribe-files", nil)
		if username != "" {
			req = req.WithContext(auth.ContextWithUsername(ctx, username))
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	t.Run("method_not_allowed", func(t *testing.T) {
		rec := doReq(http.MethodPost, "admin")
		if rec.Code != http.StatusMethodNotAllowed {
			t.Fatalf("expected 405, got %d: %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("missing_username_in_context", func(t *testing.T) {
		rec := doReq(http.MethodGet, "")
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("expected 401 when username missing, got %d: %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("deleted_or_unknown_user", func(t *testing.T) {
		rec := doReq(http.MethodGet, "deleted_user")
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("expected 401 for unknown/deleted user, got %d: %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("admin_sees_all_files", func(t *testing.T) {
		rec := doReq(http.MethodGet, "admin")
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200 for admin, got %d: %s", rec.Code, rec.Body.String())
		}
		var resp struct {
			Files []subscribeFileDTO `json:"files"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("unmarshal admin response: %v", err)
		}
		gotIDs := make([]int64, 0, len(resp.Files))
		for _, f := range resp.Files {
			gotIDs = append(gotIDs, f.ID)
		}
		if len(gotIDs) != 2 || !containsID(gotIDs, sub1.ID) || !containsID(gotIDs, sub2.ID) {
			t.Fatalf("expected admin to see both subscriptions (%d, %d), got %v", sub1.ID, sub2.ID, gotIDs)
		}
	})

	t.Run("non_admin_assigned_sees_only_assigned_files", func(t *testing.T) {
		rec := doReq(http.MethodGet, "alice")
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200 for alice, got %d: %s", rec.Code, rec.Body.String())
		}
		var resp struct {
			Files []subscribeFileDTO `json:"files"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("unmarshal alice response: %v", err)
		}
		gotIDs := make([]int64, 0, len(resp.Files))
		for _, f := range resp.Files {
			gotIDs = append(gotIDs, f.ID)
		}
		if !reflect.DeepEqual(gotIDs, []int64{sub1.ID}) {
			t.Fatalf("expected alice to see only [%d], got %v", sub1.ID, gotIDs)
		}
	})

	t.Run("non_admin_unassigned_sees_empty_array_not_null", func(t *testing.T) {
		rec := doReq(http.MethodGet, "bob")
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200 for bob, got %d: %s", rec.Code, rec.Body.String())
		}
		body := strings.TrimSpace(rec.Body.String())
		if strings.Contains(body, `"files":null`) {
			t.Fatalf("expected empty JSON array [], got null: %s", body)
		}
		var resp struct {
			Files []subscribeFileDTO `json:"files"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("unmarshal bob response: %v", err)
		}
		if resp.Files == nil || len(resp.Files) != 0 {
			t.Fatalf("expected non-nil empty slice for bob, got %#v", resp.Files)
		}
	})
}

func containsID(ids []int64, target int64) bool {
	for _, id := range ids {
		if id == target {
			return true
		}
	}
	return false
}
