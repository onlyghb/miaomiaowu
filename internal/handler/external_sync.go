package handler

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"miaomiaowu/internal/logger"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/singbox"
	"miaomiaowu/internal/storage"

	"gopkg.in/yaml.v3"
)

const defaultNodeNameFilterPattern = "剩余|流量|到期|订阅|时间|重置"

const externalSyncSelectionTTL = 10 * time.Minute

type externalSyncCandidate struct {
	ID               string `json:"id"`
	SubscriptionName string `json:"subscription_name"`
	Name             string `json:"name"`
	Protocol         string `json:"protocol"`
	Server           string `json:"server"`
	Port             any    `json:"port,omitempty"`
	node             storage.Node
}

type externalSyncSelectionSession struct {
	Username   string
	ExpiresAt  time.Time
	Candidates map[string]externalSyncCandidate
}

var externalSyncSelections = struct {
	sync.Mutex
	sessions map[string]externalSyncSelectionSession
}{sessions: make(map[string]externalSyncSelectionSession)}

type manualExternalSyncResult struct {
	UpdatedCount int
	Candidates   []externalSyncCandidate
}

func randomExternalSyncID() (string, error) {
	buffer := make([]byte, 16)
	if _, err := rand.Read(buffer); err != nil {
		return "", err
	}
	return hex.EncodeToString(buffer), nil
}

func storeExternalSyncSelection(username string, candidates []externalSyncCandidate) (string, error) {
	if len(candidates) == 0 {
		return "", nil
	}
	sessionID, err := randomExternalSyncID()
	if err != nil {
		return "", err
	}
	now := time.Now()
	items := make(map[string]externalSyncCandidate, len(candidates))
	for i := range candidates {
		id, err := randomExternalSyncID()
		if err != nil {
			return "", err
		}
		candidates[i].ID = id
		items[id] = candidates[i]
	}
	externalSyncSelections.Lock()
	defer externalSyncSelections.Unlock()
	for id, session := range externalSyncSelections.sessions {
		if now.After(session.ExpiresAt) {
			delete(externalSyncSelections.sessions, id)
		}
	}
	externalSyncSelections.sessions[sessionID] = externalSyncSelectionSession{
		Username: username, ExpiresAt: now.Add(externalSyncSelectionTTL), Candidates: items,
	}
	return sessionID, nil
}

func applyNodeNameFilterToProxies(proxies []any, filterRegex *regexp.Regexp, filterPattern string) ([]any, int) {
	if filterRegex == nil || len(proxies) == 0 {
		return proxies, 0
	}

	filteredProxies := make([]any, 0, len(proxies))
	filteredCount := 0

	for _, proxy := range proxies {
		if proxyMap, ok := proxy.(map[string]any); ok {
			proxyName, _ := proxyMap["name"].(string)
			if proxyName == "" {
				proxyName, _ = proxyMap["tag"].(string)
			}
			if proxyName != "" && filterRegex.MatchString(proxyName) {
				filteredCount++
				logger.Info("[外部订阅同步] 过滤节点", "name", proxyName, "pattern", filterPattern)
				continue
			}
		}
		filteredProxies = append(filteredProxies, proxy)
	}

	return filteredProxies, filteredCount
}

var (
	externalSyncMatchRuleDesc = map[string]string{
		"node_name":             "节点名称",
		"server_port":           "服务器:端口",
		"type_server_port":      "类型:服务器:端口",
		"type_server_port_cred": "类型:服务器:端口:凭据",
	}
	externalSyncScopeDesc = map[string]string{
		"saved_only": "仅同步已保存节点",
		"all":        "同步所有节点",
	}
)

func defaultUserSyncSettings() storage.UserSettings {
	return storage.UserSettings{
		MatchRule:         "node_name",
		SyncScope:         "saved_only",
		KeepNodeName:      true,
		ForceSyncExternal: false,
		NodeNameFilter:    defaultNodeNameFilterPattern,
	}
}

func loadUserSyncSettings(ctx context.Context, repo *storage.TrafficRepository, username, logPrefix string, includeUserInLog bool) storage.UserSettings {
	userSettings, err := repo.GetUserSettings(ctx, username)
	if err != nil {
		if logPrefix != "" {
			if includeUserInLog {
				logger.Info(logPrefix+" 获取用户设置失败，使用默认设置", "user", username, "error", err)
			} else {
				logger.Info(logPrefix+" 获取用户设置失败，使用默认设置", "error", err)
			}
		}
		return defaultUserSyncSettings()
	}
	return userSettings
}

func logExternalSyncConfig(logPrefix string, userSettings storage.UserSettings) {
	logger.Info(logPrefix+" 同步配置",
		"match_rule", userSettings.MatchRule,
		"match_rule_desc", externalSyncMatchRuleDesc[userSettings.MatchRule],
		"sync_scope", userSettings.SyncScope,
		"sync_scope_desc", externalSyncScopeDesc[userSettings.SyncScope],
		"keep_node_name", userSettings.KeepNodeName)
}

func persistExternalSubscriptionSyncResult(ctx context.Context, repo *storage.TrafficRepository, updatedSub storage.ExternalSubscription, nodeCount int) error {
	now := time.Now()
	updatedSub.LastSyncAt = &now
	updatedSub.NodeCount = nodeCount
	return repo.UpdateExternalSubscription(ctx, updatedSub)
}

type externalSyncBatchOptions struct {
	deferNewNodes  bool
	logPrefix      string
	onBeforeSub    func(index, total int, sub storage.ExternalSubscription)
	onSubError     func(index, total int, sub storage.ExternalSubscription, err error, elapsed time.Duration)
	onPersistError func(sub storage.ExternalSubscription, err error)
	onAfterSub     func(index, total int, sub storage.ExternalSubscription, nodeCount int)
}

type externalSyncBatchResult struct {
	totalNodes int
	candidates []externalSyncCandidate
}

func syncExternalSubscriptionBatch(
	ctx context.Context,
	repo *storage.TrafficRepository,
	subscribeDir, username string,
	subs []storage.ExternalSubscription,
	userSettings storage.UserSettings,
	opts externalSyncBatchOptions,
) externalSyncBatchResult {
	client := newSSRFSafeHTTPClient(30 * time.Second)
	var batch externalSyncBatchResult

	for i, sub := range subs {
		if opts.onBeforeSub != nil {
			opts.onBeforeSub(i+1, len(subs), sub)
		} else if opts.logPrefix != "" {
			logger.Info(opts.logPrefix+" 开始同步订阅", "index", i+1, "total", len(subs), "name", sub.Name)
		}

		subSyncStart := time.Now()
		nodeCount, updatedSub, candidates, err := syncSingleExternalSubscriptionWithSelection(ctx, client, repo, subscribeDir, username, sub, userSettings, opts.deferNewNodes)
		if err != nil {
			if opts.onSubError != nil {
				opts.onSubError(i+1, len(subs), sub, err, time.Since(subSyncStart))
			} else if opts.logPrefix != "" {
				logger.Info(opts.logPrefix+" 同步订阅失败", "index", i+1, "total", len(subs), "name", sub.Name, "error", err)
			}
			continue
		}

		batch.totalNodes += nodeCount
		batch.candidates = append(batch.candidates, candidates...)

		// Update last sync time and node count
		// Use updatedSub which contains traffic info from parseAndUpdateTrafficInfo
		if err := persistExternalSubscriptionSyncResult(ctx, repo, updatedSub, nodeCount); err != nil {
			if opts.onPersistError != nil {
				opts.onPersistError(sub, err)
			} else if opts.logPrefix != "" {
				logger.Info(opts.logPrefix+" 更新订阅同步时间失败", "name", sub.Name, "error", err)
			}
		}

		if opts.onAfterSub != nil {
			opts.onAfterSub(i+1, len(subs), sub, nodeCount)
		} else if opts.logPrefix != "" {
			logger.Info(opts.logPrefix+" 订阅同步完成", "index", i+1, "total", len(subs), "name", sub.Name, "node_count", nodeCount)
		}
	}

	return batch
}

