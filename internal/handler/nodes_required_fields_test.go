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
	"miaomiaowu/internal/storage"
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

func TestNodesHandlerAuthRoutingAndValidationHelpers(t *testing.T) {
	repo := relayTestRepo(t)
	h := NewNodesHandler(repo, t.TempDir())
	const user = "admin"

	doReq := func(method, path, body, username string) *httptest.ResponseRecorder {
		t.Helper()
		var reader *strings.Reader
		if body != "" {
			reader = strings.NewReader(body)
		} else {
			reader = strings.NewReader("")
		}
		req := httptest.NewRequest(method, path, reader)
		if username != "" {
			req = req.WithContext(auth.ContextWithUsername(context.Background(), username))
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	t.Run("unauthorized_returns_401_on_authenticated_routes", func(t *testing.T) {
		routes := []struct {
			method string
			path   string
		}{
			{http.MethodGet, "/api/admin/nodes"},
			{http.MethodPost, "/api/admin/nodes"},
			{http.MethodPost, "/api/admin/nodes/batch"},
			{http.MethodPut, "/api/admin/nodes/1"},
			{http.MethodPut, "/api/admin/nodes/1/server"},
			{http.MethodPut, "/api/admin/nodes/1/restore-server"},
			{http.MethodPut, "/api/admin/nodes/1/config"},
			{http.MethodDelete, "/api/admin/nodes/1"},
			{http.MethodPost, "/api/admin/nodes/clear"},
			{http.MethodPost, "/api/admin/nodes/batch-delete"},
			{http.MethodPost, "/api/admin/nodes/batch-rename"},
			{http.MethodPost, "/api/admin/nodes/batch-disable-skip-cert"},
			{http.MethodPost, "/api/admin/nodes/batch-reality-options"},
			{http.MethodPost, "/api/admin/nodes/fetch-subscription"},
			{http.MethodPost, "/api/admin/nodes/parse-uris"},
		}
		for _, rt := range routes {
			rec := doReq(rt.method, rt.path, `{}`, "")
			if rec.Code != http.StatusUnauthorized {
				t.Errorf("%s %s without auth: got %d, want 401 (body=%s)", rt.method, rt.path, rec.Code, rec.Body.String())
			}
			if !strings.Contains(rec.Body.String(), "用户未认证") {
				t.Errorf("%s %s without auth: body=%q missing 用户未认证", rt.method, rt.path, rec.Body.String())
			}
		}
	})

	t.Run("unknown_route_returns_405_before_auth", func(t *testing.T) {
		rec := doReq(http.MethodDelete, "/api/admin/nodes/batch", "", "")
		if rec.Code != http.StatusMethodNotAllowed {
			t.Fatalf("expected 405 without auth, got %d: %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("hidden_route_works_without_username_context", func(t *testing.T) {
		rec := doReq(http.MethodGet, "/api/admin/nodes/hidden", "", "")
		if rec.Code != http.StatusOK {
			t.Fatalf("GET /hidden without auth: got %d, want 200 (body=%s)", rec.Code, rec.Body.String())
		}
	})

	t.Run("invalid_node_ids_return_400", func(t *testing.T) {
		endpoints := []struct {
			method string
			suffix string
		}{
			{http.MethodPut, ""},
			{http.MethodPut, "/server"},
			{http.MethodPut, "/restore-server"},
			{http.MethodPut, "/config"},
			{http.MethodDelete, ""},
		}
		for _, badID := range []string{"abc", "0", "-5"} {
			for _, ep := range endpoints {
				rec := doReq(ep.method, "/api/admin/nodes/"+badID+ep.suffix, `{}`, user)
				if rec.Code != http.StatusBadRequest {
					t.Errorf("%s %s%s: got %d, want 400 (body=%s)", ep.method, badID, ep.suffix, rec.Code, rec.Body.String())
				}
				if !strings.Contains(rec.Body.String(), "无效的节点标识") {
					t.Errorf("%s %s%s: body=%q missing 无效的节点标识", ep.method, badID, ep.suffix, rec.Body.String())
				}
			}
		}
	})

	t.Run("missing_node_returns_404_and_update_config_validates_before_lookup", func(t *testing.T) {
		// handleUpdateConfig must decode and validate JSON before GetNode:
		// invalid JSON on a non-existent node ID must return 400, not 404.
		recInvalidJSON := doReq(http.MethodPut, "/api/admin/nodes/999999/config", `{bad json`, user)
		if recInvalidJSON.Code != http.StatusBadRequest {
			t.Fatalf("invalid JSON on missing node: got %d, want 400 (body=%s)", recInvalidJSON.Code, recInvalidJSON.Body.String())
		}
		recInvalidSchema := doReq(http.MethodPut, "/api/admin/nodes/999999/config", `{"singbox_config":"{\"type\":\"bogus\",\"tag\":\"x\"}"}`, user)
		if recInvalidSchema.Code != http.StatusBadRequest {
			t.Fatalf("invalid schema on missing node: got %d, want 400 (body=%s)", recInvalidSchema.Code, recInvalidSchema.Body.String())
		}

		// Valid config payload on missing node ID reaches GetNode and returns 404.
		validCfg, _ := json.Marshal(map[string]any{
			"singbox_config": `{"type":"shadowsocks","tag":"Missing","server":"1.2.3.4","server_port":8388,"method":"aes-128-gcm","password":"p"}`,
		})
		notFoundCases := []struct {
			method string
			path   string
			body   string
		}{
			{http.MethodPut, "/api/admin/nodes/999999", `{"node_name":"x"}`},
			{http.MethodPut, "/api/admin/nodes/999999/server", `{"server":"2.2.2.2"}`},
			{http.MethodPut, "/api/admin/nodes/999999/restore-server", `{}`},
			{http.MethodPut, "/api/admin/nodes/999999/config", string(validCfg)},
			{http.MethodDelete, "/api/admin/nodes/999999", ``},
		}
		for _, tc := range notFoundCases {
			rec := doReq(tc.method, tc.path, tc.body, user)
			if rec.Code != http.StatusNotFound {
				t.Errorf("%s %s: got %d, want 404 (body=%s)", tc.method, tc.path, rec.Code, rec.Body.String())
			}
		}
	})

	t.Run("batch_mutation_counts_success_skipped_and_failed", func(t *testing.T) {
		nInsecure := mustNode(t, repo, storage.Node{
			Username:      user,
			NodeName:      "Insecure-Node",
			Protocol:      "vless",
			SingboxConfig: `{"type":"vless","tag":"Insecure-Node","server":"1.2.3.4","server_port":443,"uuid":"11111111-1111-1111-1111-111111111111","tls":{"enabled":true,"insecure":true,"server_name":"a.example.com"}}`,
			Enabled:       true,
		})
		nClean := mustNode(t, repo, storage.Node{
			Username:      user,
			NodeName:      "Clean-Node",
			Protocol:      "shadowsocks",
			SingboxConfig: `{"type":"shadowsocks","tag":"Clean-Node","server":"1.2.3.4","server_port":8388,"method":"aes-128-gcm","password":"p"}`,
			Enabled:       true,
		})
		nReality := mustNode(t, repo, storage.Node{
			Username:      user,
			NodeName:      "Reality-Node",
			Protocol:      "vless",
			SingboxConfig: `{"type":"vless","tag":"Reality-Node","server":"1.2.3.5","server_port":443,"uuid":"11111111-1111-1111-1111-111111111111","tls":{"enabled":true,"server_name":"www.example.com","utls":{"enabled":true,"fingerprint":"chrome"},"reality":{"enabled":true,"public_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","short_id":"ab"}}}`,
			Enabled:       true,
		})

		skipBody, _ := json.Marshal(map[string]any{
			"node_ids": []int64{nInsecure.ID, nClean.ID, 999999},
		})
		recSkip := doReq(http.MethodPost, "/api/admin/nodes/batch-disable-skip-cert", string(skipBody), user)
		if recSkip.Code != http.StatusOK {
			t.Fatalf("batch-disable-skip-cert: got %d: %s", recSkip.Code, recSkip.Body.String())
		}
		var skipResp map[string]any
		if err := json.Unmarshal(recSkip.Body.Bytes(), &skipResp); err != nil {
			t.Fatal(err)
		}
		if skipResp["status"] != "disabled" || skipResp["success"] != float64(1) || skipResp["skipped"] != float64(1) || skipResp["failed"] != float64(1) || skipResp["total"] != float64(3) {
			t.Fatalf("unexpected batch-disable-skip-cert summary: %+v", skipResp)
		}

		enable := true
		realityBody, _ := json.Marshal(map[string]any{
			"node_ids":               []int64{nReality.ID, nClean.ID, 999999},
			"support_x25519mlkem768": &enable,
		})
		recReality := doReq(http.MethodPost, "/api/admin/nodes/batch-reality-options", string(realityBody), user)
		if recReality.Code != http.StatusOK {
			t.Fatalf("batch-reality-options: got %d: %s", recReality.Code, recReality.Body.String())
		}
		var realityResp map[string]any
		if err := json.Unmarshal(recReality.Body.Bytes(), &realityResp); err != nil {
			t.Fatal(err)
		}
		if realityResp["status"] != "updated" || realityResp["success"] != float64(1) || realityResp["skipped"] != float64(1) || realityResp["failed"] != float64(1) || realityResp["total"] != float64(3) {
			t.Fatalf("unexpected batch-reality-options summary: %+v", realityResp)
		}
	})
}
