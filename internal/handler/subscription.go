package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/logger"
	"miaomiaowu/internal/notify"
	"miaomiaowu/internal/singbox"
	"miaomiaowu/internal/storage"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/MMWOrg/mmwX-plugins/proxyparser/substore"
	"gopkg.in/yaml.v3"
)

const subscriptionDefaultType = "sing-box"

type SubscriptionHandler struct {
	repo     *storage.TrafficRepository
	baseDir  string
	fallback string
}

// NewSubscriptionEndpoint creates the authenticated HTTP handler for /api/singbox/subscribe.
// Supports user subscription token via ?token= query parameter or session token header.
func NewSubscriptionEndpoint(tokens *auth.TokenStore, repo *storage.TrafficRepository, baseDir string) http.Handler {
	subHandler := NewSubscriptionHandlerConcrete(repo, baseDir)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if rejectBlockedSubscriptionUA(w, r) {
			return
		}
		clientIP := GetClientIP(r)
		if bfp := GetBruteForceProtector(); bfp != nil {
			if bfp.IsBlocked(clientIP, r.URL.Path) {
				writeError(w, http.StatusTooManyRequests, errors.New("too many failed requests, please try again later"))
				return
			}
		}

		var username string
		queryToken := strings.TrimSpace(r.URL.Query().Get("token"))
		if queryToken != "" && repo != nil {
			if user, err := repo.ValidateUserToken(r.Context(), queryToken); err == nil && user != "" {
				username = user
			}
		}
		if username == "" && tokens != nil {
			headerToken := strings.TrimSpace(r.Header.Get("Authorization"))
			if strings.HasPrefix(strings.ToLower(headerToken), "bearer ") {
				headerToken = strings.TrimSpace(headerToken[7:])
			}
			if headerToken == "" {
				headerToken = strings.TrimSpace(r.Header.Get("token"))
			}
			if headerToken != "" {
				if user, ok := tokens.Lookup(headerToken); ok {
					username = user
				}
			}
		}

		if username == "" {
			if bfp := GetBruteForceProtector(); bfp != nil {
				bfp.RecordFailure(clientIP, r.URL.Path)
			}
			writeError(w, http.StatusUnauthorized, errors.New("invalid or missing subscription token"))
			return
		}

		ctx := auth.ContextWithUsername(r.Context(), username)
		subHandler.ServeHTTP(w, r.WithContext(ctx))
	})
}

// NewSubscriptionHandlerConcrete creates a subscription handler and returns the concrete type.
// This is used when other handlers (such as short links) need direct access to the SubscriptionHandler.
func NewSubscriptionHandlerConcrete(repo *storage.TrafficRepository, baseDir string) *SubscriptionHandler {
	if repo == nil {
		panic("subscription handler requires repository")
	}

	return newSubscriptionHandler(repo, baseDir, subscriptionDefaultType)
}

func newSubscriptionHandler(repo *storage.TrafficRepository, baseDir, fallback string) *SubscriptionHandler {
	if repo == nil {
		panic("subscription handler requires repository")
	}

	if baseDir == "" {
		baseDir = filepath.FromSlash("subscribes")
	}

	cleanedBase := filepath.Clean(baseDir)
	if fallback == "" {
		fallback = subscriptionDefaultType
	}

	return &SubscriptionHandler{repo: repo, baseDir: cleanedBase, fallback: fallback}
}