// syncExternalSubscriptionsManual is for manual sync triggered by user - syncs ALL external subscriptions regardless of ForceSyncExternal setting
func syncExternalSubscriptionsManual(ctx context.Context, repo *storage.TrafficRepository, subscribeDir, username string) (manualExternalSyncResult, error) {
	var result manualExternalSyncResult
	if repo == nil || username == "" {
		return result, fmt.Errorf("invalid parameters")
	}

	const logPrefix = "[外部订阅同步-手动]"
	logger.Info(logPrefix+" 开始手动同步外部订阅", "user", username)

	// Get user settings to check match rule (but ignore ForceSyncExternal for manual sync)
	userSettings := loadUserSyncSettings(ctx, repo, username, logPrefix, false)
	logExternalSyncConfig(logPrefix, userSettings)

	// Get user's external subscriptions
	externalSubs, err := repo.ListExternalSubscriptions(ctx, username)
	if err != nil {
		logger.Info(logPrefix+" 获取外部订阅列表失败", "error", err)
		return result, fmt.Errorf("list external subscriptions: %w", err)
	}

	if len(externalSubs) == 0 {
		logger.Info(logPrefix+" 没有配置外部订阅，跳过同步", "user", username)
		return result, nil
	}

	logger.Info(logPrefix+" 外部订阅数量", "user", username, "count", len(externalSubs))

	batchResult := syncExternalSubscriptionBatch(ctx, repo, subscribeDir, username, externalSubs, userSettings, externalSyncBatchOptions{
		deferNewNodes: true,
		logPrefix:     logPrefix,
	})
	result.UpdatedCount = batchResult.totalNodes
	result.Candidates = batchResult.candidates

	logger.Info(logPrefix+" 同步完成", "user", username, "subscription_count", len(externalSubs), "total_nodes", batchResult.totalNodes)

	return result, nil
}

// syncExternalSubscriptions fetches nodes from all external subscriptions and updates the node table
func syncExternalSubscriptions(ctx context.Context, repo *storage.TrafficRepository, subscribeDir, username string) error {
	if repo == nil || username == "" {
		return fmt.Errorf("invalid parameters")
	}

	const logPrefix = "[外部订阅同步-自动]"
	logger.Info(logPrefix+" 用户 开始自动同步外部订阅", "user", username)

	// Get user settings to check match rule and ForceSyncExternal
	userSettings := loadUserSyncSettings(ctx, repo, username, logPrefix, false)
	logExternalSyncConfig(logPrefix, userSettings)

	// Get user's external subscriptions
	externalSubs, err := repo.ListExternalSubscriptions(ctx, username)
	if err != nil {
		logger.Info(logPrefix+" 获取外部订阅列表失败", "error", err)
		return fmt.Errorf("list external subscriptions: %w", err)
	}

	if len(externalSubs) == 0 {
		logger.Info(logPrefix+" 用户 没有配置外部订阅，跳过同步", "user", username)
		return nil
	}

	// If ForceSyncExternal is enabled, only sync subscriptions used in config files
	var subsToSync []storage.ExternalSubscription
	if userSettings.ForceSyncExternal {
		logger.Info(logPrefix + " 强制同步已开启，正在筛选配置文件中使用的订阅...")
		usedURLs, err := getUsedExternalSubscriptionURLs(ctx, repo, subscribeDir, username)
		if err != nil {
			logger.Info(logPrefix+" 获取配置文件中使用的订阅URL失败，将同步所有订阅", "error", err)
			subsToSync = externalSubs
		} else {
			// Filter subscriptions to only those used in config files
			for _, sub := range externalSubs {
				if _, used := usedURLs[sub.URL]; used {
					subsToSync = append(subsToSync, sub)
					logger.Info(logPrefix+" 订阅 在配置文件中被使用，将进行同步", "name", sub.Name)
				} else {
					logger.Info(logPrefix+" 订阅 未在配置文件中使用，跳过同步", "name", sub.Name)
				}
			}
			logger.Info(logPrefix+" 筛选完成", "sync_count", len(subsToSync), "total_count", len(externalSubs))
		}
	} else {
		subsToSync = externalSubs
	}

	if len(subsToSync) == 0 {
		logger.Info(logPrefix+" 用户 没有需要同步的订阅", "user", username)
		return nil
	}

	logger.Info(logPrefix+" 用户共有外部订阅需要同步", "user", username, "count", len(subsToSync))

	batchResult := syncExternalSubscriptionBatch(ctx, repo, subscribeDir, username, subsToSync, userSettings, externalSyncBatchOptions{
		deferNewNodes: false,
		logPrefix:     logPrefix,
		onPersistError: func(sub storage.ExternalSubscription, err error) {
			logger.Info(logPrefix+" 更新订阅 的同步时间失败", "name", sub.Name, "error", err)
		},
	})

	logger.Info(logPrefix+" 用户同步完成", "user", username, "subscription_count", len(subsToSync), "total_nodes", batchResult.totalNodes)

	return nil
}

// getUsedExternalSubscriptionURLs extracts all external subscription URLs used in user's subscribe files
func getUsedExternalSubscriptionURLs(ctx context.Context, repo *storage.TrafficRepository, subscribeDir, username string) (map[string]bool, error) {
	usedURLs := make(map[string]bool)

	if subscribeDir == "" {
		return usedURLs, fmt.Errorf("subscribe directory not configured")
	}

	// Get all subscribe files for the user
	allFiles, err := repo.ListSubscribeFiles(ctx)
	if err != nil {
		return nil, fmt.Errorf("list subscribe files: %w", err)
	}

	// Read each YAML file from the subscribe directory
	for _, file := range allFiles {
		// Read the YAML file from disk
		filePath := fmt.Sprintf("%s/%s", subscribeDir, file.Filename)
		content, err := os.ReadFile(filePath)
		if err != nil {
			logger.Info("[External Sync] Failed to read file", "value", filePath, "error", err)
			continue
		}

		// Parse YAML content
		var yamlContent map[string]any
		if err := yaml.Unmarshal(content, &yamlContent); err != nil {
			logger.Info("[External Sync] Failed to parse YAML for file", "name", file.Name, "error", err)
			continue
		}

		// Extract proxy-providers URLs
		if proxyProviders, ok := yamlContent["proxy-providers"].(map[string]any); ok {
			for _, provider := range proxyProviders {
				if providerMap, ok := provider.(map[string]any); ok {
					if url, ok := providerMap["url"].(string); ok && url != "" {
						usedURLs[url] = true
						logger.Info("[External Sync] Found used subscription URL in file", "name", file.Name, "param", url)
					}
				}
			}
		}
	}

	return usedURLs, nil
}

// syncSingleExternalSubscription fetches and syncs nodes from a single external subscription
// Returns: node count, updated subscription info, error
func syncSingleExternalSubscription(ctx context.Context, client *http.Client, repo *storage.TrafficRepository, subscribeDir, username string, sub storage.ExternalSubscription, settings storage.UserSettings) (int, storage.ExternalSubscription, error) {
	count, updatedSub, _, err := syncSingleExternalSubscriptionWithSelection(ctx, client, repo, subscribeDir, username, sub, settings, false)
	return count, updatedSub, err
}

