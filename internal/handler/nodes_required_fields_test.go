package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"miaomiaowu/internal/auth"
)

func TestSingboxNodeValidationAPI(t *testing.T) {
	repo := relayTestRepo(t)
	h := NewNodesHandler(repo, t.TempDir())
	const user = "admin"

	validCases := []struct {
		name         string
		nodeName     string
		resourceKind string
		wantKind     string
		cfg          string
	}{
		{
			name:     "vless outbound",
			nodeName: "VLESS-01",
			wantKind: "outbound",
			cfg:      `{"type":"vless","tag":"VLESS-01","server":"1.2.3.4","server_port":443,"uuid":"11111111-1111-1111-1111-111111111111"}`,
		},
		{
			name:     "hysteria2 outbound",
			nodeName: "HY2-01",
			wantKind: "outbound",
			cfg:      `{"type":"hysteria2","tag":"HY2-01","server":"hy2.example.com","server_port":443,"password":"secret","tls":{"enabled":true,"server_name":"hy2.example.com"}}`,
		},
		{
			name:     "wireguard endpoint",
			nodeName: "WG-01",
			wantKind: "endpoint",
			cfg:      `{"type":"wireguard","tag":"WG-01","address":["10.0.0.2/32"],"private_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","peers":[{"address":"wg.example.com","port":51820,"public_key":"BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB=","allowed_ips":["0.0.0.0/0"]}]}`,
		},
		{
			name:     "tailscale endpoint",
			nodeName: "TS-01",
			wantKind: "endpoint",
			cfg:      `{"type":"tailscale","tag":"TS-01","auth_key":"tskey-auth-test","hostname":"mmw-node"}`,
		},
	}

	var firstNodeID int64
	for _, tc := range validCases {
		t.Run("create_"+tc.name, func(t *testing.T) {
			payload, _ := json.Marshal(map[string]any{
				"node_name":      tc.nodeName,
				"singbox_config": tc.cfg,
				"resource_kind":  tc.resourceKind,
			})
			rec := postNodes(t, h, user, "", string(payload))
			if rec.Code != http.StatusCreated {
				t.Fatalf("expected 201, got %d: %s", rec.Code, rec.Body.String())
			}
			var resp struct {
				Node nodeDTO `json:"node"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
				t.Fatalf("decode response: %v", err)
			}
			if resp.Node.ResourceKind != tc.wantKind {
				t.Fatalf("resource_kind = %q, want %q", resp.Node.ResourceKind, tc.wantKind)
			}
			if firstNodeID == 0 {
				firstNodeID = resp.Node.ID
			}
		})
	}

	t.Run("reject_invalid_outbound_schema", func(t *testing.T) {
		payload, _ := json.Marshal(map[string]any{
			"node_name":      "Bad-Node",
			"singbox_config": `{"type":"not-a-real-protocol","tag":"Bad-Node","server":"1.2.3.4","server_port":443}`,
		})
		rec := postNodes(t, h, user, "", string(payload))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for invalid sing-box type, got %d: %s", rec.Code, rec.Body.String())
		}
		if !strings.Contains(rec.Body.String(), "unknown outbound type") && !strings.Contains(rec.Body.String(), "sing-box") {
			t.Fatalf("expected descriptive sing-box schema error, got: %s", rec.Body.String())
		}
	})

	t.Run("update_config_accepts_endpoint_and_rejects_invalid", func(t *testing.T) {
		validUpdate, _ := json.Marshal(map[string]any{
			"singbox_config": `{"type":"tailscale","tag":"VLESS-01","auth_key":"tskey-auth-updated","hostname":"mmw-updated"}`,
		})
		req := httptest.NewRequest(http.MethodPut, "/api/admin/nodes/"+strconv.FormatInt(firstNodeID, 10)+"/config", strings.NewReader(string(validUpdate)))
		req = req.WithContext(auth.ContextWithUsername(context.Background(), user))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("expected 200 updating to tailscale endpoint, got %d: %s", rec.Code, rec.Body.String())
		}
		var resp struct {
			Node nodeDTO `json:"node"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatalf("decode response: %v", err)
		}
		if resp.Node.ResourceKind != "endpoint" {
			t.Fatalf("expected resource_kind=endpoint after update, got %q", resp.Node.ResourceKind)
		}

		badUpdate, _ := json.Marshal(map[string]any{
			"singbox_config": `{"type":"vless","tag":"VLESS-01","unknown_invalid_field_xyz":123}`,
		})
		req2 := httptest.NewRequest(http.MethodPut, "/api/admin/nodes/"+strconv.FormatInt(firstNodeID, 10)+"/config", strings.NewReader(string(badUpdate)))
		req2 = req2.WithContext(auth.ContextWithUsername(context.Background(), user))
		rec2 := httptest.NewRecorder()
		h.ServeHTTP(rec2, req2)
		if rec2.Code != http.StatusBadRequest {
			t.Fatalf("expected 400 for invalid field in update-config, got %d: %s", rec2.Code, rec2.Body.String())
		}
	})
}
