package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/notify"
	"miaomiaowu/internal/storage"
)

type userConfigPayload struct {
	ForceSyncExternal       bool    `json:"force_sync_external"`
	MatchRule               string  `json:"match_rule"`
	SyncScope               string  `json:"sync_scope"`
	KeepNodeName            bool    `json:"keep_node_name"`
	CacheExpireMinutes      int     `json:"cache_expire_minutes"`
	EnableShortLink         bool    `json:"enable_short_link"`
	NodeOrder               []int64 `json:"node_order"`
	NodeNameFilter          string  `json:"node_name_filter"`
	AppendSubInfo           bool    `json:"append_sub_info"`
	ClientCompatibilityMode bool    `json:"client_compatibility_mode"`
	SilentMode              bool    `json:"silent_mode"`
	SilentModeTimeout       int     `json:"silent_mode_timeout"`
	EnableSubInfoNodes      bool    `json:"enable_sub_info_nodes"`
	SubInfoV2RayOnly        bool    `json:"sub_info_v2ray_only"`
	SubInfoExpirePrefix     string  `json:"sub_info_expire_prefix"`
	SubInfoTrafficPrefix    string  `json:"sub_info_traffic_prefix"`
	EnableSubTrafficHeader  bool    `json:"enable_sub_traffic_header"`
	// 安全配置
	LoginRateMaxAttempts    int  `json:"login_rate_max_attempts"`
	LoginRateWindow         int  `json:"login_rate_window"`
	LoginRateLockDuration   int  `json:"login_rate_lock_duration"`
	BruteForceEnabled       bool `json:"brute_force_enabled"`
	BruteForceMaxFailures   int  `json:"brute_force_max_failures"`
	BruteForceWindow        int  `json:"brute_force_window"`
	BruteForceBlockDuration int  `json:"brute_force_block_duration"`
	SubRateLimitEnabled     bool `json:"sub_rate_limit_enabled"`
	SubRateLimitMax         int  `json:"sub_rate_limit_max"`
	SubRateLimitWindow      int  `json:"sub_rate_limit_window"`
	SkipLocalIP             bool `json:"skip_local_ip"`
	BlockUnknownSubUA       bool `json:"block_unknown_subscription_ua"`
}

func defaultUserSettings() storage.UserSettings {
	return storage.UserSettings{
		ForceSyncExternal:  false,
		MatchRule:          "node_name",
		SyncScope:          "saved_only",
		KeepNodeName:       true,
		CacheExpireMinutes: 0,
		NodeOrder:          []int64{},
		NodeNameFilter:     "剩余|流量|到期|订阅|时间|重置",
		AppendSubInfo:      false,
	}
}

func buildUserConfigPayload(settings storage.UserSettings, sysCfg storage.SystemConfig) userConfigPayload {
	return userConfigPayload{
		ForceSyncExternal:       settings.ForceSyncExternal,
		MatchRule:               settings.MatchRule,
		SyncScope:               settings.SyncScope,
		KeepNodeName:            settings.KeepNodeName,
		CacheExpireMinutes:      settings.CacheExpireMinutes,
		EnableShortLink:         sysCfg.EnableShortLink,
		NodeOrder:               settings.NodeOrder,
		NodeNameFilter:          settings.NodeNameFilter,
		AppendSubInfo:           settings.AppendSubInfo,
		ClientCompatibilityMode: sysCfg.ClientCompatibilityMode,
		SilentMode:              sysCfg.SilentMode,
		SilentModeTimeout:       sysCfg.SilentModeTimeout,
		EnableSubInfoNodes:      sysCfg.EnableSubInfoNodes,
		SubInfoV2RayOnly:        sysCfg.SubInfoV2RayOnly,
		SubInfoExpirePrefix:     sysCfg.SubInfoExpirePrefix,
		SubInfoTrafficPrefix:    sysCfg.SubInfoTrafficPrefix,
		EnableSubTrafficHeader:  sysCfg.EnableSubTrafficHeader,
		LoginRateMaxAttempts:    sysCfg.LoginRateMaxAttempts,
		LoginRateWindow:         sysCfg.LoginRateWindow,
		LoginRateLockDuration:   sysCfg.LoginRateLockDuration,
		BruteForceEnabled:       sysCfg.BruteForceEnabled,
		BruteForceMaxFailures:   sysCfg.BruteForceMaxFailures,
		BruteForceWindow:        sysCfg.BruteForceWindow,
		BruteForceBlockDuration: sysCfg.BruteForceBlockDuration,
		SubRateLimitEnabled:     sysCfg.SubRateLimitEnabled,
		SubRateLimitMax:         sysCfg.SubRateLimitMax,
		SubRateLimitWindow:      sysCfg.SubRateLimitWindow,
		SkipLocalIP:             sysCfg.SkipLocalIP,
		BlockUnknownSubUA:       sysCfg.BlockUnknownSubUA,
	}
}