// nodeCredentialKey 从 clash 配置里提取能区分不同用户的凭据字段,拼成一个稳定的 key。
// 不同协议凭据字段不同(vmess/vless/tuic 用 uuid,trojan/ss 用 password,mieru 用
// username+password),这里把常见的都收进来 —— 同 server:port 下,凭据不同即不同用户。
func nodeCredentialKey(cfg map[string]any) string {
	var parts []string
	for _, k := range []string{"uuid", "password", "username", "auth-str", "auth_str", "psk", "token"} {
		if v, ok := cfg[k]; ok {
			if s := fmt.Sprintf("%v", v); s != "" {
				parts = append(parts, k+"="+s)
			}
		}
	}
	return strings.Join(parts, "&")
}

func syncSingleExternalSubscriptionWithSelection(ctx context.Context, client *http.Client, repo *storage.TrafficRepository, subscribeDir, username string, sub storage.ExternalSubscription, settings storage.UserSettings, deferNewNodes bool) (int, storage.ExternalSubscription, []externalSyncCandidate, error) {
	var candidates []externalSyncCandidate
	matchRule := settings.MatchRule
	syncScope := settings.SyncScope
	keepNodeName := settings.KeepNodeName

	logger.Info("[外部订阅同步] 开始获取订阅内容", "name", sub.Name, "url", sub.URL)

	if err := validateFetchURL(sub.URL); err != nil {
		return 0, sub, nil, err
	}
	// Fetch subscription content
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, sub.URL, nil)
	if err != nil {
		logger.Info("[外部订阅同步] 创建HTTP请求失败", "error", err)
		return 0, sub, nil, fmt.Errorf("create request: %w", err)
	}

	// 使用订阅保存的 User-Agent，如果为空则使用默认值
	userAgent := strings.TrimSpace(sub.UserAgent)
	if userAgent == "" {
		userAgent = defaultSingboxFetchUserAgent
	}
	req.Header.Set("User-Agent", userAgent)
	logger.Info("[外部订阅同步] 使用 User-Agent", "user_agent", userAgent)

	resp, err := client.Do(req)
	if err != nil {
		logger.Info("[外部订阅同步] 请求订阅URL失败", "error", err)
		return 0, sub, nil, fmt.Errorf("fetch subscription: %w", err)
	}
	defer resp.Body.Close()

	logger.Info("[外部订阅同步] HTTP响应状态码", "status_code", resp.StatusCode)

	if resp.StatusCode != http.StatusOK {
		logger.Info("[外部订阅同步] 订阅返回非200状态码", "status_code", resp.StatusCode)
		return 0, sub, nil, fmt.Errorf("unexpected status code: %d", resp.StatusCode)
	}

	// Parse subscription-userinfo header if present
	if userInfo := resp.Header.Get("subscription-userinfo"); userInfo != "" {
		logger.Info("[外部订阅同步] 发现流量信息头，开始解析...")
		parseAndUpdateTrafficInfo(ctx, repo, &sub, userInfo)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxFetchBodyBytes+1))
	if err != nil {
		logger.Info("[外部订阅同步] 读取响应内容失败", "error", err)
		return 0, sub, nil, fmt.Errorf("read response body: %w", err)
	}
	if len(body) > maxFetchBodyBytes {
		return 0, sub, nil, errors.New("subscription content exceeds 10MB limit")
	}

	logger.Info("[外部订阅同步] 成功获取订阅内容", "size", len(body))

	var proxies []any

	// 首先尝试解析为 sing-box JSON 格式
	if sbNodes, _, ok := singbox.ExtractNodesFromSingboxConfig(body); ok && len(sbNodes) > 0 {
		for _, node := range sbNodes {
			proxies = append(proxies, node)
		}
		logger.Info("[外部订阅同步] 解析为 sing-box JSON 格式", "name", sub.Name, "count", len(proxies))
	}

	// 如果不是 sing-box JSON，尝试解析为 YAML (Clash 格式)
	if len(proxies) == 0 {
		var yamlContent map[string]any
		if err := yaml.Unmarshal(body, &yamlContent); err == nil {
			// YAML 解析成功，提取 proxies
			if p, ok := yamlContent["proxies"].([]any); ok && len(p) > 0 {
				proxies = p
				logger.Info("[外部订阅同步] 解析为 Clash YAML 格式", "name", sub.Name, "count", len(proxies))
			}
		}
	}

	// 如果 YAML 解析失败或没有 proxies，尝试 v2ray 格式 (base64 编码的 URI 列表)
	if len(proxies) == 0 {
		logger.Info("[外部订阅同步] 尝试解析为 v2ray 格式", "name", sub.Name)
		v2rayProxies, err := ParseV2raySubscription(string(body))
		if err == nil && len(v2rayProxies) > 0 {
			// 将 map[string]any 转换为 []any
			for _, p := range v2rayProxies {
				proxies = append(proxies, p)
			}
			logger.Info("[外部订阅同步] 解析为 v2ray 格式成功", "name", sub.Name, "count", len(proxies))
		}
	}

	if len(proxies) == 0 {
		logger.Info("[外部订阅同步] 订阅中未找到节点(proxies)数据")
		return 0, sub, nil, fmt.Errorf("no proxies found in subscription")
	}

	logger.Info("[外部订阅同步] 解析到节点", "name", sub.Name, "count", len(proxies))

	// Apply node name filter if configured
	nodeNameFilter := strings.TrimSpace(settings.NodeNameFilter)
	var filterRegex *regexp.Regexp
	if nodeNameFilter != "" {
		filterRegex, err = regexp.Compile(nodeNameFilter)
		if err != nil {
			logger.Info("[外部订阅同步] 节点名称过滤正则表达式无效，跳过过滤", "pattern", nodeNameFilter, "error", err)
		} else {
			filteredProxies, filteredCount := applyNodeNameFilterToProxies(proxies, filterRegex, nodeNameFilter)
			if filteredCount > 0 {
				logger.Info("[外部订阅同步] 节点过滤完成", "filtered_count", filteredCount, "remaining_count", len(filteredProxies))
			}
			proxies = filteredProxies
		}
	}

	// Build subscription info suffix for node names
	subInfoSuffix := ""
	if settings.AppendSubInfo && (sub.Total > 0 || sub.Expire != nil) {
		subInfoSuffix = buildSubInfoSuffix(sub)
	}

	// Convert to storage.Node format
	nodesToUpdate := make([]storage.Node, 0, len(proxies))
	// 与 nodesToUpdate 对齐：机场下发的原始节点名（尚未加展示前缀、也未加流量后缀）。
	remoteOriginals := make([]string, 0, len(proxies))

	for _, proxy := range proxies {
		proxyMap, ok := proxy.(map[string]any)
		if !ok {
			continue
		}

		proxyName, _ := proxyMap["name"].(string)
		if proxyName == "" {
			proxyName, _ = proxyMap["tag"].(string)
		}
		if proxyName == "" {
			continue
		}

		// 机场原始名。展示前缀只在后面拼到 NodeName 上，匹配仍用这个原始名。
		remoteOriginal := proxyName
		// 空前缀时名字与原来一致；已有此前缀则不再叠加。
		proxyName = applyNamePrefix(sub.NamePrefix, proxyName)
		proxyMap["name"] = proxyName

		// Append subscription info to node name
		if subInfoSuffix != "" {
			proxyName += subInfoSuffix
			proxyMap["name"] = proxyName
		}

		// Convert proxy to canonical sing-box JSON (outbound or endpoint) for storage
		var sbConfigJSON string
		var resourceKind string
		var protocol string
		if singbox.LooksLikeSingboxConfig(proxyMap) {
			proxyMap["tag"] = proxyName
			delete(proxyMap, "name")
			rawBytes, marshalErr := json.Marshal(proxyMap)
			if marshalErr != nil {
				continue
			}
			validated, valErr := singbox.ValidateNodeJSON(string(rawBytes), "")
			if valErr != nil {
				logger.Warn("[外部订阅同步] 节点 sing-box 配置校验失败，跳过", "node_name", proxyName, "error", valErr)
				continue
			}
			sbConfigJSON = string(rawBytes)
			resourceKind = validated.ResourceKind
			protocol = validated.Protocol
		} else {
			sbMap, kind, convErr := singbox.ConvertClashProxyToSingbox(proxyMap)
			if convErr != nil {
				logger.Warn("[外部订阅同步] 节点转换为 sing-box 配置失败，跳过", "node_name", proxyName, "error", convErr)
				continue
			}
			sbMap["tag"] = proxyName
			rawBytes, marshalErr := json.Marshal(sbMap)
			if marshalErr != nil {
				continue
			}
			sbConfigJSON = string(rawBytes)
			resourceKind = kind
			protocol, _ = sbMap["type"].(string)
		}
		if protocol == "" {
			protocol = "unknown"
		}

		node := storage.Node{
			Username:      username,
			RawURL:        sub.URL, // Save external subscription URL for tracking
			NodeName:      proxyName,
			Protocol:      protocol,
			ParsedConfig:  sbConfigJSON,
			SingboxConfig: sbConfigJSON,
			ResourceKind:  resourceKind,
			Enabled:       true,
			Tag:           sub.Name, // Use external subscription name as tag
			Tags:          []string{sub.Name},
		}

		nodesToUpdate = append(nodesToUpdate, node)
		remoteOriginals = append(remoteOriginals, remoteOriginal)
	}

	if len(nodesToUpdate) == 0 {
		logger.Info("[外部订阅同步] 没有有效的节点可以同步")
		return 0, sub, nil, fmt.Errorf("no valid nodes to sync")
	}

	logger.Info("[外部订阅同步] 准备同步节点", "count", len(nodesToUpdate))

	// Get existing nodes once
	existingNodes, err := repo.ListNodes(ctx, username)
	if err != nil {
		logger.Info("[外部订阅同步] 获取已保存节点列表失败", "error", err)
		return 0, sub, nil, fmt.Errorf("list existing nodes: %w", err)
	}

	logger.Info("[外部订阅同步] 数据库中已有节点", "count", len(existingNodes))

	// Cleanup previously synced nodes from this subscription that match current name filter.
	// This keeps DB state consistent with filtering rules even when those nodes were synced before.
	if filterRegex != nil {
		remainingNodes := make([]storage.Node, 0, len(existingNodes))
		removedByFilterCount := 0

		for _, existing := range existingNodes {
			// 过滤仍针对机场原始节点名。去掉已写入的前缀后再匹配，避免前缀里的「订阅」等词误删节点。
			// 前缀为空时比较的字符串与原来相同。旧前缀和新前缀都试一次，换前缀后历史节点不会被误删。
			filterName := nodeNameWithoutPrefix(sub.NamePrefix, existing.NodeName)
			if filterName == existing.NodeName {
				filterName = nodeNameWithoutPrefix(sub.AppliedNamePrefix, existing.NodeName)
			}
			if existing.RawURL == sub.URL && filterRegex.MatchString(filterName) {
				if err := repo.DeleteNodeForSync(ctx, existing.ID, username); err != nil {
					logger.Info("[外部订阅同步] 删除已过滤历史节点失败", "node_name", existing.NodeName, "id", existing.ID, "error", err)
					remainingNodes = append(remainingNodes, existing)
					continue
				}
				removedByFilterCount++
				logger.Info("[外部订阅同步] 删除已过滤历史节点", "node_name", existing.NodeName, "id", existing.ID)
				continue
			}
			remainingNodes = append(remainingNodes, existing)
		}

		if removedByFilterCount > 0 {
			logger.Info("[外部订阅同步] 清理历史过滤节点完成", "removed_count", removedByFilterCount)
		}
		existingNodes = remainingNodes
	}

	// Sync nodes to database (replace nodes based on match rule)
	syncedCount := 0
	updatedCount := 0
	createdCount := 0
	skippedCount := 0
	touchedNodeIDs := make(map[int64]bool)
	displayRenameFailed := false
	// 同一订阅里、原始名相同的多余节点（无前缀 + 有前缀，或旧前缀 + 新前缀）。更新成功后再删。
	var prefixDuplicateIDs []int64
	// 同步节点到数据库

	for nodeIdx, node := range nodesToUpdate {
		var existingNode *storage.Node
		remoteOriginal := ""
		if nodeIdx < len(remoteOriginals) {
			remoteOriginal = remoteOriginals[nodeIdx]
		}
		var nameMatchDuplicateIDs []int64

		// Parse new node's sing-box config for matching
		var newNodeConfig map[string]any
		if err := json.Unmarshal([]byte(node.SingboxConfig), &newNodeConfig); err != nil {
			continue
		}

		newServer, newPortInt := singbox.ExtractServerPort(newNodeConfig)
		var newPort any
		if newPortInt > 0 {
			newPort = newPortInt
		}
		newType, _ := newNodeConfig["type"].(string)

		// Match based on rule
		switch matchRule {
		case "type_server_port":
			// Match by type:server:port
			matchKey := fmt.Sprintf("%s:%s:%v", newType, newServer, newPort)
			if newServer != "" && newPort != nil && newType != "" {
				existingNode = matchExternalNodeByEndpoint(existingNodes, matchRule, newType, newServer, newPortInt, "")
				if existingNode != nil {
					logger.Info("[外部订阅同步] 节点 按 type:server:port 匹配成功 -> 已有节点", "node_name", node.NodeName, "param", matchKey, "node_name", existingNode.NodeName)
				} else {
					logger.Info("[外部订阅同步] 节点 按 type:server:port 未找到匹配", "node_name", node.NodeName, "param", matchKey)
				}
			}
		case "server_port":
			// Match by server:port
			matchKey := fmt.Sprintf("%s:%v", newServer, newPort)
			if newServer != "" && newPort != nil {
				existingNode = matchExternalNodeByEndpoint(existingNodes, matchRule, newType, newServer, newPortInt, "")
				if existingNode != nil {
					logger.Info("[外部订阅同步] 节点 按 server:port 匹配成功 -> 已有节点", "node_name", node.NodeName, "param", matchKey, "node_name", existingNode.NodeName)
				} else {
					logger.Info("[外部订阅同步] 节点 按 server:port 未找到匹配", "node_name", node.NodeName, "param", matchKey)
				}
			}
		case "type_server_port_cred":
			// Match by type:server:port + 凭据(uuid/password/username 等)。
			// 用于一个端口被上游分配给多个用户的场景(issue #113):仅靠 type:server:port
			// 会把 a、b 两个用户的同端口节点混为一个,同步 a 时覆盖掉 b。带上凭据即可区分。
			newCred := nodeCredentialKey(newNodeConfig)
			matchKey := fmt.Sprintf("%s:%s:%v#%s", newType, newServer, newPort, newCred)
			if newServer != "" && newPort != nil && newType != "" {
				existingNode = matchExternalNodeByEndpoint(existingNodes, matchRule, newType, newServer, newPortInt, newCred)
				if existingNode != nil {
					logger.Info("[外部订阅同步] 节点 按 type:server:port:凭据 匹配成功 -> 已有节点", "node_name", node.NodeName, "param", matchKey, "matched_node", existingNode.NodeName)
				} else {
					logger.Info("[外部订阅同步] 节点 按 type:server:port:凭据 未找到匹配", "node_name", node.NodeName, "param", matchKey)
				}
			}
		default:
			// 默认按节点名。有展示前缀时，同一订阅里「原始名完全相同」的旧展示名也是同一节点。
			existingNode, nameMatchDuplicateIDs = matchExternalNodeByName(existingNodes, sub.URL, node.NodeName, remoteOriginal, sub.AppliedNamePrefix, sub.NamePrefix)
			if existingNode != nil {
				logger.Info("[外部订阅同步] 节点 按名称匹配成功", "node_name", node.NodeName, "matched_node", existingNode.NodeName)
			} else {
				logger.Info("[外部订阅同步] 节点 按名称未找到匹配", "node_name", node.NodeName)
			}
		}

		if existingNode != nil {
			// Update existing node
			oldNodeName := existingNode.NodeName

			// Update node fields from external subscription
			existingNode.RawURL = node.RawURL
			existingNode.Protocol = node.Protocol
			existingNode.ParsedConfig = node.ParsedConfig
			existingNode.SingboxConfig = node.SingboxConfig
			existingNode.ResourceKind = node.ResourceKind
			existingNode.Enabled = node.Enabled
			existingNode.Tag = node.Tag
			existingNode.Tags = node.Tags

			// KeepNodeName 只保住用户真正改过的本地名。
			// 旧展示名（无前缀，或旧/新前缀 + 机场原始名）不是自定义名，要改成当前前缀。
			renameToDisplay := !keepNodeName || shouldRenameManagedPrefix(oldNodeName, remoteOriginal, sub.AppliedNamePrefix, sub.NamePrefix)
			if renameToDisplay {
				existingNode.NodeName = node.NodeName
				if oldNodeName != node.NodeName {
					logger.Info("[外部订阅同步] 更新节点名称 ->", "value", oldNodeName, "node_name", node.NodeName)
				}
			} else {
				logger.Info("[外部订阅同步] 保留原节点名称 (外部订阅名称)", "value", oldNodeName, "node_name", node.NodeName)
				// 更新 SingboxConfig 和 ParsedConfig 中的 tag 字段为保留的节点名称
				existingNode.SingboxConfig = singbox.RewriteTag(existingNode.SingboxConfig, oldNodeName)
				existingNode.ParsedConfig = singbox.RewriteTag(existingNode.ParsedConfig, oldNodeName)
			}

			_, err := repo.UpdateNode(ctx, *existingNode)
			if err != nil {
				logger.Info("[外部订阅同步] 更新节点 失败", "node_name", existingNode.NodeName, "error", err)
				displayRenameFailed = true
				continue
			}

			touchedNodeIDs[existingNode.ID] = true
			if len(nameMatchDuplicateIDs) > 0 {
				prefixDuplicateIDs = append(prefixDuplicateIDs, nameMatchDuplicateIDs...)
			}
			logger.Info("[外部订阅同步] 成功更新节点 (ID)", "node_name", existingNode.NodeName, "id", existingNode.ID)

			syncedCount++
			updatedCount++
		} else {
			// New node not found in existing nodes
			if deferNewNodes {
				candidate := externalSyncCandidate{
					SubscriptionName: sub.Name, Name: node.NodeName,
					Protocol: node.Protocol, node: node,
				}
				candidate.Server = newServer
				candidate.Port = newPort
				candidates = append(candidates, candidate)
				continue
			}
			// Check sync scope: only create new nodes if syncScope is "all"
			if syncScope == "all" {
				createdNode, err := repo.CreateNode(ctx, node)
				if err != nil {
					logger.Info("[外部订阅同步] 创建新节点 失败", "node_name", node.NodeName, "error", err)
					continue
				}
				touchedNodeIDs[createdNode.ID] = true
				logger.Info("[外部订阅同步] 成功创建新节点", "node_name", node.NodeName)
				syncedCount++
				createdCount++
			} else {
				logger.Info("[外部订阅同步] 跳过新节点 (同步范围: 仅已保存节点)", "node_name", node.NodeName)
				skippedCount++
			}
		}
	}

	logger.Info("[外部订阅同步] 订阅同步完成", "name", sub.Name, "synced_count", syncedCount, "total_count", len(nodesToUpdate), "updated", updatedCount, "created", createdCount, "skipped", skippedCount)

	// 清理同一原始名的多余副本
	if len(prefixDuplicateIDs) > 0 {
		seenDup := make(map[int64]bool, len(prefixDuplicateIDs))
		for _, id := range prefixDuplicateIDs {
			if id == 0 || seenDup[id] || touchedNodeIDs[id] {
				continue
			}
			seenDup[id] = true
			dupName := ""
			for _, existing := range existingNodes {
				if existing.ID == id {
					dupName = existing.NodeName
					break
				}
			}
			if err := repo.DeleteNodeForSync(ctx, id, username); err != nil {
				logger.Info("[外部订阅同步] 删除前缀重复节点失败", "node_name", dupName, "id", id, "error", err)
				continue
			}
			touchedNodeIDs[id] = true
			logger.Info("[外部订阅同步] 删除前缀重复节点", "node_name", dupName, "id", id)
		}
	}

	// 清理该外部订阅中已不存在的节点（仅 syncScope=all），保证聚合订阅能随源节点减少而减少
	if syncScope == "all" {
		removedOrphans := 0
		for _, existing := range existingNodes {
			if existing.RawURL != sub.URL {
				continue
			}
			if touchedNodeIDs[existing.ID] {
				continue
			}
			if err := repo.DeleteNodeForSync(ctx, existing.ID, username); err != nil {
				logger.Info("[外部订阅同步] 删除失效节点失败", "node_name", existing.NodeName, "id", existing.ID, "error", err)
				continue
			}
			touchedNodeIDs[existing.ID] = true
			removedOrphans++
			logger.Info("[外部订阅同步] 删除失效节点", "node_name", existing.NodeName, "id", existing.ID)
		}
		if removedOrphans > 0 {
			logger.Info("[外部订阅同步] 清理失效节点完成", "name", sub.Name, "removed_count", removedOrphans)
		}
	}

	// 节点展示名都写成功后，才把「已应用前缀」推进到当前期望值。
	// 还有没改掉的旧前缀节点时先留着，下次同步仍能按旧前缀对上原始名。
	if !displayRenameFailed && !untouchedAppliedPrefixRemains(existingNodes, sub, touchedNodeIDs) {
		sub.AppliedNamePrefix = sub.NamePrefix
	}

	return syncedCount, sub, candidates, nil
}

