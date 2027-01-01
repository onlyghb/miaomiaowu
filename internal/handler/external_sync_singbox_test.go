package handler

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/singbox"
	"miaomiaowu/internal/storage"
)

func TestSyncSingleExternalSubscriptionSupportsSingboxClashAndV2Ray(t *testing.T) {
	singboxPayload := `{
		"outbounds": [
			{"type": "direct", "tag": "direct"},
			{"type": "shadowsocks", "tag": "SB-HK", "server": "1.2.3.4", "server_port": 8388, "method": "aes-256-gcm", "password": "secret"},
			{"type": "shadowsocks", "tag": "剩余流量: 99GB", "server": "1.2.3.4", "server_port": 8388, "method": "aes-256-gcm", "password": "secret"}
		],
		"endpoints": [
			{"type": "wireguard", "tag": "SB-WG", "address": ["10.0.0.2/32"], "private_key": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", "peers": [{"address": "5.6.7.8", "port": 51820, "public_key": "BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=", "allowed_ips": ["0.0.0.0/0"]}]}
		]
	}`
	clashPayload := "proxies:\n  - name: CLASH-JP\n    type: ss\n    server: 2.3.4.5\n    port: 8388\n    cipher: aes-256-gcm\n    password: pass\n"
	v2rayPayload := base64.StdEncoding.EncodeToString([]byte("ss://YWVzLTI1Ni1nY206cGFzcw==@3.4.5.6:8388#V2RAY-US"))

	tests := []struct {
		name          string
		payload       string
		customUA      string
		wantUA        string
		wantCount     int
		wantNodeNames map[string]string // node name -> resource_kind
	}{
		{
			name:      "sing-box JSON with default sing-box UA",
			payload:   singboxPayload,
			customUA:  "",
			wantUA:    defaultSingboxFetchUserAgent,
			wantCount: 2,
			wantNodeNames: map[string]string{
				"SB-HK": singbox.ResourceKindOutbound,
				"SB-WG": singbox.ResourceKindEndpoint,
			},
		},
		{
			name:      "Clash YAML with custom UA override",
			payload:   clashPayload,
			customUA:  "clash-meta/2.4.0",
			wantUA:    "clash-meta/2.4.0",
			wantCount: 1,
			wantNodeNames: map[string]string{
				"CLASH-JP": singbox.ResourceKindOutbound,
			},
		},
		{
			name:      "V2Ray URI with default sing-box UA",
			payload:   v2rayPayload,
			customUA:  "",
			wantUA:    defaultSingboxFetchUserAgent,
			wantCount: 1,
			wantNodeNames: map[string]string{
				"V2RAY-US": singbox.ResourceKindOutbound,
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			receivedUA := make(chan string, 1)
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				receivedUA <- r.Header.Get("User-Agent")
				_, _ = w.Write([]byte(tt.payload))
			}))
			defer upstream.Close()

			repo := relayTestRepo(t)
			ctx := context.Background()
			if err := repo.CreateUser(ctx, "admin", "", "", "h", storage.RoleAdmin, ""); err != nil {
				t.Fatal(err)
			}

			sub := storage.ExternalSubscription{
				Username:  "admin",
				Name:      "test-sub",
				URL:       upstream.URL,
				UserAgent: tt.customUA,
			}
			settings := storage.UserSettings{
				MatchRule:      "node_name",
				SyncScope:      "all",
				KeepNodeName:   true,
				NodeNameFilter: defaultNodeNameFilterPattern,
			}

			count, _, _, err := syncSingleExternalSubscriptionWithSelection(
				ctx,
				upstream.Client(),
				repo,
				t.TempDir(),
				"admin",
				sub,
				settings,
				false,
			)
			if err != nil {
				t.Fatalf("syncSingleExternalSubscriptionWithSelection: %v", err)
			}
			if gotUA := <-receivedUA; gotUA != tt.wantUA {
				t.Fatalf("User-Agent = %q, want %q", gotUA, tt.wantUA)
			}
			if count != tt.wantCount {
				t.Fatalf("synced count = %d, want %d", count, tt.wantCount)
			}

			nodes, err := repo.ListNodes(ctx, "admin")
			if err != nil {
				t.Fatalf("ListNodes: %v", err)
			}
			if len(nodes) != len(tt.wantNodeNames) {
				t.Fatalf("stored nodes = %d, want %d (%+v)", len(nodes), len(tt.wantNodeNames), nodes)
			}
			for _, n := range nodes {
				wantKind, ok := tt.wantNodeNames[n.NodeName]
				if !ok {
					t.Fatalf("unexpected stored node %q", n.NodeName)
				}
				if n.ResourceKind != wantKind {
					t.Fatalf("node %q resource_kind = %q, want %q", n.NodeName, n.ResourceKind, wantKind)
				}
				if _, err := singbox.ValidateNodeJSON(n.SingboxConfig, n.ResourceKind); err != nil {
					t.Fatalf("stored node %q invalid sing-box JSON: %v", n.NodeName, err)
				}
			}
		})
	}
}

