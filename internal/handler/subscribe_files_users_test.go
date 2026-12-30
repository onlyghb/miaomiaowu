package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/storage"
)

func TestSubscribeFilesSetSubscriptionUsers(t *testing.T) {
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
		{"charlie", storage.RoleUser},
	} {
		if err := repo.CreateUser(ctx, u.name, "", "", "hash", u.role, ""); err != nil {
			t.Fatalf("create user %s: %v", u.name, err)
		}
	}

	// Ensure tokens/short codes exist for admin and alice (bob intentionally has no token row yet)
	if _, err := repo.GetOrCreateUserToken(ctx, "admin"); err != nil {
		t.Fatalf("token admin: %v", err)
	}
	if _, err := repo.GetOrCreateUserToken(ctx, "alice"); err != nil {
		t.Fatalf("token alice: %v", err)
	}
	if err := repo.UpdateUserCustomShortCode(ctx, "alice", "alc02"); err != nil {
		t.Fatalf("custom short code alice: %v", err)
	}

	sub, err := repo.CreateSubscribeFile(ctx, storage.SubscribeFile{
		Name:     "主力订阅",
		Type:     storage.SubscribeTypeCreate,
		Filename: "main.yaml",
		AllNodes: true,
	})
	if err != nil {
		t.Fatalf("create subscribe file: %v", err)
	}

	h := NewSubscribeFilesHandler(repo)
	doReq := func(method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r = r.WithContext(auth.ContextWithUsername(ctx, "admin"))
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}

	subUsersPath := "/api/admin/subscribe-files/" + strconv.FormatInt(sub.ID, 10) + "/users"

	// 1. Invalid ID -> 400
	for _, badID := range []string{"abc", "0", "-5"} {
		w := doReq(http.MethodPut, "/api/admin/subscribe-files/"+badID+"/users", `{"usernames":["alice"]}`)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for id=%q, got %d %s", badID, w.Code, w.Body.String())
		}
	}

	// 2. Malformed JSON -> 400
	if w := doReq(http.MethodPut, subUsersPath, `{not-json`); w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for malformed JSON, got %d %s", w.Code, w.Body.String())
	}

	// 3. Missing subscription -> 404
	if w := doReq(http.MethodPut, "/api/admin/subscribe-files/99999/users", `{"usernames":["alice"]}`); w.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for missing subscription, got %d %s", w.Code, w.Body.String())
	}

	// 4. Success with valid users (including one without user_tokens row) + unknown & duplicate usernames
	w := doReq(http.MethodPut, subUsersPath, `{"usernames":["alice","bob","alice","ghost_user","  ","admin"]}`)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 on PUT users, got %d %s", w.Code, w.Body.String())
	}

	var putResp struct {
		Users []storage.UserShortCodeInfo `json:"users"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &putResp); err != nil {
		t.Fatalf("unmarshal put response: %v", err)
	}
	gotNames := make([]string, 0, len(putResp.Users))
	for _, u := range putResp.Users {
		gotNames = append(gotNames, u.Username)
		if u.Username == "alice" && u.CustomUserShortCode != "alc02" {
			t.Fatalf("expected alice custom_user_short_code=alc02, got %+v", u)
		}
	}
	if !reflect.DeepEqual(gotNames, []string{"admin", "alice", "bob"}) {
		t.Fatalf("expected [admin alice bob], got %v", gotNames)
	}

	// Verify GET returns the exact same users
	w = doReq(http.MethodGet, subUsersPath, "")
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 on GET users, got %d %s", w.Code, w.Body.String())
	}
	var getResp struct {
		Users []storage.UserShortCodeInfo `json:"users"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &getResp); err != nil {
		t.Fatalf("unmarshal get response: %v", err)
	}
	if !reflect.DeepEqual(getResp.Users, putResp.Users) {
		t.Fatalf("GET mismatch with PUT: get=%+v put=%+v", getResp.Users, putResp.Users)
	}

	// 5. Replace assignment (remove admin & bob, add charlie)
	w = doReq(http.MethodPut, subUsersPath, `{"usernames":["charlie","alice"]}`)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 on replace PUT, got %d %s", w.Code, w.Body.String())
	}
	putResp.Users = nil
	if err := json.Unmarshal(w.Body.Bytes(), &putResp); err != nil {
		t.Fatalf("unmarshal replace response: %v", err)
	}
	gotNames = gotNames[:0]
	for _, u := range putResp.Users {
		gotNames = append(gotNames, u.Username)
	}
	if !reflect.DeepEqual(gotNames, []string{"alice", "charlie"}) {
		t.Fatalf("expected [alice charlie], got %v", gotNames)
	}

	// 6. Empty assignment clears all users and returns []
	w = doReq(http.MethodPut, subUsersPath, `{"usernames":[]}`)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200 on empty PUT, got %d %s", w.Code, w.Body.String())
	}
	if !strings.Contains(w.Body.String(), `"users":[]`) {
		t.Fatalf("expected empty users array in response, got %s", w.Body.String())
	}
	assignedAfterClear, err := repo.GetUsersBySubscriptionID(ctx, sub.ID)
	if err != nil {
		t.Fatalf("GetUsersBySubscriptionID after clear: %v", err)
	}
	if len(assignedAfterClear) != 0 {
		t.Fatalf("expected 0 users after clear, got %+v", assignedAfterClear)
	}
}