func (h *SubscriptionHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if rejectBlockedSubscriptionUA(w, r) {
		return
	}
	requestStart := time.Now()
	var stepStart time.Time

	if r.Method != http.MethodGet {
		writeError(w, http.StatusMethodNotAllowed, errors.New("only GET is supported"))
		return
	}

	username := auth.UsernameFromContext(r.Context())
	if rejectSubscriptionFetchDisabled(w, r, h.repo, username) {
		return
	}

	stepStart = time.Now()
	filename := strings.TrimSpace(r.URL.Query().Get("filename"))
	var subscribeFile storage.SubscribeFile
	var displayName string
	var err error
	var hasSubscribeFile bool

	if filename != "" {
		subscribeFile, err = h.repo.GetSubscribeFileByFilename(r.Context(), filename)
		if err != nil {
			if errors.Is(err, storage.ErrSubscribeFileNotFound) {
				if bfp := GetBruteForceProtector(); bfp != nil {
					bfp.RecordFailure(GetClientIP(r), r.URL.Path)
				}
				writeError(w, http.StatusNotFound, errors.New("not found"))
				return
			}
			writeError(w, http.StatusInternalServerError, err)
			return
		}
		displayName = subscribeFile.Name
		hasSubscribeFile = true
	} else {
		legacyName := strings.TrimSpace(r.URL.Query().Get("t"))
		link, err := h.resolveSubscription(r.Context(), legacyName)
		if err != nil {
			if errors.Is(err, storage.ErrSubscriptionNotFound) {
				if bfp := GetBruteForceProtector(); bfp != nil {
					bfp.RecordFailure(GetClientIP(r), r.URL.Path)
				}
				writeError(w, http.StatusNotFound, err)
				return
			}
			writeError(w, http.StatusInternalServerError, err)
			return
		}
		filename = link.RuleFilename
		displayName = link.Name
		if h.repo != nil {
			subscribeFile, err = h.repo.GetSubscribeFileByFilename(r.Context(), filename)
			if err == nil {
				hasSubscribeFile = true
			} else if !errors.Is(err, storage.ErrSubscribeFileNotFound) {
				writeError(w, http.StatusInternalServerError, err)
				return
			}
		}
	}
	logger.Info("[⏱️ 耗时监测] 文件查找完成", "step", "file_lookup", "duration_ms", time.Since(stepStart).Milliseconds(), "filename", filename)

	// 权限校验：验证用户是否有权访问该订阅文件
	if username != "" && hasSubscribeFile && h.repo != nil {
		hasAccess, err := h.repo.UserHasAccessToSubscribeFile(r.Context(), username, subscribeFile.ID)
		if err != nil {
			logger.Info("[Security] 权限校验失败", "username", username, "filename", filename, "error", err)
		} else if !hasAccess {
			logger.Info("[Security] 用户无权访问订阅文件", "username", username, "filename", filename, "subscribe_file_id", subscribeFile.ID)
			writeError(w, http.StatusNotFound, errors.New("not found"))
			return
		}
	}

	cleanedName := filepath.Clean(filename)
	if strings.HasPrefix(cleanedName, "..") || filepath.IsAbs(cleanedName) {
		writeError(w, http.StatusBadRequest, errors.New("invalid rule filename"))
		return
	}

	resolvedPath := filepath.Join(h.baseDir, cleanedName)

	absBase, err := filepath.Abs(h.baseDir)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	absResolved, err := filepath.Abs(resolvedPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if !strings.HasPrefix(absResolved, absBase+string(filepath.Separator)) && absResolved != absBase {
		writeError(w, http.StatusBadRequest, errors.New("invalid rule filename"))
		return
	}

	if hasSubscribeFile && subscribeFile.ExpireAt != nil {
		if !subscribeFile.ExpireAt.After(time.Now()) {
			logger.Info("[Subscription] 订阅已过期", "filename", filename, "expire_at", subscribeFile.ExpireAt.Format("2006-01-02 15:04:05"))
			writeError(w, http.StatusForbidden, errors.New("subscription expired"))
			return
		}
	}

	// 原始输出模式：直接输出原始文件内容，跳过转换处理
	if hasSubscribeFile && subscribeFile.RawOutput {
		rawData, readErr := os.ReadFile(resolvedPath)
		if readErr != nil {
			if errors.Is(readErr, os.ErrNotExist) {
				writeError(w, http.StatusNotFound, readErr)
			} else {
				writeError(w, http.StatusInternalServerError, readErr)
			}
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("profile-update-interval", "24")
		setSubscriptionNameHeaders(w, r, displayName)
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(rawData)

		logger.Info("📥📥📥 [SUB_FETCH] 用户获取订阅（原始输出）",
			"user", username, "filename", filename, "bytes", len(rawData),
			"duration_ms", time.Since(requestStart).Milliseconds(),
		)
		clientIP := GetClientIP(r)
		if silentMgr := GetSilentModeManager(); silentMgr != nil && username != "" {
			silentMgr.RecordSubscriptionAccessWithIP(username, clientIP)
		}
		if bfp := GetBruteForceProtector(); bfp != nil {
			bfp.RecordSuccess(clientIP)
		}
		return
	}

	clientType := resolveClientType(r)
	isSingbox := isSingboxTemplateClientType(clientType)

	// 读取系统配置（流量头、信息节点、客户端兼容模式等）
	sysConfig := storage.SystemConfig{EnableSubTrafficHeader: true}
	if h.repo != nil {
		if cfg, cfgErr := h.repo.GetSystemConfig(r.Context()); cfgErr == nil {
			sysConfig = cfg
		}
	}
	enableSubTrafficHeader := sysConfig.EnableSubTrafficHeader

	var subRemainingTraffic int64
	if hasSubscribeFile && subscribeFile.TrafficLimit != nil && *subscribeFile.TrafficLimit > 0 {
		subRemainingTraffic = int64(*subscribeFile.TrafficLimit * 1024 * 1024 * 1024)
	}
	var subExpireAt *time.Time
	if hasSubscribeFile {
		subExpireAt = subscribeFile.ExpireAt
	}

	var data []byte
	contentType := contentTypeForClient(clientType)

	if isSingbox {
		// sing-box（默认与主打格式）：优先使用订阅绑定的 .json 模板或用户默认 .json 模板
		fromSingboxTemplate := false
		effectiveTemplate := subscribeFile.TemplateFilename
		if !isSingboxTemplateFile(effectiveTemplate) {
			effectiveTemplate = ""
		}
		if hasSubscribeFile && effectiveTemplate == "" && username != "" {
			if settings, err := h.repo.GetUserSettings(r.Context(), username); err == nil {
				if isSingboxTemplateFile(settings.DefaultSingboxTemplateFilename) {
					effectiveTemplate = settings.DefaultSingboxTemplateFilename
				}
			}
		}
		if hasSubscribeFile && effectiveTemplate != "" {
			stepStart = time.Now()
			fileForTemplate := subscribeFile
			fileForTemplate.TemplateFilename = effectiveTemplate
			templateData, err := h.generateFromTemplate(r.Context(), username, fileForTemplate)
			if err != nil {
				if subscribeFile.AllNodes {
					writeError(w, http.StatusInternalServerError, err)
					return
				}
				logger.Info("[Subscription] sing-box 模板生成失败，回退到节点/文件生成", "error", err, "template", effectiveTemplate)
			} else {
				data = templateData
				fromSingboxTemplate = true
				logger.Info("[⏱️ 耗时监测] 模板生成完成", "step", "template_generate", "duration_ms", time.Since(stepStart).Milliseconds(), "bytes", len(data))
			}
		}

		// 永久订阅每次从节点表实时生成，不回退到过时的磁盘快照。
		if len(data) == 0 && hasSubscribeFile && subscribeFile.AllNodes {
			var genErr error
			data, genErr = h.generateFromAllNodes(r.Context(), username, subscribeFile)
			if genErr != nil {
				writeError(w, http.StatusInternalServerError, genErr)
				return
			}
			fromSingboxTemplate = true
		}

		// 聚合订阅/按标签或按节点 ID 动态生成
		if len(data) == 0 && hasSubscribeFile && (len(subscribeFile.SelectedTags) > 0 || len(subscribeFile.SelectedNodeIDs) > 0) {
			stepStart = time.Now()
			dynData, genErr := h.generateFromDynamicNodes(r.Context(), username, subscribeFile)
			if genErr != nil {
				logger.Info("[Subscription] 动态节点生成失败，回退到原始文件", "error", genErr, "tags", subscribeFile.SelectedTags)
			} else {
				data = dynData
				fromSingboxTemplate = true
				logger.Info("[Subscription] 动态节点生成完成", "tags", subscribeFile.SelectedTags, "bytes", len(data), "duration_ms", time.Since(stepStart).Milliseconds())
			}
		}

		// 静态文件读取（未绑定模板且非动态订阅）
		if len(data) == 0 {
			stepStart = time.Now()
			var readErr error
			data, readErr = os.ReadFile(resolvedPath)
			if readErr != nil {
				if errors.Is(readErr, os.ErrNotExist) {
					writeError(w, http.StatusNotFound, readErr)
				} else {
					writeError(w, http.StatusInternalServerError, readErr)
				}
				return
			}
			logger.Info("[⏱️ 耗时监测] 文件读取完成", "step", "file_read", "duration_ms", time.Since(stepStart).Milliseconds(), "bytes", len(data))

			stepStart = time.Now()
			h.maybeSyncExternalSubscriptions(r.Context(), data, username)
			logger.Info("[⏱️ 耗时监测] 外部订阅同步完成", "step", "external_sync", "duration_ms", time.Since(stepStart).Milliseconds())

			stepStart = time.Now()
			if !isSingboxJSONConfig(data) {
				data = dropIncompleteProxiesFromStaticSubscription(data)
				data = deduplicateProxies(data, username)
				data = unpinPublicCACertsInClashYAML(data)
			}
			convertedData, convErr := h.convertSubscription(r.Context(), data, clientType)
			if convErr != nil {
				writeError(w, http.StatusBadRequest, fmt.Errorf("failed to convert subscription for client %s: %w", clientType, convErr))
				return
			}
			data = convertedData
			logger.Info("[⏱️ 耗时监测] 格式转换完成", "step", "format_convert", "duration_ms", time.Since(stepStart).Milliseconds(), "client_type", clientType)
		} else if !fromSingboxTemplate {
			contentType = "application/json; charset=utf-8"
		}
	} else {
		// 非 sing-box 客户端（Clash / Mihomo、Shadowrocket、v2rayN / 通用 URI、Surge、Loon、QX、Stash 等）
		isDynamic := hasSubscribeFile && (subscribeFile.AllNodes ||
			isSingboxTemplateFile(subscribeFile.TemplateFilename) ||
			len(subscribeFile.SelectedTags) > 0 ||
			len(subscribeFile.SelectedNodeIDs) > 0)

		if isDynamic {
			stepStart = time.Now()
			sbNodes, relayGroups, collectErr := h.collectSingboxNodesAndRelayGroups(r.Context(), username, subscribeFile)
			if collectErr != nil {
				writeError(w, http.StatusInternalServerError, collectErr)
				return
			}
			clashProxies := convertSingboxInputsToClashProxies(sbNodes)
			if shouldInjectSubInfoNodes(sysConfig, clientType) {
				infoProxies := buildSubInfoClashProxies(sysConfig, subExpireAt, subRemainingTraffic)
				clashProxies = append(infoProxies, clashProxies...)
			}
			convertedData, ct, convErr := h.renderClientFromClashProxies(r.Context(), clashProxies, relayGroups, clientType, sysConfig)
			if convErr != nil {
				writeError(w, http.StatusBadRequest, fmt.Errorf("failed to convert subscription for client %s: %w", clientType, convErr))
				return
			}
			data = convertedData
			contentType = ct
			logger.Info("[⏱️ 耗时监测] 多客户端动态转换完成", "step", "format_convert", "duration_ms", time.Since(stepStart).Milliseconds(), "client_type", clientType)
		} else {
			stepStart = time.Now()
			var readErr error
			data, readErr = os.ReadFile(resolvedPath)
			if readErr != nil {
				if errors.Is(readErr, os.ErrNotExist) {
					writeError(w, http.StatusNotFound, readErr)
				} else {
					writeError(w, http.StatusInternalServerError, readErr)
				}
				return
			}
			logger.Info("[⏱️ 耗时监测] 文件读取完成", "step", "file_read", "duration_ms", time.Since(stepStart).Milliseconds(), "bytes", len(data))

			stepStart = time.Now()
			h.maybeSyncExternalSubscriptions(r.Context(), data, username)
			logger.Info("[⏱️ 耗时监测] 外部订阅同步完成", "step", "external_sync", "duration_ms", time.Since(stepStart).Milliseconds())

			stepStart = time.Now()
			if sbNodes, sbRelays, isSB := singbox.ExtractNodesFromSingboxConfig(data); isSB {
				unpinPublicCACertProxies(sbNodes)
				clashProxies := convertSingboxMapsToClashProxies(sbNodes)
				if shouldInjectSubInfoNodes(sysConfig, clientType) {
					infoProxies := buildSubInfoClashProxies(sysConfig, subExpireAt, subRemainingTraffic)
					clashProxies = append(infoProxies, clashProxies...)
				}
				convertedData, ct, convErr := h.renderClientFromClashProxies(r.Context(), clashProxies, sbRelays, clientType, sysConfig)
				if convErr != nil {
					writeError(w, http.StatusBadRequest, fmt.Errorf("failed to convert subscription for client %s: %w", clientType, convErr))
					return
				}
				data = convertedData
				contentType = ct
			} else {
				data = dropIncompleteProxiesFromStaticSubscription(data)
				data = deduplicateProxies(data, username)
				if shouldInjectSubInfoNodes(sysConfig, clientType) {
					if modified, perr := prependSubInfoNodesToClash(data, sysConfig, subExpireAt, subRemainingTraffic); perr == nil {
						data = modified
					}
				}
				data = unpinPublicCACertsInClashYAML(data)

				if isClashClientType(clientType) && clashYAMLHasGroups(data) {
					data = filterSnellV6FromClashYAML(data)
					contentType = "text/yaml; charset=utf-8"
				} else {
					convertedData, convErr := h.convertSubscription(r.Context(), data, clientType)
					if convErr != nil {
						writeError(w, http.StatusBadRequest, fmt.Errorf("failed to convert subscription for client %s: %w", clientType, convErr))
						return
					}
					data = convertedData
					contentType = contentTypeForClient(clientType)
				}
			}
			logger.Info("[⏱️ 耗时监测] 格式转换完成", "step", "format_convert", "duration_ms", time.Since(stepStart).Milliseconds(), "client_type", clientType)
		}
	}

	w.Header().Set("Content-Type", contentType)
	hasPositiveTrafficLimit := hasSubscribeFile && subscribeFile.TrafficLimit != nil && *subscribeFile.TrafficLimit > 0
	if enableSubTrafficHeader && hasSubscribeFile && (hasPositiveTrafficLimit || subscribeFile.ExpireAt != nil) {
		var finalLimit int64
		if hasPositiveTrafficLimit {
			finalLimit = int64(*subscribeFile.TrafficLimit * 1024 * 1024 * 1024)
		}
		headerValue := buildSubscriptionHeader(finalLimit, 0, subscribeFile.ExpireAt)
		w.Header().Set("subscription-userinfo", headerValue)
		logger.Info("[Subscription] 设置订阅用户信息头", "header", headerValue)
	}
	w.Header().Set("profile-update-interval", "24")
	setSubscriptionNameHeaders(w, r, displayName)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)

	logger.Info("📥📥📥 [SUB_FETCH] 用户获取订阅",
		"user", username,
		"subscription", displayName,
		"filename", filename,
		"client_type", clientType,
		"bytes", len(data),
		"duration_ms", time.Since(requestStart).Milliseconds(),
	)

	if n := GetNotifier(); n != nil {
		go func() {
			_ = n.Send(context.Background(), notify.Event{
				Type:    notify.EventSubscribeFetch,
				Title:   "订阅获取",
				Message: fmt.Sprintf("用户 `%s` 获取了订阅 `%s`\n客户端: %s", username, displayName, clientType),
			})
		}()
	}

	clientIP := GetClientIP(r)
	if silentMgr := GetSilentModeManager(); silentMgr != nil && username != "" {
		silentMgr.RecordSubscriptionAccessWithIP(username, clientIP)
	}
	if bfp := GetBruteForceProtector(); bfp != nil {
		bfp.RecordSuccess(clientIP)
	}

	logger.Info("[⏱️ 耗时监测] 请求处理完成", "total_duration_ms", time.Since(requestStart).Milliseconds(), "username", username, "filename", filename)
}

func normalizePreviewClientType(rawFormat string) string {
	clientType := strings.TrimSpace(rawFormat)
	if clientType == "" || strings.EqualFold(clientType, "auto") {
		return "sing-box"
	}
	switch strings.ToLower(clientType) {
	case "singbox", "sing-box":
		return "sing-box"
	case "clash", "mihomo", "meowx":
		return "clash"
	case "clashmeta", "clash-meta":
		return "clashmeta"
	case "shadowrocket", "sr":
		return "shadowrocket"
	case "v2ray", "v2rayn":
		return "v2ray"
	default:
		return strings.ToLower(clientType)
	}
}

// generateDynamicPreview renders a live read-only preview for a dynamic subscription
// without mutating on-disk files, traffic counters, silent-mode logs, or notifiers.
func (h *SubscriptionHandler) generateDynamicPreview(
	ctx context.Context,
	username string,
	subscribeFile storage.SubscribeFile,
	rawFormat string,
) ([]byte, string, string, error) {
	clientType := normalizePreviewClientType(rawFormat)
	if isSingboxTemplateClientType(clientType) {
		effectiveTemplate := subscribeFile.TemplateFilename
		if !isSingboxTemplateFile(effectiveTemplate) {
			effectiveTemplate = ""
		}
		if effectiveTemplate == "" && username != "" && h.repo != nil {
			if settings, err := h.repo.GetUserSettings(ctx, username); err == nil {
				if isSingboxTemplateFile(settings.DefaultSingboxTemplateFilename) {
					effectiveTemplate = settings.DefaultSingboxTemplateFilename
				}
			}
		}

		var data []byte
		if effectiveTemplate != "" {
			fileForTemplate := subscribeFile
			fileForTemplate.TemplateFilename = effectiveTemplate
			templateData, err := h.generateFromTemplate(ctx, username, fileForTemplate)
			if err != nil {
				if subscribeFile.AllNodes || (len(subscribeFile.SelectedTags) == 0 && len(subscribeFile.SelectedNodeIDs) == 0) {
					return nil, clientType, "", err
				}
			} else {
				data = templateData
			}
		}

		if len(data) == 0 && subscribeFile.AllNodes {
			var genErr error
			data, genErr = h.generateFromAllNodes(ctx, username, subscribeFile)
			if genErr != nil {
				return nil, clientType, "", genErr
			}
		}

		if len(data) == 0 && (len(subscribeFile.SelectedTags) > 0 || len(subscribeFile.SelectedNodeIDs) > 0) {
			var genErr error
			data, genErr = h.generateFromDynamicNodes(ctx, username, subscribeFile)
			if genErr != nil {
				return nil, clientType, "", genErr
			}
		}

		if len(data) == 0 {
			return nil, clientType, "", errors.New("无法生成动态订阅预览内容")
		}
		return data, clientType, contentTypeForClient(clientType), nil
	}

	sysConfig := storage.SystemConfig{EnableSubTrafficHeader: true}
	if h.repo != nil {
		if cfg, cfgErr := h.repo.GetSystemConfig(ctx); cfgErr == nil {
			sysConfig = cfg
		}
	}

	var subRemainingTraffic int64
	if subscribeFile.TrafficLimit != nil && *subscribeFile.TrafficLimit > 0 {
		subRemainingTraffic = int64(*subscribeFile.TrafficLimit * 1024 * 1024 * 1024)
	}

	sbNodes, relayGroups, collectErr := h.collectSingboxNodesAndRelayGroups(ctx, username, subscribeFile)
	if collectErr != nil {
		return nil, clientType, "", collectErr
	}
	clashProxies := convertSingboxInputsToClashProxies(sbNodes)
	if shouldInjectSubInfoNodes(sysConfig, clientType) {
		infoProxies := buildSubInfoClashProxies(sysConfig, subscribeFile.ExpireAt, subRemainingTraffic)
		clashProxies = append(infoProxies, clashProxies...)
	}
	convertedData, ct, convErr := h.renderClientFromClashProxies(ctx, clashProxies, relayGroups, clientType, sysConfig)
	if convErr != nil {
		return nil, clientType, "", fmt.Errorf("failed to convert subscription for client %s: %w", clientType, convErr)
	}
	return convertedData, clientType, ct, nil
}

func (h *SubscriptionHandler) resolveSubscription(ctx context.Context, name string) (storage.SubscriptionLink, error) {
	if h == nil {
		return storage.SubscriptionLink{}, errors.New("subscription handler not initialized")
	}

	if h.repo == nil {
		return storage.SubscriptionLink{}, errors.New("subscription repository not configured")
	}

	trimmed := strings.TrimSpace(name)
	if trimmed != "" {
		return h.repo.GetSubscriptionByName(ctx, trimmed)
	}

	if h.fallback != "" {
		link, err := h.repo.GetSubscriptionByName(ctx, h.fallback)
		if err == nil {
			return link, nil
		}
		if !errors.Is(err, storage.ErrSubscriptionNotFound) {
			return storage.SubscriptionLink{}, err
		}
	}

	return h.repo.GetFirstSubscriptionLink(ctx)
}

func buildSubscriptionHeader(totalLimit, totalUsed int64, expireAt *time.Time) string {
	download := strconv.FormatInt(totalUsed, 10)
	total := strconv.FormatInt(totalLimit, 10)
	expire := ""
	if expireAt != nil {
		expire = strconv.FormatInt(expireAt.Unix(), 10)
	}
	return "upload=0; download=" + download + "; total=" + total + "; expire=" + expire
}

// GetExternalSubscriptionsFromFile extracts external subscription URLs referenced by nodes in a subscription file.
func GetExternalSubscriptionsFromFile(ctx context.Context, data []byte, username string, repo *storage.TrafficRepository) (map[string]bool, error) {
	usedURLs := make(map[string]bool)
	proxyNames := make(map[string]bool)

	if sbNodes, _, isSB := singbox.ExtractNodesFromSingboxConfig(data); isSB {
		for _, node := range sbNodes {
			if tag, ok := node["tag"].(string); ok && tag != "" {
				proxyNames[tag] = true
			}
		}
	} else {
		var yamlContent map[string]any
		if err := yaml.Unmarshal(data, &yamlContent); err != nil {
			return usedURLs, fmt.Errorf("failed to parse subscription content: %w", err)
		}

		if proxies, ok := yamlContent["proxies"].([]any); ok {
			for _, proxy := range proxies {
				if proxyMap, ok := proxy.(map[string]any); ok {
					if name, ok := proxyMap["name"].(string); ok && name != "" {
						proxyNames[name] = true
					}
				}
			}
		}
	}

	if len(proxyNames) > 0 {
		nodes, err := repo.ListNodes(ctx, username)
		if err != nil {
			return usedURLs, fmt.Errorf("failed to list nodes: %w", err)
		}
		for _, node := range nodes {
			if proxyNames[node.NodeName] && node.RawURL != "" {
				usedURLs[node.RawURL] = true
			}
		}
	}

	return usedURLs, nil
}

// syncReferencedExternalSubscriptions syncs only the specified external subscriptions.
func syncReferencedExternalSubscriptions(ctx context.Context, repo *storage.TrafficRepository, subscribeDir, username string, subsToSync []storage.ExternalSubscription) error {
	if repo == nil || username == "" || len(subsToSync) == 0 {
		return fmt.Errorf("invalid parameters")
	}

	userSettings, err := repo.GetUserSettings(ctx, username)
	if err != nil {
		userSettings.MatchRule = "node_name"
		userSettings.SyncScope = "saved_only"
		userSettings.KeepNodeName = true
		userSettings.NodeNameFilter = defaultNodeNameFilterPattern
	}

	client := newSSRFSafeHTTPClient(30 * time.Second)
	totalNodesSynced := 0

	for _, sub := range subsToSync {
		subSyncStart := time.Now()
		nodeCount, updatedSub, err := syncSingleExternalSubscription(ctx, client, repo, subscribeDir, username, sub, userSettings)
		if err != nil {
			logger.Info("[⏱️ 耗时监测] 同步订阅失败", "name", sub.Name, "url", sub.URL, "error", err, "duration_ms", time.Since(subSyncStart).Milliseconds())
			continue
		}

		totalNodesSynced += nodeCount
		now := time.Now()
		updatedSub.LastSyncAt = &now
		updatedSub.NodeCount = nodeCount
		if err := repo.UpdateExternalSubscription(ctx, updatedSub); err != nil {
			logger.Info("[Subscription] 更新订阅同步时间失败", "name", sub.Name, "error", err)
		}
	}

	logger.Info("[Subscription] 同步完成", "total_nodes", totalNodesSynced, "subscription_count", len(subsToSync))
	return nil
}

func (h *SubscriptionHandler) maybeSyncExternalSubscriptions(ctx context.Context, data []byte, username string) {
	if username == "" || h.repo == nil {
		return
	}
	settings, err := h.repo.GetUserSettings(ctx, username)
	if err != nil || !settings.ForceSyncExternal {
		return
	}
	usedExternalSubs, err := GetExternalSubscriptionsFromFile(ctx, data, username, h.repo)
	if err != nil || len(usedExternalSubs) == 0 {
		return
	}
	allExternalSubs, err := h.repo.ListExternalSubscriptions(ctx, username)
	if err != nil {
		return
	}
	var subsToSync []storage.ExternalSubscription
	for _, sub := range allExternalSubs {
		if _, used := usedExternalSubs[sub.URL]; used {
			subsToSync = append(subsToSync, sub)
		}
	}
	shouldSync := false
	if settings.CacheExpireMinutes > 0 {
		for _, sub := range subsToSync {
			if sub.LastSyncAt == nil || time.Since(*sub.LastSyncAt).Minutes() >= float64(settings.CacheExpireMinutes) {
				shouldSync = true
				break
			}
		}
	} else if len(subsToSync) > 0 {
		shouldSync = true
	}
	if shouldSync {
		if err := syncReferencedExternalSubscriptions(ctx, h.repo, h.baseDir, username, subsToSync); err != nil {
			logger.Info("[Subscription] 同步外部订阅失败", "error", err)
		}
	}
}

func isSingboxJSONConfig(data []byte) bool {
	var doc map[string]any
	if err := json.Unmarshal(data, &doc); err != nil || doc == nil {
		return false
	}
	_, hasOutbounds := doc["outbounds"]
	_, hasEndpoints := doc["endpoints"]
	return hasOutbounds || hasEndpoints
}

func shouldInjectSubInfoNodes(cfg storage.SystemConfig, clientType string) bool {
	if !cfg.EnableSubInfoNodes {
		return false
	}
	if cfg.SubInfoV2RayOnly {
		return isV2RayClientType(clientType)
	}
	return !isSingboxTemplateClientType(clientType)
}

func convertSingboxInputsToClashProxies(nodes []singboxNodeInput) []map[string]any {
	out := make([]map[string]any, 0, len(nodes))
	for _, node := range nodes {
		proxy, err := singbox.ConvertSingboxToClashProxy(node.Data)
		if err != nil {
			logger.Warn("[多客户端转换] sing-box 节点转换为 Clash 代理失败，已跳过", "tag", node.Tag, "error", err)
			continue
		}
		out = append(out, proxy)
	}
	if len(out) == 0 {
		out = append(out, noAvailableNodeClashProxy())
	}
	return out
}

func convertSingboxMapsToClashProxies(nodes []map[string]any) []map[string]any {
	out := make([]map[string]any, 0, len(nodes))
	for _, node := range nodes {
		proxy, err := singbox.ConvertSingboxToClashProxy(node)
		if err != nil {
			tag, _ := node["tag"].(string)
			logger.Warn("[多客户端转换] sing-box 节点转换为 Clash 代理失败，已跳过", "tag", tag, "error", err)
			continue
		}
		out = append(out, proxy)
	}
	if len(out) == 0 {
		out = append(out, noAvailableNodeClashProxy())
	}
	return out
}

func (h *SubscriptionHandler) renderClientFromClashProxies(
	ctx context.Context,
	clashProxies []map[string]any,
	relayGroups []map[string]any,
	clientType string,
	sysConfig storage.SystemConfig,
) ([]byte, string, error) {
	if isClashClientType(clientType) {
		_, yamlBytes, err := buildBuiltinClashConfig(clashProxies, relayGroups, sysConfig.ClientCompatibilityMode)
		if err != nil {
			return nil, "", err
		}
		return yamlBytes, "text/yaml; charset=utf-8", nil
	}

	fullConfig, _, err := buildBuiltinClashConfig(clashProxies, relayGroups, sysConfig.ClientCompatibilityMode)
	if err != nil {
		return nil, "", err
	}

	subProxies := make([]substore.Proxy, 0, len(clashProxies))
	for _, p := range clashProxies {
		subProxies = append(subProxies, substore.Proxy(p))
	}

	converted, err := h.convertClashProxiesToClient(ctx, fullConfig, subProxies, clientType, sysConfig.ClientCompatibilityMode)
	if err != nil {
		return nil, "", err
	}
	return converted, contentTypeForClient(clientType), nil
}

// convertSubscription converts a subscription document (sing-box JSON or Clash YAML)
// to sing-box JSON (default) or any supported client format (Clash, Shadowrocket, V2Ray/URI,
// Surge, Loon, QX, Stash, Egern, Surfboard, etc.).
func (h *SubscriptionHandler) convertSubscription(ctx context.Context, rawData []byte, clientType string) ([]byte, error) {
	compatMode := false
	if h.repo != nil {
		if sysCfg, err := h.repo.GetSystemConfig(ctx); err == nil {
			compatMode = sysCfg.ClientCompatibilityMode
		}
	}

	// If data is already a valid sing-box JSON config (has "outbounds" or "endpoints"):
	if isSingboxTemplateClientType(clientType) || clientType == "" {
		if isSingboxJSONConfig(rawData) {
			return rawData, nil
		}
	} else if sbNodes, sbRelays, isSB := singbox.ExtractNodesFromSingboxConfig(rawData); isSB {
		clashProxies := convertSingboxMapsToClashProxies(sbNodes)
		converted, _, err := h.renderClientFromClashProxies(ctx, clashProxies, sbRelays, clientType, storage.SystemConfig{
			ClientCompatibilityMode: compatMode,
		})
		return converted, err
	}

	var rootNode yaml.Node
	if err := yaml.Unmarshal(rawData, &rootNode); err != nil {
		return nil, fmt.Errorf("failed to parse subscription config: %w", err)
	}

	config, err := yamlNodeToMap(&rootNode)
	if err != nil {
		return nil, fmt.Errorf("failed to convert config node: %w", err)
	}

	proxiesRaw, ok := config["proxies"]
	if !ok {
		return nil, errors.New("no 'proxies' field found in subscription")
	}

	proxiesArray, ok := proxiesRaw.([]any)
	if !ok {
		return nil, errors.New("'proxies' field is not an array")
	}

	var proxies []substore.Proxy
	var proxyMaps []map[string]any
	for _, p := range proxiesArray {
		proxyMap, ok := p.(map[string]any)
		if !ok {
			continue
		}
		proxies = append(proxies, substore.Proxy(proxyMap))
		proxyMaps = append(proxyMaps, proxyMap)
	}

	if len(proxies) == 0 {
		return nil, errors.New("no valid proxies found in subscription")
	}

	if isSingboxTemplateClientType(clientType) || clientType == "" {
		return buildSingboxConfigFromClash(config)
	}

	if isClashClientType(clientType) {
		if clashYAMLHasGroups(rawData) {
			return filterSnellV6FromClashYAML(rawData), nil
		}
		_, yamlBytes, err := buildBuiltinClashConfig(proxyMaps, nil, compatMode)
		return yamlBytes, err
	}

	return h.convertClashProxiesToClient(ctx, config, proxies, clientType, compatMode)
}

func (h *SubscriptionHandler) convertClashProxiesToClient(
	_ context.Context,
	fullConfig map[string]any,
	proxies []substore.Proxy,
	clientType string,
	compatMode bool,
) ([]byte, error) {
	if isLoonClientType(clientType) {
		normalizeLoonHysteria2Passwords(proxies)
	}

	switch clientType {
	case "clash-to-surge":
		clashConfig := parseSubstoreClashConfig(fullConfig)
		surgeConfig, err := substore.BuildCompleteSurgeConfig(clashConfig, proxies, nil, false)
		if err != nil {
			return nil, fmt.Errorf("failed to build Surge config: %w", err)
		}
		return []byte(surgeConfig), nil

	case "clash-to-loon":
		clashConfig := parseSubstoreClashConfig(fullConfig)
		loonConfig, err := substore.BuildCompleteLoonConfig(clashConfig, proxies)
		if err != nil {
			return nil, fmt.Errorf("failed to build Loon config: %w", err)
		}
		return []byte(loonConfig), nil

	case "clash-to-loon-kelee":
		result, err := substore.BuildLoonKeleeConfig(proxies)
		if err != nil {
			return nil, fmt.Errorf("failed to build Loon kelee config: %w", err)
		}
		return []byte(result), nil
	}

	factory := substore.GetDefaultFactory()
	producer, err := factory.GetProducer(clientType)
	if err != nil {
		return nil, fmt.Errorf("unsupported client type '%s': %w", clientType, err)
	}

	opts := &substore.ProduceOptions{
		FullConfig:              fullConfig,
		ClientCompatibilityMode: compatMode,
	}
	// Shadowrocket: 订阅链接加在首页「订阅」里，只认节点列表。传入 FullConfig 会产出完整 .conf，
	// 导致 Shadowrocket 的订阅解析识别不到节点；置空 FullConfig 仅输出适配后的 proxies 列表。
	if clientType == "shadowrocket" {
		opts.FullConfig = nil
	}

	produceBytes := func(list []substore.Proxy) ([]byte, error) {
		result, prodErr := producer.Produce(list, "", opts)
		if prodErr != nil {
			return nil, fmt.Errorf("failed to produce subscription: %w", prodErr)
		}
		switch v := result.(type) {
		case string:
			return []byte(v), nil
		case []byte:
			return v, nil
		default:
			return nil, fmt.Errorf("unexpected result type from producer: %T, expected string or []byte", result)
		}
	}

	out, err := produceBytes(proxies)
	if err != nil {
		return nil, err
	}

	// 若该客户端过滤完后一个可用节点都不剩（如仅有不支持协议），补占位节点避免客户端误判为空订阅。
	trimmed := strings.TrimSpace(string(out))
	if trimmed == "" || (clientType == "shadowrocket" && trimmed == "proxies:") {
		placeholder := []substore.Proxy{substore.Proxy(noAvailableNodeClashProxy())}
		if fallback, ferr := produceBytes(placeholder); ferr == nil && strings.TrimSpace(string(fallback)) != "" {
			return fallback, nil
		}
	}

	return out, nil
}

// yamlMapGet 从 MappingNode 中读取指定 key 的字符串值
func yamlMapGet(node *yaml.Node, key string) string {
	for i := 0; i < len(node.Content)-1; i += 2 {
		if node.Content[i].Value == key {
			return node.Content[i+1].Value
		}
	}
	return ""
}

// sortNodesByNodeOrder 根据用户配置的节点顺序对 storage.Node 切片进行排序
func sortNodesByNodeOrder(nodes []storage.Node, nodeOrder []int64) {
	if len(nodeOrder) == 0 || len(nodes) == 0 {
		return
	}

	nodeIDToPosition := make(map[int64]int, len(nodeOrder))
	for pos, nodeID := range nodeOrder {
		nodeIDToPosition[nodeID] = pos
	}

	sort.SliceStable(nodes, func(i, j int) bool {
		posI, foundI := nodeIDToPosition[nodes[i].ID]
		posJ, foundJ := nodeIDToPosition[nodes[j].ID]

		if !foundI {
			return false
		}
		if !foundJ {
			return true
		}
		return posI < posJ
	})
}

// generateFromTemplate 基于绑定的 sing-box (.json) 模板生成订阅配置
func (h *SubscriptionHandler) generateFromTemplate(ctx context.Context, username string, subscribeFile storage.SubscribeFile) ([]byte, error) {
	if !isSingboxTemplateFile(subscribeFile.TemplateFilename) {
		return nil, errors.New("仅支持 sing-box (.json) 模板")
	}

	templatePath := filepath.Join("rule_templates", subscribeFile.TemplateFilename)
	templateContent, err := os.ReadFile(templatePath)
	if err != nil {
		return nil, fmt.Errorf("读取模板文件失败: %w", err)
	}
	logger.Info("[模板生成] 读取 sing-box 模板文件", "template", subscribeFile.TemplateFilename, "bytes", len(templateContent))

	nodes, relayGroups, err := h.collectSingboxNodesAndRelayGroups(ctx, username, subscribeFile)
	if err != nil {
		return nil, err
	}

	result, err := injectSingboxNodesIntoTemplate(string(templateContent), nodes, relayGroups)
	if err != nil {
		return nil, fmt.Errorf("生成 sing-box 配置失败: %w", err)
	}
	return []byte(result), nil
}

// generateFromAllNodes 为永久订阅从节点表实时组装规范的 sing-box 配置。
func (h *SubscriptionHandler) generateFromAllNodes(ctx context.Context, username string, subscribeFile storage.SubscribeFile) ([]byte, error) {
	subscribeFile.AllNodes = true
	subscribeFile.TemplateFilename = ""
	nodes, relayGroups, err := h.collectSingboxNodesAndRelayGroups(ctx, username, subscribeFile)
	if err != nil {
		return nil, err
	}
	return buildSingboxConfigFromNodes(nodes, relayGroups)
}

// generateFromDynamicNodes 按订阅配置的节点/标签过滤从节点表实时组装规范的 sing-box 配置。
func (h *SubscriptionHandler) generateFromDynamicNodes(ctx context.Context, username string, subscribeFile storage.SubscribeFile) ([]byte, error) {
	nodes, relayGroups, err := h.collectSingboxNodesAndRelayGroups(ctx, username, subscribeFile)
	if err != nil {
		return nil, err
	}
	return buildSingboxConfigFromNodes(nodes, relayGroups)
}

func (h *SubscriptionHandler) collectSingboxNodesAndRelayGroups(ctx context.Context, username string, subscribeFile storage.SubscribeFile) ([]singboxNodeInput, []map[string]any, error) {
	nodeOwner := username
	if user, err := h.repo.GetUser(ctx, username); err == nil && user.Role != storage.RoleAdmin {
		if adminName, err := h.repo.GetAdminUsername(ctx); err == nil {
			nodeOwner = adminName
		}
	}
	nodes, err := h.repo.ListNodes(ctx, nodeOwner)
	if err != nil {
		return nil, nil, fmt.Errorf("获取节点列表失败: %w", err)
	}
	nodes = filterProbeRemovedNodes(nodes)

	if settings, err := h.repo.GetUserSettings(ctx, username); err == nil && len(settings.NodeOrder) > 0 {
		sortNodesByNodeOrder(nodes, settings.NodeOrder)
	}

	selectedNodeIDsMap := make(map[int64]bool, len(subscribeFile.SelectedNodeIDs))
	for _, id := range subscribeFile.SelectedNodeIDs {
		selectedNodeIDsMap[id] = true
	}
	hasNodeFilter := !subscribeFile.AllNodes && len(selectedNodeIDsMap) > 0

	selectedTagsMap := make(map[string]bool)
	for _, tag := range subscribeFile.SelectedTags {
		selectedTagsMap[tag] = true
	}
	hasTagFilter := !subscribeFile.AllNodes && !hasNodeFilter && len(selectedTagsMap) > 0

	nodeIDToName := make(map[int64]string, len(nodes))
	nodeByID := make(map[int64]storage.Node, len(nodes))
	for _, node := range nodes {
		nodeIDToName[node.ID] = node.NodeName
		nodeByID[node.ID] = node
	}

	buildSingboxNode := func(node storage.Node, selectable bool) (singboxNodeInput, bool) {
		raw := strings.TrimSpace(node.SingboxConfig)
		if raw == "" {
			return singboxNodeInput{}, false
		}
		var cfg map[string]any
		if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
			logger.Info("[模板生成] 解析节点 sing-box 配置失败，跳过", "node", node.NodeName, "error", err)
			return singboxNodeInput{}, false
		}
		typ, _ := cfg["type"].(string)
		if strings.TrimSpace(typ) == "" {
			logger.Warn("[模板生成] 节点配置缺少 type,本次不下发", "node_id", node.ID, "node", node.NodeName)
			return singboxNodeInput{}, false
		}
		cfg["tag"] = node.NodeName
		delete(cfg, "name")
		if node.ChainProxyNodeID != nil {
			if targetName, ok := nodeIDToName[*node.ChainProxyNodeID]; ok {
				cfg["detour"] = targetName
			}
		}
		if len(node.RelayGroupNodeIDs) > 0 && node.RelayGroupName != "" {
			cfg["detour"] = node.RelayGroupName
		}

		kind := singbox.NormalizeResourceKind(node.ResourceKind, typ)
		marshaled, err := json.Marshal(cfg)
		if err != nil {
			return singboxNodeInput{}, false
		}
		if _, err := singbox.ValidateNodeJSON(string(marshaled), kind); err != nil {
			logger.Warn("[模板生成] 节点 sing-box 配置校验失败,本次不下发", "node_id", node.ID, "node", node.NodeName, "error", err)
			return singboxNodeInput{}, false
		}
		return singboxNodeInput{
			Tag:          node.NodeName,
			ResourceKind: kind,
			Data:         cfg,
			Selectable:   selectable,
		}, true
	}

	var primaryNodes []singboxNodeInput
	seenTags := make(map[string]bool)
	for _, node := range nodes {
		if !node.Enabled {
			continue
		}
		if hasNodeFilter && !selectedNodeIDsMap[node.ID] {
			continue
		}
		if hasTagFilter && !node.HasAnyTag(selectedTagsMap) {
			continue
		}
		if seenTags[node.NodeName] {
			logger.Warn("[DEDUP] 移除重复节点", "user", username, "node", node.NodeName)
			continue
		}
		item, ok := buildSingboxNode(node, true)
		if !ok {
			continue
		}
		primaryNodes = append(primaryNodes, item)
		seenTags[node.NodeName] = true
	}

	relayGroupMap := make(map[string]map[string]any)
	var extraNodes []singboxNodeInput
	for _, node := range nodes {
		if !node.Enabled || len(node.RelayGroupNodeIDs) == 0 || node.RelayGroupName == "" {
			continue
		}
		if hasNodeFilter && !selectedNodeIDsMap[node.ID] {
			continue
		}
		if hasTagFilter && !node.HasAnyTag(selectedTagsMap) {
			continue
		}
		if _, exists := relayGroupMap[node.RelayGroupName]; exists {
			continue
		}
		var groupProxies []string
		for _, rid := range node.RelayGroupNodeIDs {
			member, ok := nodeByID[rid]
			if !ok || !member.Enabled {
				continue
			}
			groupProxies = append(groupProxies, member.NodeName)
			if !seenTags[member.NodeName] {
				if item, ok := buildSingboxNode(member, true); ok {
					extraNodes = append(extraNodes, item)
					seenTags[member.NodeName] = true
				}
			}
		}
		if len(groupProxies) > 0 {
			relayGroupMap[node.RelayGroupName] = map[string]any{
				"name":      node.RelayGroupName,
				"type":      "urltest",
				"proxies":   groupProxies,
				"url":       "https://www.gstatic.com/generate_204",
				"interval":  300,
				"tolerance": 50,
			}
		}
	}
	var relayGroups []map[string]any
	for _, rg := range relayGroupMap {
		relayGroups = append(relayGroups, rg)
	}

	allMaps := make([]map[string]any, 0, len(primaryNodes)+len(extraNodes))
	for _, item := range primaryNodes {
		allMaps = append(allMaps, item.Data)
	}
	for _, item := range extraNodes {
		allMaps = append(allMaps, item.Data)
	}
	unpinPublicCACertProxies(allMaps)

	if len(primaryNodes) == 0 {
		logger.Warn("[模板生成] 没有可发的节点,下发占位配置", "subscribe", subscribeFile.Name, "user", username)
		placeholder := noAvailableNodeProxy()
		tag, _ := placeholder["tag"].(string)
		primaryNodes = append(primaryNodes, singboxNodeInput{
			Tag:          tag,
			ResourceKind: singbox.ResourceKindOutbound,
			Data:         placeholder,
			Selectable:   true,
		})
	}

	rootNodes := make([]singboxNodeInput, 0, len(primaryNodes)+len(extraNodes))
	rootNodes = append(rootNodes, primaryNodes...)
	rootNodes = append(rootNodes, extraNodes...)
	return rootNodes, relayGroups, nil
}