func TestHandleCreateExternalSubscriptionUserAgentDefaultsAndRetry(t *testing.T) {
	SetSSRFAllowList("127.0.0.1")
	t.Cleanup(func() { SetSSRFAllowList("") })

	ctx := context.Background()

	t.Run("empty UA probes with sing-box/1.14.0 and stores default UA", func(t *testing.T) {
		var mu sync.Mutex
		var seenUAs []string
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			mu.Lock()
			seenUAs = append(seenUAs, r.Header.Get("User-Agent"))
			mu.Unlock()
			w.Header().Set("subscription-userinfo", "upload=100; download=200; total=1000")
			w.WriteHeader(http.StatusOK)
		}))
		defer upstream.Close()

		repo := relayTestRepo(t)
		if err := repo.CreateUser(ctx, "admin", "", "", "h", storage.RoleAdmin, ""); err != nil {
			t.Fatal(err)
		}

		h := NewExternalSubscriptionsHandler(repo, t.TempDir())
		body := `{"name":"default-ua","url":"` + upstream.URL + `","user_agent":"   "}`
		req := httptest.NewRequest(http.MethodPost, "/api/user/external-subscriptions", strings.NewReader(body))
		req = req.WithContext(auth.ContextWithUsername(ctx, "admin"))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
		}
		mu.Lock()
		gotUAs := append([]string(nil), seenUAs...)
		mu.Unlock()
		if len(gotUAs) != 1 || gotUAs[0] != storage.DefaultExternalSubscriptionUserAgent {
			t.Fatalf("probe UAs = %v, want [%q]", gotUAs, storage.DefaultExternalSubscriptionUserAgent)
		}

		var resp externalSubscriptionResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("unmarshal response: %v", err)
		}
		if resp.UserAgent != storage.DefaultExternalSubscriptionUserAgent {
			t.Fatalf("stored UserAgent = %q, want %q", resp.UserAgent, storage.DefaultExternalSubscriptionUserAgent)
		}
		if resp.Total != 1000 {
			t.Fatalf("Total = %d, want 1000", resp.Total)
		}
	})

	t.Run("secondary clash-meta traffic-header retry works when sing-box omits subscription-userinfo", func(t *testing.T) {
		var mu sync.Mutex
		var seenUAs []string
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ua := r.Header.Get("User-Agent")
			mu.Lock()
			seenUAs = append(seenUAs, ua)
			mu.Unlock()
			if ua == "clash-meta/2.4.0" {
				w.Header().Set("subscription-userinfo", "upload=10; download=20; total=5000")
			}
			w.WriteHeader(http.StatusOK)
		}))
		defer upstream.Close()

		repo := relayTestRepo(t)
		if err := repo.CreateUser(ctx, "admin", "", "", "h", storage.RoleAdmin, ""); err != nil {
			t.Fatal(err)
		}

		h := NewExternalSubscriptionsHandler(repo, t.TempDir())
		body := `{"name":"retry-ua","url":"` + upstream.URL + `"}`
		req := httptest.NewRequest(http.MethodPost, "/api/user/external-subscriptions", strings.NewReader(body))
		req = req.WithContext(auth.ContextWithUsername(ctx, "admin"))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
		}
		mu.Lock()
		gotUAs := append([]string(nil), seenUAs...)
		mu.Unlock()
		if len(gotUAs) != 2 || gotUAs[0] != storage.DefaultExternalSubscriptionUserAgent || gotUAs[1] != "clash-meta/2.4.0" {
			t.Fatalf("probe UAs = %v, want [%q, %q]", gotUAs, storage.DefaultExternalSubscriptionUserAgent, "clash-meta/2.4.0")
		}

		var resp externalSubscriptionResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("unmarshal response: %v", err)
		}
		if resp.UserAgent != storage.DefaultExternalSubscriptionUserAgent {
			t.Fatalf("stored UserAgent = %q, want %q", resp.UserAgent, storage.DefaultExternalSubscriptionUserAgent)
		}
		if resp.Total != 5000 {
			t.Fatalf("Total = %d, want 5000", resp.Total)
		}
	})

	t.Run("custom UA is preserved without triggering clash retry when traffic returned", func(t *testing.T) {
		var mu sync.Mutex
		var seenUAs []string
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			mu.Lock()
			seenUAs = append(seenUAs, r.Header.Get("User-Agent"))
			mu.Unlock()
			w.Header().Set("subscription-userinfo", "upload=1; download=2; total=300")
			w.WriteHeader(http.StatusOK)
		}))
		defer upstream.Close()

		repo := relayTestRepo(t)
		if err := repo.CreateUser(ctx, "admin", "", "", "h", storage.RoleAdmin, ""); err != nil {
			t.Fatal(err)
		}

		h := NewExternalSubscriptionsHandler(repo, t.TempDir())
		body := `{"name":"custom-ua","url":"` + upstream.URL + `","user_agent":"  custom-client/3.0  "}`
		req := httptest.NewRequest(http.MethodPost, "/api/user/external-subscriptions", strings.NewReader(body))
		req = req.WithContext(auth.ContextWithUsername(ctx, "admin"))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)

		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
		}
		mu.Lock()
		gotUAs := append([]string(nil), seenUAs...)
		mu.Unlock()
		if len(gotUAs) != 1 || gotUAs[0] != "custom-client/3.0" {
			t.Fatalf("probe UAs = %v, want [%q]", gotUAs, "custom-client/3.0")
		}

		var resp externalSubscriptionResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("unmarshal response: %v", err)
		}
		if resp.UserAgent != "custom-client/3.0" {
			t.Fatalf("stored UserAgent = %q, want %q", resp.UserAgent, "custom-client/3.0")
		}
	})
}