func matchExternalNodeByEndpoint(existingNodes []storage.Node, matchRule, newType, newServer string, newPort int, newCred string) *storage.Node {
	if newServer == "" || newPort <= 0 {
		return nil
	}
	requireType := matchRule == "type_server_port" || matchRule == "type_server_port_cred"
	requireCred := matchRule == "type_server_port_cred"
	if requireType && newType == "" {
		return nil
	}
	for i := range existingNodes {
		var existingConfig map[string]any
		if err := json.Unmarshal([]byte(existingNodes[i].SingboxConfig), &existingConfig); err != nil {
			continue
		}
		// 使用解析IP前的域名匹配
		existingServer, existingPortInt := singbox.ExtractServerPort(existingConfig)
		if existingNodes[i].OriginalServer != "" {
			existingServer = existingNodes[i].OriginalServer
		}
		if existingServer != newServer || existingPortInt != newPort {
			continue
		}
		if requireType {
			existingType, _ := existingConfig["type"].(string)
			if existingType != newType {
				continue
			}
		}
		if requireCred && nodeCredentialKey(existingConfig) != newCred {
			continue
		}
		return &existingNodes[i]
	}
	return nil
}

type parsedTrafficField struct {
	value   int64
	set     bool
	isFloat bool
	rawErr  string
	err     error
}

