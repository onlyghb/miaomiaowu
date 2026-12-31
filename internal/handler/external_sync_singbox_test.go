package handler

import (
	"context"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"testing"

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