func NewUserConfigHandler(repo *storage.TrafficRepository) http.Handler {
	if repo == nil {
		panic("user config handler requires repository")
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		username := auth.UsernameFromContext(r.Context())
		if strings.TrimSpace(username) == "" {
			writeError(w, http.StatusUnauthorized, errors.New("unauthorized"))
			return
		}

		switch r.Method {
		case http.MethodGet:
			handleGetUserConfig(w, r, repo, username)
		case http.MethodPut:
			handleUpdateUserConfig(w, r, repo, username)
		default:
			writeError(w, http.StatusMethodNotAllowed, errors.New("only GET and PUT are supported"))
		}
	})
}

func handleGetUserConfig(w http.ResponseWriter, r *http.Request, repo *storage.TrafficRepository, username string) {
	// 获取系统配置
	systemConfig, err := repo.GetSystemConfig(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, fmt.Errorf("get system config: %w", err))
		return
	}

	settings, err := repo.GetUserSettings(r.Context(), username)
	if err != nil {
		if errors.Is(err, storage.ErrUserSettingsNotFound) {
			respondJSON(w, http.StatusOK, buildUserConfigPayload(defaultUserSettings(), systemConfig))
			return
		}
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	respondJSON(w, http.StatusOK, buildUserConfigPayload(settings, systemConfig))
}