type parsedTrafficInfo struct {
	upload      parsedTrafficField
	download    parsedTrafficField
	total       parsedTrafficField
	expire      *time.Time
	expireFloat bool
}

func parseTrafficInt64(value string, allowFloat bool) (int64, bool, error) {
	if v, err := strconv.ParseInt(value, 10, 64); err == nil {
		return v, false, nil
	} else if allowFloat {
		if f, ferr := strconv.ParseFloat(value, 64); ferr == nil {
			return int64(f), true, nil
		} else {
			return 0, false, ferr
		}
	} else {
		return 0, false, err
	}
}

func parseTrafficInfoFields(userInfo string, allowFloat bool) parsedTrafficInfo {
	var info parsedTrafficInfo
	parts := strings.SplitSeq(userInfo, ";")

	for part := range parts {
		part = strings.TrimSpace(part)
		kv := strings.SplitN(part, "=", 2)
		if len(kv) != 2 {
			continue
		}

		key := strings.TrimSpace(kv[0])
		value := strings.TrimSpace(kv[1])

		switch key {
		case "upload":
			if v, isFloat, err := parseTrafficInt64(value, allowFloat); err == nil {
				info.upload = parsedTrafficField{value: v, set: true, isFloat: isFloat}
			} else {
				info.upload.rawErr = value
				info.upload.err = err
			}
		case "download":
			if v, isFloat, err := parseTrafficInt64(value, allowFloat); err == nil {
				info.download = parsedTrafficField{value: v, set: true, isFloat: isFloat}
			} else {
				info.download.rawErr = value
				info.download.err = err
			}
		case "total":
			if v, isFloat, err := parseTrafficInt64(value, allowFloat); err == nil {
				info.total = parsedTrafficField{value: v, set: true, isFloat: isFloat}
			} else {
				info.total.rawErr = value
				info.total.err = err
			}
		case "expire":
			// 修复remnawave永不过期expire值为0导致过期时间错误设置为1970-01-01
			if v, isFloat, err := parseTrafficInt64(value, allowFloat); err == nil && v > 0 {
				expireTime := time.Unix(v, 0)
				info.expire = &expireTime
				info.expireFloat = isFloat
			}
		}
	}

	return info
}