func TestPersistedExternalSubscriptionWithEmptyUASyncsWithSingboxUA(t *testing.T) {
	ctx := context.Background()
	singboxPayload := `{
		"outbounds": [
			{"type": "shadowsocks", "tag": "Persisted-HK", "server": "1.2.3.4", "server_port": 8388, "method": "aes-256-gcm", "password": "secret"}
		]
	}`

	receivedUA := make(chan string, 1)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedUA <- r.Header.Get("User-Agent")
		_, _ = w.Write([]byte(singboxPayload))
	}))
	defer upstream.Close()

	repo := relayTestRepo(t)
	if err := repo.CreateUser(ctx, "admin", "", "", "h", storage.RoleAdmin, ""); err != nil {
		t.Fatal(err)
	}

	id, err := repo.CreateExternalSubscription(ctx, storage.ExternalSubscription{
		Username:  "admin",
		Name:      "persisted-default-ua",
		URL:       upstream.URL,
		UserAgent: "",
	})
	if err != nil {
		t.Fatalf("CreateExternalSubscription: %v", err)
	}

	loaded, err := repo.GetExternalSubscription(ctx, id, "admin")
	if err != nil {
		t.Fatalf("GetExternalSubscription: %v", err)
	}
	if loaded.UserAgent != storage.DefaultExternalSubscriptionUserAgent {
		t.Fatalf("loaded.UserAgent = %q, want %q", loaded.UserAgent, storage.DefaultExternalSubscriptionUserAgent)
	}

	settings := storage.UserSettings{
		MatchRule:      "node_name",
		SyncScope:      "all",
		KeepNodeName:   true,
		NodeNameFilter: defaultNodeNameFilterPattern,
	}
	count, _, _, err := syncSingleExternalSubscriptionWithSelection(
		ctx,
		upstream.Client(),
		repo,
		t.TempDir(),
		"admin",
		loaded,
		settings,
		false,
	)
	if err != nil {
		t.Fatalf("syncSingleExternalSubscriptionWithSelection: %v", err)
	}
	if count != 1 {
		t.Fatalf("synced count = %d, want 1", count)
	}
	if gotUA := <-receivedUA; gotUA != storage.DefaultExternalSubscriptionUserAgent {
		t.Fatalf("sync User-Agent = %q, want %q", gotUA, storage.DefaultExternalSubscriptionUserAgent)
	}
}