// createSubInfoNodes creates subscription info nodes (expire time and remaining traffic)
func createSubInfoNodes(config storage.SystemConfig, expireAt *time.Time, remainingTraffic int64) []*yaml.Node {
	var nodes []*yaml.Node

	expireName := config.SubInfoExpirePrefix + " "
	if expireAt != nil {
		expireName += expireAt.Format("2006-01-02")
	} else {
		expireName += "永久"
	}

	trafficName := config.SubInfoTrafficPrefix + " " + formatTrafficSize(remainingTraffic)

	createDummyNode := func(name string) *yaml.Node {
		return &yaml.Node{
			Kind: yaml.MappingNode,
			Content: []*yaml.Node{
				{Kind: yaml.ScalarNode, Value: "name"},
				{Kind: yaml.ScalarNode, Value: name},
				{Kind: yaml.ScalarNode, Value: "type"},
				{Kind: yaml.ScalarNode, Value: "ss"},
				{Kind: yaml.ScalarNode, Value: "server"},
				{Kind: yaml.ScalarNode, Value: "sub.info.node"},
				{Kind: yaml.ScalarNode, Value: "port"},
				{Kind: yaml.ScalarNode, Value: "443", Tag: "!!int"},
				{Kind: yaml.ScalarNode, Value: "password"},
				{Kind: yaml.ScalarNode, Value: "SubInfoNode"},
				{Kind: yaml.ScalarNode, Value: "cipher"},
				{Kind: yaml.ScalarNode, Value: "aes-128-gcm"},
			},
		}
	}

	nodes = append(nodes, createDummyNode(expireName), createDummyNode(trafficName))
	return nodes
}