// ParseTrafficInfoHeader parses subscription-userinfo header and returns traffic info
// Format: upload=0; download=685404160; total=1073741824; expire=1705276800
// This function only parses the header, does not update database
func ParseTrafficInfoHeader(userInfo string) (upload, download, total int64, expire *time.Time) {
	info := parseTrafficInfoFields(userInfo, false)
	return info.upload.value, info.download.value, info.total.value, info.expire
}

// parseAndUpdateTrafficInfo parses subscription-userinfo header and updates traffic info
// Format: upload=0; download=685404160; total=1073741824; expire=1705276800
func parseAndUpdateTrafficInfo(ctx context.Context, repo *storage.TrafficRepository, sub *storage.ExternalSubscription, userInfo string) {
	logger.Info("[External Sync] Parsing traffic info for subscription ()", "name", sub.Name, "url", sub.URL)
	logger.Info("[External Sync] Raw subscription-userinfo", "value", userInfo)

	info := parseTrafficInfoFields(userInfo, true)

	if info.upload.set {
		sub.Upload = info.upload.value
		if info.upload.isFloat {
			logger.Info("[外部订阅同步] 解析上传流量(浮点)", "bytes", sub.Upload, "mb", float64(sub.Upload)/(1024*1024))
		} else {
			logger.Info("[外部订阅同步] 解析上传流量", "bytes", sub.Upload, "mb", float64(sub.Upload)/(1024*1024))
		}
	} else if info.upload.err != nil {
		logger.Info("[外部订阅同步] 解析上传流量失败", "value", info.upload.rawErr, "error", info.upload.err)
	}

	if info.download.set {
		sub.Download = info.download.value
		if info.download.isFloat {
			logger.Info("[外部订阅同步] 解析下载流量(浮点)", "bytes", sub.Download, "mb", float64(sub.Download)/(1024*1024))
		} else {
			logger.Info("[外部订阅同步] 解析下载流量", "bytes", sub.Download, "mb", float64(sub.Download)/(1024*1024))
		}
	} else if info.download.err != nil {
		logger.Info("[外部订阅同步] 解析下载流量失败", "value", info.download.rawErr, "error", info.download.err)
	}

	if info.total.set {
		sub.Total = info.total.value
		if info.total.isFloat {
			logger.Info("[外部订阅同步] 解析总流量(浮点)", "bytes", sub.Total, "gb", float64(sub.Total)/(1024*1024*1024))
		} else {
			logger.Info("[外部订阅同步] 解析总流量", "bytes", sub.Total, "gb", float64(sub.Total)/(1024*1024*1024))
		}
	} else if info.total.err != nil {
		logger.Info("[外部订阅同步] 解析总流量失败", "value", info.total.rawErr, "error", info.total.err)
	}

	if info.expire != nil {
		sub.Expire = info.expire
		if info.expireFloat {
			logger.Info("[外部订阅同步] 解析过期时间(浮点)", "expire", info.expire.Format("2006-01-02 15:04:05"))
		} else {
			logger.Info("[外部订阅同步] 解析过期时间", "expire", info.expire.Format("2006-01-02 15:04:05"))
		}
	}

	// Update subscription in database
	if err := repo.UpdateExternalSubscription(ctx, *sub); err != nil {
		logger.Info("[外部订阅同步] 更新订阅流量信息失败", "name", sub.Name, "error", err)
	} else {
		logger.Info("[外部订阅同步] 更新订阅流量信息成功", "name", sub.Name)
		logger.Info("[外部订阅同步] 上传流量", "bytes", sub.Upload, "mb", float64(sub.Upload)/(1024*1024))
		logger.Info("[外部订阅同步] 下载流量", "bytes", sub.Download, "mb", float64(sub.Download)/(1024*1024))
		logger.Info("[外部订阅同步] 总流量", "bytes", sub.Total, "gb", float64(sub.Total)/(1024*1024*1024))
		logger.Info("[外部订阅同步] 已用流量", "bytes", sub.Upload+sub.Download, "gb", float64(sub.Upload+sub.Download)/(1024*1024*1024))
		if sub.Expire != nil {
			logger.Info("[外部订阅同步] 过期时间", "expire", sub.Expire.Format("2006-01-02 15:04:05"))
		}
	}
}

// SyncExternalSubscriptionsHandler is an HTTP handler for manually triggering external subscription sync
type SyncExternalSubscriptionsHandler struct {
	repo         *storage.TrafficRepository
	subscribeDir string
}

// NewSyncExternalSubscriptionsHandler creates a new handler for manual sync
func NewSyncExternalSubscriptionsHandler(repo *storage.TrafficRepository, subscribeDir string) http.Handler {
	return &SyncExternalSubscriptionsHandler{
		repo:         repo,
		subscribeDir: subscribeDir,
	}
}

// SyncSingleExternalSubscriptionHandler is an HTTP handler for syncing a single external subscription
type SyncSingleExternalSubscriptionHandler struct {
	repo         *storage.TrafficRepository
	subscribeDir string
}

