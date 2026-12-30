package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/storage"
	"miaomiaowu/internal/validator"
)

func TestSingboxSubscribeEndpoint(t *testing.T) {
	t.Chdir(t.TempDir())
	repo := relayTestRepo(t)
	ctx := context.Background()

	if err := repo.CreateUser(ctx, "admin", "", "", "hash", storage.RoleAdmin, ""); err != nil {
		t.Fatal(err)
	}
	token, err := repo.GetOrCreateUserToken(ctx, "admin")
	if err != nil {
		t.Fatal(err)
	}

	n1 := mustNode(t, repo, storage.Node{
		Username:      "admin",
		NodeName:      "SS-Beta",
		Protocol:      "shadowsocks",
		SingboxConfig: `{"type":"shadowsocks","tag":"SS-Beta","server":"2.2.2.2","server_port":8388,"method":"aes-128-gcm","password":"pw"}`,
		ResourceKind:  "outbound",
		Enabled:       true,
		Tags:          []string{"prod"},
	})
	n2 := mustNode(t, repo, storage.Node{
		Username:      "admin",
		NodeName:      "SS-Alpha",
		Protocol:      "shadowsocks",
		SingboxConfig: `{"type":"shadowsocks","tag":"SS-Alpha","server":"1.1.1.1","server_port":8388,"method":"aes-128-gcm","password":"pw"}`,
		ResourceKind:  "outbound",
		Enabled:       true,
		Tags:          []string{"prod"},
	})
	n3 := mustNode(t, repo, storage.Node{
		Username:      "admin",
		NodeName:      "WG-Endpoint",
		Protocol:      "wireguard",
		SingboxConfig: `{"type":"wireguard","tag":"WG-Endpoint","address":["10.0.0.2/32"],"private_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","peers":[{"address":"wg.example.com","port":51820,"public_key":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=","allowed_ips":["0.0.0.0/0"]}]}`,
		ResourceKind:  "endpoint",
		Enabled:       true,
		Tags:          []string{"prod"},
	})

	// Explicit custom node order: n2 (SS-Alpha), n3 (WG-Endpoint), n1 (SS-Beta)
	if err := repo.UpsertUserSettings(ctx, storage.UserSettings{
		Username:  "admin",
		NodeOrder: []int64{n2.ID, n3.ID, n1.ID},
	}); err != nil {
		t.Fatal(err)
	}

	sf, err := repo.CreateSubscribeFile(ctx, storage.SubscribeFile{
		Name:     "all-singbox",
		Filename: "all-singbox.json",
		Type:     storage.SubscribeTypeCreate,
		AllNodes: true,
	})
	if err != nil {
		t.Fatal(err)
	}

	tokenStore := auth.NewTokenStore(0)
	endpoint := NewSubscriptionEndpoint(tokenStore, repo, "subscribes")

	// Missing token -> 401
	unauthRec := httptest.NewRecorder()
	endpoint.ServeHTTP(unauthRec, httptest.NewRequest(http.MethodGet, "/api/singbox/subscribe?filename="+sf.Filename, nil))
	if unauthRec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", unauthRec.Code)
	}

	// Valid token -> 200 application/json with valid sing-box v1.14 config
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/singbox/subscribe?filename="+sf.Filename+"&token="+token, nil)
	endpoint.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Fatalf("expected application/json Content-Type, got %q", ct)
	}

	// Validate generated config with native sing-box v1.14 validator
	if res := validator.ValidateSingboxConfig(rec.Body.Bytes()); !res.Valid {
		t.Fatalf("generated subscription failed native sing-box validation: %+v\nbody:\n%s", res.Issues, rec.Body.String())
	}

	var doc struct {
		Outbounds []map[string]any `json:"outbounds"`
		Endpoints []map[string]any `json:"endpoints"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
		t.Fatalf("unmarshal response: %v", err)
	}

	// Verify WireGuard endpoint is placed in endpoints array (not outbounds)
	foundWGEndpoint := false
	for _, ep := range doc.Endpoints {
		if ep["tag"] == "WG-Endpoint" && ep["type"] == "wireguard" {
			foundWGEndpoint = true
		}
	}
	if !foundWGEndpoint {
		t.Fatalf("expected WG-Endpoint in endpoints array, got endpoints=%v", doc.Endpoints)
	}

	// Verify sorting order in selector group: SS-Alpha before WG-Endpoint before SS-Beta
	var selectorMembers []string
	for _, ob := range doc.Outbounds {
		if ob["type"] == "selector" {
			if raw, ok := ob["outbounds"].([]any); ok {
				for _, item := range raw {
					if s, ok := item.(string); ok {
						selectorMembers = append(selectorMembers, s)
					}
				}
			}
		}
	}
	idxAlpha, idxWG, idxBeta := -1, -1, -1
	for i, m := range selectorMembers {
		switch m {
		case "SS-Alpha":
			idxAlpha = i
		case "WG-Endpoint":
			idxWG = i
		case "SS-Beta":
			idxBeta = i
		}
	}
	if !(idxAlpha >= 0 && idxWG > idxAlpha && idxBeta > idxWG) {
		t.Fatalf("expected selector order SS-Alpha < WG-Endpoint < SS-Beta, got %v", selectorMembers)
	}
}
