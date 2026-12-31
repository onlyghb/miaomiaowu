package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/singbox"
	"miaomiaowu/internal/storage"
)

// 批量开关 VLESS REALITY 节点的 X25519MLKEM768：
//   - 规范 sing-box 配置：操作 tls.curve_preferences（保留已有曲线、幂等开关、关闭为空时删键，且通过 singbox.ValidateNodeJSON）；
//   - 兼容旧 Clash ParsedConfig：操作 reality-opts.support-x25519mlkem768；
//   - 普通 VLESS(TLS) 和其他协议跳过。
func TestBatchRealityOptionsTogglesMLKEM(t *testing.T) {
	ctx := context.Background()
	repo, err := storage.NewTrafficRepository(filepath.Join(t.TempDir(), "reality-opts.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	create := func(name, protocol, sbCfg, parsedCfg string) int64 {
		t.Helper()
		n, err := repo.CreateNode(ctx, storage.Node{
			Username: "admin", NodeName: name, Protocol: protocol, ParsedConfig: parsedCfg, SingboxConfig: sbCfg, Enabled: true,
		})
		if err != nil {
			t.Fatal(err)
		}
		return n.ID
	}

	realitySingbox := `{"type":"vless","tag":"r1","server":"1.2.3.4","server_port":443,"uuid":"11111111-2222-3333-4444-555555555555","flow":"xtls-rprx-vision","tls":{"enabled":true,"server_name":"www.example.com","utls":{"enabled":true,"fingerprint":"chrome"},"reality":{"enabled":true,"public_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","short_id":"ab"}}}`
	realityParsed := `{"name":"r1","type":"vless","server":"1.2.3.4","port":443,"uuid":"11111111-2222-3333-4444-555555555555","tls":true,"servername":"www.example.com","reality-opts":{"public-key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","short-id":"ab"},"client-fingerprint":"chrome"}`
	realityWithCurvesSingbox := `{"type":"vless","tag":"r2","server":"1.2.3.5","server_port":443,"uuid":"11111111-2222-3333-4444-555555555555","tls":{"enabled":true,"server_name":"www.example.com","curve_preferences":["X25519"],"utls":{"enabled":true,"fingerprint":"chrome"},"reality":{"enabled":true,"public_key":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","short_id":"cd"}}}`
	tlsSingbox := `{"type":"vless","tag":"t1","server":"1.2.3.4","server_port":8443,"uuid":"11111111-2222-3333-4444-555555555555","tls":{"enabled":true,"server_name":"a.example.com"}}`
	ssSingbox := `{"type":"shadowsocks","tag":"s1","server":"1.2.3.4","server_port":8388,"method":"aes-128-gcm","password":"p"}`

	realityID := create("r1", "vless", realitySingbox, realityParsed)
	realityCurvesID := create("r2", "vless", realityWithCurvesSingbox, "")
	tlsID := create("t1", "vless", tlsSingbox, "")
	ssID := create("s1", "shadowsocks", ssSingbox, "")

	h := NewNodesHandler(repo, t.TempDir())
	post := func(body string) map[string]any {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "/api/admin/nodes/batch-reality-options", bytes.NewReader([]byte(body)))
		req = req.WithContext(auth.ContextWithUsername(req.Context(), "admin"))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("POST %s: status=%d body=%s", body, rec.Code, rec.Body.String())
		}
		var resp map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
			t.Fatal(err)
		}
		return resp
	}
	getNode := func(id int64) storage.Node {
		t.Helper()
		n, err := repo.GetNode(ctx, id, "admin")
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	getCurves := func(raw string) ([]string, bool) {
		var m map[string]any
		_ = json.Unmarshal([]byte(raw), &m)
		tlsMap, _ := m["tls"].(map[string]any)
		if tlsMap == nil {
			return nil, false
		}
		val, has := tlsMap["curve_preferences"]
		if !has {
			return nil, false
		}
		return extractCurvePreferences(val), true
	}
	getParsedRealityOpts := func(raw string) map[string]any {
		var m map[string]any
		_ = json.Unmarshal([]byte(raw), &m)
		po, _ := m["reality-opts"].(map[string]any)
		return po
	}

	ids := fmt.Sprintf(`[%d,%d,%d,%d]`, realityID, realityCurvesID, tlsID, ssID)

	// Enable MLKEM
	resp := post(`{"node_ids":` + ids + `,"support_x25519mlkem768":true}`)
	if resp["success"] != float64(2) || resp["skipped"] != float64(2) {
		t.Fatalf("开启应只改 2 个 REALITY 节点，跳过 2 个非 REALITY 节点: %v", resp)
	}

	r1 := getNode(realityID)
	if _, err := singbox.ValidateNodeJSON(r1.SingboxConfig, ""); err != nil {
		t.Fatalf("r1 开启后 SingboxConfig 应通过 singbox.ValidateNodeJSON: %v\n%s", err, r1.SingboxConfig)
	}
	curves, has := getCurves(r1.SingboxConfig)
	if !has || len(curves) != 1 || curves[0] != "X25519MLKEM768" {
		t.Fatalf("r1 tls.curve_preferences 应为 [X25519MLKEM768], got has=%v curves=%v", has, curves)
	}
	po := getParsedRealityOpts(r1.ParsedConfig)
	if po["support-x25519mlkem768"] != true || po["public-key"] != "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" {
		t.Fatalf("r1 旧 ParsedConfig fallback 应开启且保留原字段: %v", po)
	}

	r2 := getNode(realityCurvesID)
	if _, err := singbox.ValidateNodeJSON(r2.SingboxConfig, ""); err != nil {
		t.Fatalf("r2 开启后 SingboxConfig 应通过 singbox.ValidateNodeJSON: %v\n%s", err, r2.SingboxConfig)
	}
	curves2, has2 := getCurves(r2.SingboxConfig)
	if !has2 || len(curves2) != 2 || curves2[0] != "X25519" || curves2[1] != "X25519MLKEM768" {
		t.Fatalf("r2 应保留已有 X25519 并追加 X25519MLKEM768, got %v", curves2)
	}

	// Non-REALITY VLESS TLS node must remain untouched
	t1 := getNode(tlsID)
	if _, hasTLS := getCurves(t1.SingboxConfig); hasTLS {
		t.Fatalf("普通 VLESS TLS 节点不应写入 curve_preferences: %s", t1.SingboxConfig)
	}

	// Idempotent re-enable
	if resp := post(`{"node_ids":` + ids + `,"support_x25519mlkem768":true}`); resp["success"] != float64(0) || resp["skipped"] != float64(4) {
		t.Fatalf("重复开启应幂等跳过: %v", resp)
	}

	// Disable MLKEM
	resp = post(`{"node_ids":` + ids + `,"support_x25519mlkem768":false}`)
	if resp["success"] != float64(2) || resp["skipped"] != float64(2) {
		t.Fatalf("关闭应改回 2 个 REALITY 节点: %v", resp)
	}

	r1 = getNode(realityID)
	if _, err := singbox.ValidateNodeJSON(r1.SingboxConfig, ""); err != nil {
		t.Fatalf("r1 关闭后 SingboxConfig 应通过 singbox.ValidateNodeJSON: %v\n%s", err, r1.SingboxConfig)
	}
	if _, has := getCurves(r1.SingboxConfig); has {
		t.Fatalf("r1 关闭后 curve_preferences 为空应删键: %s", r1.SingboxConfig)
	}
	po = getParsedRealityOpts(r1.ParsedConfig)
	if _, has := po["support-x25519mlkem768"]; has {
		t.Fatalf("r1 旧 ParsedConfig 关闭应删键: %v", po)
	}

	r2 = getNode(realityCurvesID)
	if _, err := singbox.ValidateNodeJSON(r2.SingboxConfig, ""); err != nil {
		t.Fatalf("r2 关闭后 SingboxConfig 应通过 singbox.ValidateNodeJSON: %v\n%s", err, r2.SingboxConfig)
	}
	curves2, has2 = getCurves(r2.SingboxConfig)
	if !has2 || len(curves2) != 1 || curves2[0] != "X25519" {
		t.Fatalf("r2 关闭后应保留 X25519: has=%v curves=%v", has2, curves2)
	}

	// Idempotent re-disable
	if resp := post(`{"node_ids":` + ids + `,"support_x25519mlkem768":false}`); resp["success"] != float64(0) || resp["skipped"] != float64(4) {
		t.Fatalf("重复关闭应幂等跳过: %v", resp)
	}
}

func TestBatchRealityOptionsRequiresValue(t *testing.T) {
	repo, err := storage.NewTrafficRepository(filepath.Join(t.TempDir(), "reality-opts-req.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	req := httptest.NewRequest(http.MethodPost, "/api/admin/nodes/batch-reality-options", bytes.NewReader([]byte(`{"node_ids":[1]}`)))
	req = req.WithContext(auth.ContextWithUsername(req.Context(), "admin"))
	rec := httptest.NewRecorder()
	NewNodesHandler(repo, t.TempDir()).ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("缺开关值应 400, got %d", rec.Code)
	}
}