// NewSyncSingleExternalSubscriptionHandler creates a new handler for single subscription sync
func NewSyncSingleExternalSubscriptionHandler(repo *storage.TrafficRepository, subscribeDir string) http.Handler {
	return &SyncSingleExternalSubscriptionHandler{
		repo:         repo,
		subscribeDir: subscribeDir,
	}
}

func (h *SyncSingleExternalSubscriptionHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	// Get username from context (set by auth middleware)
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	// Get subscription ID from query parameter
	idStr := r.URL.Query().Get("id")
	if idStr == "" {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"error": "缺少订阅ID参数",
		})
		return
	}

	subID, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"error": "无效的订阅ID",
		})
		return
	}

	logger.Info("[Sync API] Single subscription sync triggered by user, subscription ID", "user", username, "param", subID)

	// Get user settings
	userSettings := loadUserSyncSettings(r.Context(), h.repo, username, "[Sync API]", false)

	// Get the specific subscription
	externalSubs, err := h.repo.ListExternalSubscriptions(r.Context(), username)
	if err != nil {
		logger.Info("[Sync API] Failed to list external subscriptions", "error", err)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusInternalServerError)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"error": "获取订阅列表失败",
		})
		return
	}

	// Find the subscription by ID
	var targetSub *storage.ExternalSubscription
	for i := range externalSubs {
		if externalSubs[i].ID == subID {
			targetSub = &externalSubs[i]
			break
		}
	}

	if targetSub == nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusNotFound)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"error": "未找到指定订阅",
		})
		return
	}

	logger.Info("[Sync API] 开始同步单个订阅 (ID)", "name", targetSub.Name, "id", targetSub.ID)

	client := newSSRFSafeHTTPClient(30 * time.Second)

	nodeCount, updatedSub, candidates, err := syncSingleExternalSubscriptionWithSelection(r.Context(), client, h.repo, h.subscribeDir, username, *targetSub, userSettings, true)
	if err != nil {
		logger.Info("[Sync API] Failed to sync subscription", "name", targetSub.Name, "error", err)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusInternalServerError)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"error": fmt.Sprintf("同步失败: %v", err),
		})
		return
	}

	// Update last sync time and node count
	if err := persistExternalSubscriptionSyncResult(r.Context(), h.repo, updatedSub, nodeCount); err != nil {
		logger.Info("[Sync API] 更新订阅 的同步时间失败", "name", targetSub.Name, "error", err)
	}

	sessionID, err := storeExternalSyncSelection(username, candidates)
	if err != nil {
		writeError(w, http.StatusInternalServerError, fmt.Errorf("create selection session: %w", err))
		return
	}
	logger.Info("[Sync API] Successfully synced subscription , synced nodes", "name", targetSub.Name, "param", nodeCount)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"message": fmt.Sprintf("订阅 %s 同步成功", targetSub.Name), "node_count": nodeCount,
		"updated_count": nodeCount, "session_id": sessionID, "new_nodes": candidates,
	})
}

func (h *SyncExternalSubscriptionsHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	// Get username from context (set by auth middleware)
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		http.Error(w, "Unauthorized", http.StatusUnauthorized)
		return
	}

	logger.Info("[Sync API] Manual sync triggered by user", "user", username)

	// Use manual sync function which ignores ForceSyncExternal setting
	result, err := syncExternalSubscriptionsManual(r.Context(), h.repo, h.subscribeDir, username)
	if err != nil {
		logger.Info("[Sync API] Failed to sync external subscriptions for user", "user", username, "error", err)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusInternalServerError)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"error": fmt.Sprintf("同步失败: %v", err),
		})
		return
	}

	sessionID, err := storeExternalSyncSelection(username, result.Candidates)
	if err != nil {
		writeError(w, http.StatusInternalServerError, fmt.Errorf("create selection session: %w", err))
		return
	}
	logger.Info("[Sync API] Successfully synced external subscriptions for user", "user", username)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"message": "外部订阅同步成功", "updated_count": result.UpdatedCount,
		"session_id": sessionID, "new_nodes": result.Candidates,
	})
}

type confirmExternalSyncRequest struct {
	SessionID    string   `json:"session_id"`
	CandidateIDs []string `json:"candidate_ids"`
}

func NewConfirmExternalSyncHandler(repo *storage.TrafficRepository) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		username := auth.UsernameFromContext(r.Context())
		var req confirmExternalSyncRequest
		if username == "" || json.NewDecoder(r.Body).Decode(&req) != nil || strings.TrimSpace(req.SessionID) == "" {
			writeError(w, http.StatusBadRequest, errors.New("invalid selection request"))
			return
		}
		externalSyncSelections.Lock()
		session, ok := externalSyncSelections.sessions[req.SessionID]
		if ok && (session.Username != username || time.Now().After(session.ExpiresAt)) {
			ok = false
		}
		if !ok {
			externalSyncSelections.Unlock()
			writeError(w, http.StatusGone, errors.New("selection session expired or not found"))
			return
		}
		selected := make([]storage.Node, 0, len(req.CandidateIDs))
		seen := make(map[string]struct{}, len(req.CandidateIDs))
		for _, id := range req.CandidateIDs {
			if _, duplicate := seen[id]; duplicate {
				continue
			}
			seen[id] = struct{}{}
			candidate, exists := session.Candidates[id]
			if !exists {
				externalSyncSelections.Unlock()
				writeError(w, http.StatusBadRequest, errors.New("invalid candidate id"))
				return
			}
			selected = append(selected, candidate.node)
		}
		delete(externalSyncSelections.sessions, req.SessionID)
		externalSyncSelections.Unlock()
		var created []storage.Node
		if len(selected) > 0 {
			var err error
			created, err = repo.BatchCreateNodes(r.Context(), selected)
			if err != nil {
				writeError(w, http.StatusInternalServerError, err)
				return
			}
		}
		respondJSON(w, http.StatusOK, map[string]any{
			"message": fmt.Sprintf("已保存 %d 个新增节点", len(created)), "created_count": len(created),
		})
	})
}

// displayPrefixActive reports whether this subscription has a display prefix to
// reconcile: either the prefix last written onto nodes, or the prefix the user wants now.
func displayPrefixActive(appliedPrefix, desiredPrefix string) bool {
	return strings.TrimSpace(appliedPrefix) != "" || strings.TrimSpace(desiredPrefix) != ""
}

// sameRemoteNodeName reports whether localName is exactly the airport's original
// proxy name, or that name plus the previously applied or newly desired display prefix.
// Comparison is exact equality. 香港 does not match 香港1, and prefixes are not stacked.
func sameRemoteNodeName(localName, remoteOriginal, appliedPrefix, desiredPrefix string) bool {
	if localName == "" || remoteOriginal == "" {
		return false
	}
	if localName == remoteOriginal {
		return true
	}
	if strings.TrimSpace(appliedPrefix) != "" && localName == applyNamePrefix(appliedPrefix, remoteOriginal) {
		return true
	}
	if strings.TrimSpace(desiredPrefix) != "" && localName == applyNamePrefix(desiredPrefix, remoteOriginal) {
		return true
	}
	return false
}

// shouldRenameManagedPrefix reports whether localName is only a display-layer form of
// remoteOriginal (bare, old prefix, or new prefix). Truly custom names return false so
// KeepNodeName can keep them. An empty prefix never forces a rename.
func shouldRenameManagedPrefix(localName, remoteOriginal, appliedPrefix, desiredPrefix string) bool {
	if !displayPrefixActive(appliedPrefix, desiredPrefix) {
		return false
	}
	return sameRemoteNodeName(localName, remoteOriginal, appliedPrefix, desiredPrefix)
}

