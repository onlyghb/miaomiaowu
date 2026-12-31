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

func getUserConfigAs(t *testing.T, h http.Handler, user string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/user/config", nil)
	req = req.WithContext(auth.ContextWithUsername(context.Background(), user))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func putUserConfigAs(t *testing.T, h http.Handler, user, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPut, "/api/user/config", strings.NewReader(body))
	req = req.WithContext(auth.ContextWithUsername(context.Background(), user))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

// 安全 H1:/api/user/config 任意登录用户可达。普通用户不得借它改动全局安全或系统配置
// (否则可关掉全站防爆破/登录限流再爆破管理员,或篡改全局兼容模式/静默模式)。
func TestUserConfig_NonAdminCannotChangeGlobalSecurity(t *testing.T) {
	repo := relayTestRepo(t)
	ctx := context.Background()
	if err := repo.CreateUser(ctx, "admin", "", "", "x", storage.RoleAdmin, ""); err != nil {
		t.Fatalf("create admin: %v", err)
	}
	if err := repo.CreateUser(ctx, "bob", "", "", "x", "user", ""); err != nil {
		t.Fatalf("create user: %v", err)
	}

	// 已知基线:防爆破开启、不跳过本地 IP、客户端兼容模式关闭。
	base, _ := repo.GetSystemConfig(ctx)
	base.BruteForceEnabled = true
	base.SkipLocalIP = false
	base.ClientCompatibilityMode = false
	if err := repo.UpdateSystemConfig(ctx, base); err != nil {
		t.Fatalf("seed config: %v", err)
	}

	h := NewUserConfigHandler(repo)

	// 普通用户 bob 试图关掉防爆破 + 跳过本地 IP + 开启全局兼容模式，并附带已废弃的旧字段（应被静默忽略，不返回 400）。
	attack := `{"brute_force_enabled":false,"login_rate_max_attempts":0,` +
		`"sub_rate_limit_enabled":false,"skip_local_ip":true,` +
		`"client_compatibility_mode":true,` +
		`"proxy_groups_source_url":"http://169.254.169.254/","template_version":"v2"}`
	rec := putUserConfigAs(t, h, "bob", attack)
	if rec.Code != http.StatusOK {
		t.Fatalf("bob PUT status=%d body=%s", rec.Code, rec.Body.String())
	}

	after, _ := repo.GetSystemConfig(ctx)
	if !after.BruteForceEnabled {
		t.Errorf("越权:普通用户关掉了全局防爆破(BruteForceEnabled=false)")
	}
	if after.SkipLocalIP {
		t.Errorf("越权:普通用户改了 skip_local_ip")
	}
	if after.ClientCompatibilityMode {
		t.Errorf("越权:普通用户改了 client_compatibility_mode = true")
	}

	// 对照:管理员改同一字段应当生效(证明没把功能改废)。
	rec = putUserConfigAs(t, h, "admin", `{"brute_force_enabled":false,"client_compatibility_mode":true}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("admin PUT status=%d body=%s", rec.Code, rec.Body.String())
	}
	after, _ = repo.GetSystemConfig(ctx)
	if after.BruteForceEnabled {
		t.Errorf("管理员关闭防爆破未生效")
	}
	if !after.ClientCompatibilityMode {
		t.Errorf("管理员开启客户端兼容模式未生效")
	}
}

func TestUserConfig_GetDefaultSettings(t *testing.T) {
	repo := relayTestRepo(t)
	ctx := context.Background()
	if err := repo.CreateUser(ctx, "alice", "", "", "x", storage.RoleUser, ""); err != nil {
		t.Fatalf("create user: %v", err)
	}

	sysCfg, err := repo.GetSystemConfig(ctx)
	if err != nil {
		t.Fatalf("GetSystemConfig: %v", err)
	}
	sysCfg.EnableShortLink = true
	sysCfg.SilentMode = true
	sysCfg.SilentModeTimeout = 30
	sysCfg.LoginRateMaxAttempts = 7
	sysCfg.BlockUnknownSubUA = true
	if err := repo.UpdateSystemConfig(ctx, sysCfg); err != nil {
		t.Fatalf("UpdateSystemConfig: %v", err)
	}

	h := NewUserConfigHandler(repo)
	rec := getUserConfigAs(t, h, "alice")
	if rec.Code != http.StatusOK {
		t.Fatalf("GET default status=%d body=%s", rec.Code, rec.Body.String())
	}

	// Ensure node_order encodes as [] rather than null.
	if !strings.Contains(rec.Body.String(), `"node_order":[]`) {
		t.Fatalf("expected non-null empty node_order array in JSON, got: %s", rec.Body.String())
	}

	var got userConfigPayload
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("unmarshal GET default: %v", err)
	}
	if got.ForceSyncExternal != false || got.MatchRule != "node_name" || got.SyncScope != "saved_only" || !got.KeepNodeName {
		t.Errorf("unexpected default user settings: %+v", got)
	}
	if got.CacheExpireMinutes != 0 || got.NodeNameFilter != "剩余|流量|到期|订阅|时间|重置" || got.AppendSubInfo {
		t.Errorf("unexpected default filter/cache settings: %+v", got)
	}
	if got.NodeOrder == nil || len(got.NodeOrder) != 0 {
		t.Errorf("expected empty non-nil NodeOrder, got: %#v", got.NodeOrder)
	}
	if !got.EnableShortLink || !got.SilentMode || got.SilentModeTimeout != 30 || got.LoginRateMaxAttempts != 7 || !got.BlockUnknownSubUA {
		t.Errorf("system config fields not reflected in default GET: %+v", got)
	}
}

func TestUserConfig_GetExistingAndPutRoundTrip(t *testing.T) {
	repo := relayTestRepo(t)
	ctx := context.Background()
	if err := repo.CreateUser(ctx, "admin", "", "", "x", storage.RoleAdmin, ""); err != nil {
		t.Fatalf("create admin: %v", err)
	}
	if err := repo.CreateUser(ctx, "bob", "", "", "x", storage.RoleUser, ""); err != nil {
		t.Fatalf("create user: %v", err)
	}

	// Seed a non-endpoint notification field to verify PUT preserves it.
	seedCfg, err := repo.GetSystemConfig(ctx)
	if err != nil {
		t.Fatalf("GetSystemConfig: %v", err)
	}
	seedCfg.TelegramBotToken = "secret-bot-token"
	if err := repo.UpdateSystemConfig(ctx, seedCfg); err != nil {
		t.Fatalf("seed system config: %v", err)
	}

	h := NewUserConfigHandler(repo)

	// Admin PUT with custom user + system fields and zero/empty normalizable fields.
	putBody := `{
		"force_sync_external": true,
		"match_rule": "server_port",
		"sync_scope": "all",
		"keep_node_name": false,
		"cache_expire_minutes": 45,
		"enable_short_link": true,
		"node_order": [3, 1, 2],
		"node_name_filter": "test-filter",
		"append_sub_info": true,
		"client_compatibility_mode": true,
		"silent_mode": true,
		"silent_mode_timeout": 0,
		"enable_sub_info_nodes": true,
		"sub_info_v2ray_only": true,
		"sub_info_expire_prefix": "",
		"sub_info_traffic_prefix": "",
		"enable_sub_traffic_header": true,
		"login_rate_max_attempts": 8,
		"login_rate_window": 120,
		"login_rate_lock_duration": 600,
		"brute_force_enabled": true,
		"brute_force_max_failures": 9,
		"brute_force_window": 300,
		"brute_force_block_duration": 900,
		"sub_rate_limit_enabled": true,
		"sub_rate_limit_max": 20,
		"sub_rate_limit_window": 60,
		"skip_local_ip": true,
		"block_unknown_subscription_ua": true
	}`
	putRec := putUserConfigAs(t, h, "admin", putBody)
	if putRec.Code != http.StatusOK {
		t.Fatalf("admin PUT status=%d body=%s", putRec.Code, putRec.Body.String())
	}

	var putResp userConfigPayload
	if err := json.Unmarshal(putRec.Body.Bytes(), &putResp); err != nil {
		t.Fatalf("unmarshal PUT response: %v", err)
	}
	if putResp.SilentModeTimeout != 15 {
		t.Errorf("expected normalized SilentModeTimeout=15, got %d", putResp.SilentModeTimeout)
	}
	if putResp.SubInfoExpirePrefix != "📅过期时间" {
		t.Errorf("expected normalized SubInfoExpirePrefix, got %q", putResp.SubInfoExpirePrefix)
	}
	if putResp.SubInfoTrafficPrefix != "⌛剩余流量" {
		t.Errorf("expected normalized SubInfoTrafficPrefix, got %q", putResp.SubInfoTrafficPrefix)
	}
	if !reflect.DeepEqual(putResp.NodeOrder, []int64{3, 1, 2}) {
		t.Errorf("expected NodeOrder [3 1 2], got %v", putResp.NodeOrder)
	}

	// GET existing settings should round-trip identically to PUT response.
	getRec := getUserConfigAs(t, h, "admin")
	if getRec.Code != http.StatusOK {
		t.Fatalf("admin GET status=%d body=%s", getRec.Code, getRec.Body.String())
	}
	var getResp userConfigPayload
	if err := json.Unmarshal(getRec.Body.Bytes(), &getResp); err != nil {
		t.Fatalf("unmarshal GET response: %v", err)
	}
	if !reflect.DeepEqual(getResp, putResp) {
		t.Errorf("GET response mismatch PUT response:\nget=%+v\nput=%+v", getResp, putResp)
	}

	// Verify non-endpoint SystemConfig field was preserved.
	storedCfg, err := repo.GetSystemConfig(ctx)
	if err != nil {
		t.Fatalf("GetSystemConfig after PUT: %v", err)
	}
	if storedCfg.TelegramBotToken != "secret-bot-token" {
		t.Errorf("expected TelegramBotToken preserved, got %q", storedCfg.TelegramBotToken)
	}

	// Non-admin PUT updates personal settings while response still reflects existing system config.
	bobRec := putUserConfigAs(t, h, "bob", `{"match_rule":"type_server_port","sync_scope":"all","node_order":[9],"silent_mode":false,"login_rate_max_attempts":1}`)
	if bobRec.Code != http.StatusOK {
		t.Fatalf("bob PUT status=%d body=%s", bobRec.Code, bobRec.Body.String())
	}
	var bobResp userConfigPayload
	if err := json.Unmarshal(bobRec.Body.Bytes(), &bobResp); err != nil {
		t.Fatalf("unmarshal bob PUT response: %v", err)
	}
	if bobResp.MatchRule != "type_server_port" || bobResp.SyncScope != "all" || !reflect.DeepEqual(bobResp.NodeOrder, []int64{9}) {
		t.Errorf("bob personal settings not updated: %+v", bobResp)
	}
	if !bobResp.SilentMode || bobResp.LoginRateMaxAttempts != 8 {
		t.Errorf("bob response should retain admin system config, got SilentMode=%v LoginRateMaxAttempts=%d", bobResp.SilentMode, bobResp.LoginRateMaxAttempts)
	}
}