func isV2RayClientType(clientType string) bool {
	return clientType == "v2ray" || clientType == "uri"
}

func prependSubInfoNodesToClash(data []byte, config storage.SystemConfig, expireAt *time.Time, remainingTraffic int64) ([]byte, error) {
	var root yaml.Node
	if err := yaml.Unmarshal(data, &root); err != nil {
		return data, err
	}
	if len(root.Content) == 0 || root.Content[0].Kind != yaml.MappingNode {
		return data, fmt.Errorf("unexpected yaml structure")
	}
	rootMap := root.Content[0]
	for i := 0; i+1 < len(rootMap.Content); i += 2 {
		if rootMap.Content[i].Value == "proxies" {
			if proxiesNode := rootMap.Content[i+1]; proxiesNode.Kind == yaml.SequenceNode {
				infoNodes := createSubInfoNodes(config, expireAt, remainingTraffic)
				proxiesNode.Content = append(infoNodes, proxiesNode.Content...)
			}
			break
		}
	}
	out, err := yaml.Marshal(&root)
	if err != nil {
		return data, err
	}
	return out, nil
}

func formatTrafficSize(bytes int64) string {
	if bytes <= 0 {
		return "0B"
	}
	gb := float64(bytes) / (1024 * 1024 * 1024)
	if gb >= 1 {
		return fmt.Sprintf("%.2fGB", gb)
	}
	mb := float64(bytes) / (1024 * 1024)
	if mb >= 1 {
		return fmt.Sprintf("%.2fMB", mb)
	}
	kb := float64(bytes) / 1024
	return fmt.Sprintf("%.2fKB", kb)
}