func handleUpdateUserConfig(w http.ResponseWriter, r *http.Request, repo *storage.TrafficRepository, username string) {
	var payload userConfigPayload
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}

	// Validate match rule
	matchRule := strings.TrimSpace(payload.MatchRule)
	if matchRule == "" {
		matchRule = "node_name"
	}
	if matchRule != "node_name" && matchRule != "server_port" && matchRule != "type_server_port" && matchRule != "type_server_port_cred" {
		writeError(w, http.StatusBadRequest, errors.New("match_rule must be 'node_name', 'server_port', 'type_server_port', or 'type_server_port_cred'"))
		return
	}

	// Validate sync scope
	syncScope := strings.TrimSpace(payload.SyncScope)
	if syncScope == "" {
		syncScope = "saved_only"
	}
	if syncScope != "saved_only" && syncScope != "all" {
		writeError(w, http.StatusBadRequest, errors.New("sync_scope must be 'saved_only' or 'all'"))
		return
	}

	// Validate cache expire minutes
	cacheExpireMinutes := max(payload.CacheExpireMinutes, 0)

	settings := storage.UserSettings{
		Username:           username,
		ForceSyncExternal:  payload.ForceSyncExternal,
		MatchRule:          matchRule,
		SyncScope:          syncScope,
		KeepNodeName:       payload.KeepNodeName,
		CacheExpireMinutes: cacheExpireMinutes,
		NodeOrder:          payload.NodeOrder,
		NodeNameFilter:     payload.NodeNameFilter,
		AppendSubInfo:      payload.AppendSubInfo,
	}

	if err := repo.UpsertUserSettings(r.Context(), settings); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	// [安全] 全局系统配置(限流/防爆破/静默/兼容模式等)只有管理员能改。
	// 这个 /api/user/config 接口任意登录用户可达 —— 若不拦,普通用户就能关掉全站防爆破/登录限流
	// 再爆破管理员,或篡改全局兼容模式/静默模式。
	callerIsAdmin := false
	if u, uerr := repo.GetUser(r.Context(), username); uerr == nil && u.Role == storage.RoleAdmin {
		callerIsAdmin = true
	}

	oldSysCfg, _ := repo.GetSystemConfig(r.Context())
	systemConfig := oldSysCfg
	if callerIsAdmin {
		systemConfig.ClientCompatibilityMode = payload.ClientCompatibilityMode
		systemConfig.SilentMode = payload.SilentMode
		systemConfig.SilentModeTimeout = payload.SilentModeTimeout
		systemConfig.EnableSubInfoNodes = payload.EnableSubInfoNodes
		systemConfig.SubInfoV2RayOnly = payload.SubInfoV2RayOnly
		systemConfig.SubInfoExpirePrefix = payload.SubInfoExpirePrefix
		systemConfig.SubInfoTrafficPrefix = payload.SubInfoTrafficPrefix
		systemConfig.EnableShortLink = payload.EnableShortLink
		systemConfig.EnableSubTrafficHeader = payload.EnableSubTrafficHeader
		// 安全配置
		systemConfig.LoginRateMaxAttempts = payload.LoginRateMaxAttempts
		systemConfig.LoginRateWindow = payload.LoginRateWindow
		systemConfig.LoginRateLockDuration = payload.LoginRateLockDuration
		systemConfig.BruteForceEnabled = payload.BruteForceEnabled
		systemConfig.BruteForceMaxFailures = payload.BruteForceMaxFailures
		systemConfig.BruteForceWindow = payload.BruteForceWindow
		systemConfig.BruteForceBlockDuration = payload.BruteForceBlockDuration
		systemConfig.SubRateLimitEnabled = payload.SubRateLimitEnabled
		systemConfig.SubRateLimitMax = payload.SubRateLimitMax
		systemConfig.SubRateLimitWindow = payload.SubRateLimitWindow
		systemConfig.SkipLocalIP = payload.SkipLocalIP
		systemConfig.BlockUnknownSubUA = payload.BlockUnknownSubUA
	}

	if systemConfig.SilentModeTimeout <= 0 {
		systemConfig.SilentModeTimeout = 15
	}
	if systemConfig.SubInfoExpirePrefix == "" {
		systemConfig.SubInfoExpirePrefix = "📅过期时间"
	}
	if systemConfig.SubInfoTrafficPrefix == "" {
		systemConfig.SubInfoTrafficPrefix = "⌛剩余流量"
	}

	if err := repo.UpdateSystemConfig(r.Context(), systemConfig); err != nil {
		writeError(w, http.StatusInternalServerError, fmt.Errorf("update system config: %w", err))
		return
	}

	// 热更新安全组件配置
	if rl := GetLoginRateLimiter(); rl != nil {
		rl.UpdateConfig(systemConfig.LoginRateMaxAttempts, systemConfig.LoginRateWindow, systemConfig.LoginRateLockDuration)
		rl.SetSkipLocalIP(systemConfig.SkipLocalIP)
	}
	if bfp := GetBruteForceProtector(); bfp != nil {
		bfp.UpdateConfig(systemConfig.BruteForceEnabled, systemConfig.BruteForceMaxFailures, systemConfig.BruteForceWindow, systemConfig.BruteForceBlockDuration)
		bfp.SetSkipLocalIP(systemConfig.SkipLocalIP)
	}
	if srl := GetSubscriptionRateLimiter(); srl != nil {
		srl.UpdateConfig(systemConfig.SubRateLimitEnabled, systemConfig.SubRateLimitMax, systemConfig.SubRateLimitWindow)
		srl.SetSkipLocalIP(systemConfig.SkipLocalIP)
	}
	SetBlockUnknownSubscriptionUA(systemConfig.BlockUnknownSubUA)

	if oldSysCfg.SilentMode != systemConfig.SilentMode {
		if n := GetNotifier(); n != nil {
			status := "已关闭"
			if systemConfig.SilentMode {
				status = "已开启"
			}
			go func() {
				_ = n.Send(context.Background(), notify.Event{
					Type:    notify.EventSilentMode,
					Title:   "静默模式变更",
					Message: fmt.Sprintf("静默模式 %s", status),
				})
			}()
		}
	}

	respondJSON(w, http.StatusOK, buildUserConfigPayload(settings, systemConfig))
}