// matchExternalNodeByName finds the existing node for one remote proxy.
// With no display prefix, only the full display name is compared (previous behavior).
// With a prefix, nodes of this subscription whose name is exactly the original remote
// name — or that name with the old or new prefix — are the same node. The lowest ID
// is kept; the other IDs are prefix duplicates to remove after the update succeeds.
func matchExternalNodeByName(existing []storage.Node, subURL, displayName, remoteOriginal, appliedPrefix, desiredPrefix string) (*storage.Node, []int64) {
	if displayPrefixActive(appliedPrefix, desiredPrefix) && remoteOriginal != "" {
		candidateIdx := make([]int, 0, 2)
		for i := range existing {
			if existing[i].RawURL != subURL {
				continue
			}
			if existing[i].NodeName == displayName || sameRemoteNodeName(existing[i].NodeName, remoteOriginal, appliedPrefix, desiredPrefix) {
				candidateIdx = append(candidateIdx, i)
			}
		}
		if len(candidateIdx) > 0 {
			best := candidateIdx[0]
			for _, i := range candidateIdx[1:] {
				if existing[i].ID < existing[best].ID {
					best = i
				}
			}
			dupIDs := make([]int64, 0, len(candidateIdx)-1)
			for _, i := range candidateIdx {
				if i != best && existing[i].ID != 0 {
					dupIDs = append(dupIDs, existing[i].ID)
				}
			}
			return &existing[best], dupIDs
		}
	}

	for i := range existing {
		if existing[i].NodeName == displayName {
			return &existing[i], nil
		}
	}
	return nil, nil
}

// untouchedAppliedPrefixRemains reports whether this subscription still has a node
// whose name uses the previously applied prefix and was not updated or removed.
func untouchedAppliedPrefixRemains(existing []storage.Node, sub storage.ExternalSubscription, touched map[int64]bool) bool {
	applied := sub.AppliedNamePrefix
	if strings.TrimSpace(applied) == "" || applied == sub.NamePrefix {
		return false
	}
	for _, node := range existing {
		if node.RawURL != sub.URL || touched[node.ID] {
			continue
		}
		if strings.HasPrefix(node.NodeName, applied) && len(node.NodeName) > len(applied) {
			return true
		}
	}
	return false
}

// applyNamePrefix prepends prefix to a remote node name.
// An empty or whitespace-only prefix leaves name unchanged.
// If name already starts with prefix, it is returned as-is so repeated syncs do not stack.
func applyNamePrefix(prefix, name string) string {
	if strings.TrimSpace(prefix) == "" {
		return name
	}
	if strings.HasPrefix(name, prefix) {
		return name
	}
	return prefix + name
}

// nodeNameWithoutPrefix strips a display prefix previously applied by applyNamePrefix.
// An empty prefix, or a name that does not start with it, is returned unchanged so
// node-name filters keep their previous behavior.
func nodeNameWithoutPrefix(prefix, nodeName string) string {
	if strings.TrimSpace(prefix) == "" || !strings.HasPrefix(nodeName, prefix) {
		return nodeName
	}
	return strings.TrimPrefix(nodeName, prefix)
}

// buildSubInfoSuffix builds a suffix string with remaining traffic and days for node names.
// Example output: " 398.22GB📊 26Days⏳"
func buildSubInfoSuffix(sub storage.ExternalSubscription) string {
	var parts []string

	if sub.Total > 0 {
		used := sub.Upload + sub.Download
		remaining := max(sub.Total-used, 0)
		parts = append(parts, formatTrafficShort(remaining)+"📊")
	}

	if sub.Expire != nil {
		days := max(int(time.Until(*sub.Expire).Hours()/24), 0)
		parts = append(parts, fmt.Sprintf("%dDays⏳", days))
	}

	if len(parts) == 0 {
		return ""
	}
	return " " + strings.Join(parts, " ")
}

func formatTrafficShort(bytes int64) string {
	const (
		gb = 1024 * 1024 * 1024
		mb = 1024 * 1024
	)
	if bytes >= gb {
		return fmt.Sprintf("%.2fGB", float64(bytes)/float64(gb))
	}
	return fmt.Sprintf("%.0fMB", float64(bytes)/float64(mb))
}

// StartExternalSubscriptionAutoUpdateScheduler periodically syncs external subscriptions
// that have AutoUpdate enabled, based on each subscription's UpdateIntervalMinutes.
func StartExternalSubscriptionAutoUpdateScheduler(ctx context.Context, repo *storage.TrafficRepository, subscribeDir string) {
	if repo == nil {
		return
	}

	// 每分钟检查一次是否有到期的订阅
	ticker := time.NewTicker(1 * time.Minute)
	defer ticker.Stop()

	logger.Info("[外部订阅定时更新] 调度器已启动", "check_interval", "1分钟")

	// 启动后稍等再跑第一轮，避免和启动其他任务抢资源
	runExternalSubscriptionAutoUpdates(ctx, repo, subscribeDir)

	for {
		select {
		case <-ctx.Done():
			logger.Info("[外部订阅定时更新] 调度器已停止")
			return
		case <-ticker.C:
			runExternalSubscriptionAutoUpdates(ctx, repo, subscribeDir)
		}
	}
}

func runExternalSubscriptionAutoUpdates(ctx context.Context, repo *storage.TrafficRepository, subscribeDir string) {
	if repo == nil {
		return
	}

	// 独立超时，避免单次任务拖垮后续检查
	runCtx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()

	subs, err := repo.ListAllExternalSubscriptions(runCtx)
	if err != nil {
		logger.Info("[外部订阅定时更新] 获取订阅列表失败", "error", err)
		return
	}

	now := time.Now()
	client := newSSRFSafeHTTPClient(30 * time.Second)
	settingsCache := make(map[string]storage.UserSettings)

	synced := 0
	for _, sub := range subs {
		if !sub.AutoUpdate || sub.UpdateIntervalMinutes <= 0 {
			continue
		}

		// 根据 last_sync_at 判断是否到期
		if sub.LastSyncAt != nil {
			elapsed := now.Sub(*sub.LastSyncAt)
			if elapsed < time.Duration(sub.UpdateIntervalMinutes)*time.Minute {
				continue
			}
		}

		logger.Info("[外部订阅定时更新] 开始同步",
			"user", sub.Username,
			"name", sub.Name,
			"interval_minutes", sub.UpdateIntervalMinutes)

		userSettings, ok := settingsCache[sub.Username]
		if !ok {
			userSettings = loadUserSyncSettings(runCtx, repo, sub.Username, "[外部订阅定时更新]", true)
			settingsCache[sub.Username] = userSettings
		}

		nodeCount, updatedSub, err := syncSingleExternalSubscription(runCtx, client, repo, subscribeDir, sub.Username, sub, userSettings)
		if err != nil {
			logger.Info("[外部订阅定时更新] 同步失败", "user", sub.Username, "name", sub.Name, "error", err)
			continue
		}

		// 保留定时更新设置（sync 返回的 sub 已包含）
		if err := persistExternalSubscriptionSyncResult(runCtx, repo, updatedSub, nodeCount); err != nil {
			logger.Info("[外部订阅定时更新] 更新同步时间失败", "user", sub.Username, "name", sub.Name, "error", err)
			continue
		}

		synced++
		logger.Info("[外部订阅定时更新] 同步完成",
			"user", sub.Username,
			"name", sub.Name,
			"node_count", nodeCount)
	}

	if synced > 0 {
		logger.Info("[外部订阅定时更新] 本轮完成", "synced", synced)
	}
}