func deduplicateProxies(data []byte, username string) []byte {
	var config map[string]any
	if err := yaml.Unmarshal(data, &config); err != nil {
		return data
	}

	changed := false

	if proxiesRaw, ok := config["proxies"]; ok {
		if proxies, ok := proxiesRaw.([]any); ok {
			seen := make(map[string]bool)
			deduped := make([]any, 0, len(proxies))
			for _, p := range proxies {
				pm, ok := p.(map[string]any)
				if !ok {
					deduped = append(deduped, p)
					continue
				}
				name, _ := pm["name"].(string)
				if name == "" {
					deduped = append(deduped, p)
					continue
				}
				if seen[name] {
					logger.Warn("[DEDUP] 移除重复节点",
						"user", username,
						"node", name,
					)
					changed = true
					continue
				}
				seen[name] = true
				deduped = append(deduped, p)
			}
			if changed {
				config["proxies"] = deduped
			}
		}
	}

	if groupsRaw, ok := config["proxy-groups"]; ok {
		if groups, ok := groupsRaw.([]any); ok {
			for _, g := range groups {
				gm, ok := g.(map[string]any)
				if !ok {
					continue
				}
				groupName, _ := gm["name"].(string)
				proxiesRaw, ok := gm["proxies"]
				if !ok {
					continue
				}
				proxies, ok := proxiesRaw.([]any)
				if !ok {
					continue
				}
				seen := make(map[string]bool)
				deduped := make([]any, 0, len(proxies))
				for _, p := range proxies {
					name, _ := p.(string)
					if name == "" {
						deduped = append(deduped, p)
						continue
					}
					if seen[name] {
						logger.Warn("[DEDUP] 移除 proxy-group 中重复引用",
							"user", username,
							"group", groupName,
							"node", name,
						)
						changed = true
						continue
					}
					seen[name] = true
					deduped = append(deduped, p)
				}
				gm["proxies"] = deduped
			}
		}
	}

	if !changed {
		return data
	}

	out, err := yaml.Marshal(config)
	if err != nil {
		return data
	}
	return out
}
