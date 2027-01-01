package handler

import (
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"miaomiaowu/internal/logger"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/singbox"
	"miaomiaowu/internal/storage"

	"github.com/MMWOrg/mmwX-plugins/proxyparser"
	"github.com/MMWOrg/mmwX-plugins/proxyparser/substore"
	"gopkg.in/yaml.v3"
)

// safeURLDecode 安全地进行 URL 解码，解码失败时返回原字符串
func safeURLDecode(s string) string {
	if s == "" {
		return s
	}
	decoded, err := url.QueryUnescape(s)
	if err != nil {
		return s
	}
	return decoded
}

// decodeProxyURLFields 对代理节点中可能包含 URL 编码的字段进行解码
// 主要处理 path、host 等字段，支持 ws-opts、h2-opts、grpc-opts 等传输层配置
func decodeProxyURLFields(proxy map[string]any) {
	// 处理 ws-opts
	if wsOpts, ok := proxy["ws-opts"].(map[string]any); ok {
		if path, ok := wsOpts["path"].(string); ok {
			wsOpts["path"] = safeURLDecode(path)
		}
		if headers, ok := wsOpts["headers"].(map[string]any); ok {
			if host, ok := headers["Host"].(string); ok {
				headers["Host"] = safeURLDecode(host)
			}
		}
	}

	// 处理 h2-opts
	if h2Opts, ok := proxy["h2-opts"].(map[string]any); ok {
		if path, ok := h2Opts["path"].(string); ok {
			h2Opts["path"] = safeURLDecode(path)
		}
		if host, ok := h2Opts["host"].(string); ok {
			h2Opts["host"] = safeURLDecode(host)
		}
		// host 也可能是数组
		if hosts, ok := h2Opts["host"].([]any); ok {
			for i, h := range hosts {
				if hs, ok := h.(string); ok {
					hosts[i] = safeURLDecode(hs)
				}
			}
		}
	}

	// 处理 grpc-opts
	if grpcOpts, ok := proxy["grpc-opts"].(map[string]any); ok {
		if serviceName, ok := grpcOpts["grpc-service-name"].(string); ok {
			grpcOpts["grpc-service-name"] = safeURLDecode(serviceName)
		}
	}

	// 处理顶层的 path 和 host 字段（某些协议可能直接放在顶层）
	if path, ok := proxy["path"].(string); ok {
		proxy["path"] = safeURLDecode(path)
	}
	if host, ok := proxy["host"].(string); ok {
		proxy["host"] = safeURLDecode(host)
	}

	// 处理 sni 和 servername 字段（TLS 相关）
	if sni, ok := proxy["sni"].(string); ok {
		proxy["sni"] = safeURLDecode(sni)
	}
	if servername, ok := proxy["servername"].(string); ok {
		proxy["servername"] = safeURLDecode(servername)
	}
}

func applyNodeNameFilterToClashProxies(proxies []map[string]any, filterRegex *regexp.Regexp, filterPattern string) ([]map[string]any, int) {
	if filterRegex == nil || len(proxies) == 0 {
		return proxies, 0
	}

	proxyAny := make([]any, 0, len(proxies))
	for _, proxy := range proxies {
		proxyAny = append(proxyAny, proxy)
	}

	filteredAny, filteredCount := applyNodeNameFilterToProxies(proxyAny, filterRegex, filterPattern)
	filteredProxies := make([]map[string]any, 0, len(filteredAny))
	for _, proxy := range filteredAny {
		if proxyMap, ok := proxy.(map[string]any); ok {
			filteredProxies = append(filteredProxies, proxyMap)
		}
	}

	return filteredProxies, filteredCount
}

const defaultSingboxFetchUserAgent = "sing-box/1.14.0"

func parseFetchedSubscriptionContent(body []byte) ([]map[string]any, string, error) {
	proxies, kind, decoded, err := proxyparser.Preprocess(body)
	if err != nil {
		return nil, "", fmt.Errorf("预处理订阅内容失败: %w", err)
	}

	switch kind {
	case proxyparser.ContentHTML:
		return nil, "", errors.New("订阅内容是 HTML 页面，不是有效的代理订阅")
	case proxyparser.ContentURIList:
		if len(proxies) == 0 {
			return nil, "", errors.New("订阅中没有找到代理节点")
		}
		return proxies, "URI 列表", nil
	}

	if sbNodes, _, ok := singbox.ExtractNodesFromSingboxConfig(decoded); ok {
		if len(sbNodes) == 0 {
			return nil, "", errors.New("订阅中没有找到代理节点")
		}
		return sbNodes, "sing-box JSON", nil
	}

	var clashConfig struct {
		Proxies []map[string]any `yaml:"proxies"`
	}
	if err := yaml.Unmarshal(decoded, &clashConfig); err != nil {
		return nil, "", fmt.Errorf("解析订阅内容失败: %w", err)
	}
	if len(clashConfig.Proxies) == 0 {
		return nil, "", errors.New("订阅中没有找到代理节点")
	}

	return clashConfig.Proxies, "Clash YAML", nil
}

type nodesHandler struct {
	repo         *storage.TrafficRepository
	subscribeDir string
}

// NewNodesHandler returns an admin-only handler that manages proxy nodes.
func NewNodesHandler(repo *storage.TrafficRepository, subscribeDir string) http.Handler {
	if repo == nil {
		panic("nodes handler requires repository")
	}

	return &nodesHandler{
		repo:         repo,
		subscribeDir: subscribeDir,
	}
}

func (h *nodesHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/api/admin/nodes")
	path = strings.Trim(path, "/")

	switch {
	// 节点管理列表的隐藏 / 取消隐藏(见 nodes_hidden.go)
	case path == "hidden" && (r.Method == http.MethodGet || r.Method == http.MethodPost):
		h.handleHiddenNodes(w, r)
	case path == "" && r.Method == http.MethodGet:
		h.handleList(w, r)
	case path == "" && r.Method == http.MethodPost:
		h.handleCreate(w, r)
	case path == "batch" && r.Method == http.MethodPost:
		h.handleBatchCreate(w, r)
	case path == "fetch-subscription" && r.Method == http.MethodPost:
		h.handleFetchSubscription(w, r)
	case path == "parse-uris" && r.Method == http.MethodPost:
		h.handleParseURIs(w, r)
	case path == "export-uri" && r.Method == http.MethodPost:
		h.handleExportURI(w, r)
	case path == "validate" && r.Method == http.MethodPost:
		h.handleValidateNode(w, r)
	case strings.HasSuffix(path, "/server") && r.Method == http.MethodPut:
		idSegment := strings.TrimSuffix(path, "/server")
		h.handleUpdateServer(w, r, idSegment)
	case strings.HasSuffix(path, "/restore-server") && r.Method == http.MethodPut:
		idSegment := strings.TrimSuffix(path, "/restore-server")
		h.handleRestoreServer(w, r, idSegment)
	case strings.HasSuffix(path, "/config") && r.Method == http.MethodPut:
		idSegment := strings.TrimSuffix(path, "/config")
		h.handleUpdateConfig(w, r, idSegment)
	case path != "" && path != "batch" && path != "fetch-subscription" && !strings.HasSuffix(path, "/server") && !strings.HasSuffix(path, "/restore-server") && !strings.HasSuffix(path, "/config") && (r.Method == http.MethodPut || r.Method == http.MethodPatch):
		h.handleUpdate(w, r, path)
	case path != "" && path != "batch" && path != "fetch-subscription" && r.Method == http.MethodDelete:
		h.handleDelete(w, r, path)
	case path == "clear" && r.Method == http.MethodPost:
		h.handleClearAll(w, r)
	case path == "batch-delete" && r.Method == http.MethodPost:
		h.handleBatchDelete(w, r)
	case path == "batch-rename" && r.Method == http.MethodPost:
		h.handleBatchRename(w, r)
	case path == "batch-disable-skip-cert" && r.Method == http.MethodPost:
		h.handleBatchDisableSkipCert(w, r)
	case path == "batch-reality-options" && r.Method == http.MethodPost:
		h.handleBatchRealityOptions(w, r)
	default:
		allowed := []string{http.MethodGet, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete}
		methodNotAllowed(w, allowed...)
	}
}

func (h *nodesHandler) handleList(w http.ResponseWriter, r *http.Request) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}

	nodes, err := h.repo.ListNodes(r.Context(), username)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	respondJSON(w, http.StatusOK, map[string]any{
		"nodes": convertNodes(nodes),
	})
}

func (h *nodesHandler) handleCreate(w http.ResponseWriter, r *http.Request) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}

	var req nodeRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}
	req.parseChainProxyNodeID()
	req.parseEnabled()

	// 校验节点名称不为空
	if strings.TrimSpace(req.NodeName) == "" {
		logger.Info("[节点创建] 节点名称为空")
		writeBadRequest(w, "节点名称不能为空")
		return
	}

	// 校验节点名称是否重复（数据库层面）
	exists, err := h.repo.CheckNodeNameExists(r.Context(), req.NodeName, username, 0)
	if err != nil {
		logger.Info("[节点创建] 检查节点名称重复失败", "error", err)
		writeError(w, http.StatusInternalServerError, errors.New("服务器错误"))
		return
	}
	if exists {
		logger.Info("[节点创建] 节点名称重复", "node_name", req.NodeName)
		writeBadRequest(w, fmt.Sprintf("节点名称 \"%s\" 已存在，请使用其他名称", req.NodeName))
		return
	}

	// 校验 sing-box 配置格式（支持 outbound 与 endpoint）
	resourceKind := req.ResourceKind
	protocol := req.Protocol
	if strings.TrimSpace(req.SingboxConfig) != "" {
		var sbConfig map[string]any
		if err := json.Unmarshal([]byte(req.SingboxConfig), &sbConfig); err != nil {
			logger.Info("[节点创建] sing-box 配置格式错误", "error", err)
			writeBadRequest(w, "sing-box 配置格式错误: "+err.Error())
			return
		}

		if tag, _ := sbConfig["tag"].(string); tag == "" {
			sbConfig["tag"] = req.NodeName
			if updated, err := json.Marshal(sbConfig); err == nil {
				req.SingboxConfig = string(updated)
			}
		} else if tag != req.NodeName {
			logger.Info("[节点创建] 配置 tag 不匹配: 节点名=, 配置 tag=", "node_name", req.NodeName, "param", tag)
			writeBadRequest(w, "sing-box 配置中的 tag 字段必须与节点名称一致")
			return
		}

		validated, err := singbox.ValidateNodeJSON(req.SingboxConfig, resourceKind)
		if err != nil {
			logger.Info("[节点创建] sing-box 配置校验失败", "error", err)
			writeBadRequest(w, "sing-box 配置校验失败: "+err.Error())
			return
		}
		resourceKind = validated.ResourceKind
		if validated.Protocol != "" && protocol == "" {
			protocol = validated.Protocol
		}
	} else {
		resourceKind = singbox.NormalizeResourceKind(resourceKind, protocol)
	}

	req.SingboxConfig = normalizeNodeConfigJSON(req.SingboxConfig)
	if req.ParsedConfig == "" {
		req.ParsedConfig = req.SingboxConfig
	} else {
		req.ParsedConfig = normalizeNodeConfigJSON(req.ParsedConfig)
	}

	logger.Info("[节点创建] 校验通过 - 节点名称, 用户", "node_name", req.NodeName, "user", username)

	var relayGroupNodeIDs []int64
	if req.RawRelayGroupNodeIDs != nil && string(req.RawRelayGroupNodeIDs) != "null" {
		_ = json.Unmarshal(req.RawRelayGroupNodeIDs, &relayGroupNodeIDs)
	}

	node := storage.Node{
		Username:          username,
		RawURL:            req.RawURL,
		NodeName:          req.NodeName,
		Protocol:          protocol,
		ParsedConfig:      req.ParsedConfig,
		SingboxConfig:     req.SingboxConfig,
		ResourceKind:      resourceKind,
		Enabled:           req.resolvedEnabled(true),
		Tag:               req.Tag,
		Tags:              req.Tags,
		ChainProxyNodeID:  req.ChainProxyNodeID,
		RelayGroupName:    req.RelayGroupName,
		RelayGroupNodeIDs: relayGroupNodeIDs,
	}
	if len(node.Tags) == 0 && node.Tag != "" {
		node.Tags = []string{node.Tag}
	}

	created, err := h.repo.CreateNode(r.Context(), node)
	if err != nil {
		logger.Info("[节点创建] 数据库创建失败", "error", err)
		writeError(w, http.StatusBadRequest, err)
		return
	}

	logger.Info("[节点创建] 成功 - ID, 节点名称", "id", created.ID, "node_name", created.NodeName)

	respondJSON(w, http.StatusCreated, map[string]any{
		"node": convertNode(created),
	})
}

func (h *nodesHandler) handleBatchCreate(w http.ResponseWriter, r *http.Request) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}

	var req struct {
		Nodes []nodeRequest `json:"nodes"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	if len(req.Nodes) == 0 {
		writeBadRequest(w, "节点列表不能为空")
		return
	}

	nodes := make([]storage.Node, 0, len(req.Nodes))
	for _, n := range req.Nodes {
		if n.NodeName == "" || strings.TrimSpace(n.SingboxConfig) == "" {
			continue
		}
		sbConfig := singbox.RewriteTag(n.SingboxConfig, n.NodeName)
		validated, err := singbox.ValidateNodeJSON(sbConfig, n.ResourceKind)
		if err != nil {
			writeBadRequest(w, fmt.Sprintf("节点 %q 的 sing-box 配置校验失败: %s", n.NodeName, err.Error()))
			return
		}
		protocol := n.Protocol
		if protocol == "" {
			protocol = validated.Protocol
		}
		parsedConfig := n.ParsedConfig
		if parsedConfig == "" {
			parsedConfig = sbConfig
		}
		nodes = append(nodes, storage.Node{
			Username:      username,
			RawURL:        n.RawURL,
			NodeName:      n.NodeName,
			Protocol:      protocol,
			ParsedConfig:  parsedConfig,
			SingboxConfig: sbConfig,
			ResourceKind:  validated.ResourceKind,
			Enabled:       n.resolvedEnabled(true),
			Tag:           n.Tag,
			Tags:          n.Tags,
		})
	}

	if len(nodes) == 0 {
		writeBadRequest(w, "没有有效的节点可以保存")
		return
	}

	created, err := h.repo.BatchCreateNodes(r.Context(), nodes)
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}

	respondJSON(w, http.StatusCreated, map[string]any{
		"nodes": convertNodes(created),
	})
}

func (h *nodesHandler) handleUpdate(w http.ResponseWriter, r *http.Request, idSegment string) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}

	id, err := strconv.ParseInt(idSegment, 10, 64)
	if err != nil || id <= 0 {
		writeBadRequest(w, "无效的节点标识")
		return
	}

	existing, err := h.repo.GetNode(r.Context(), id, username)
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, storage.ErrNodeNotFound) {
			status = http.StatusNotFound
		}
		writeError(w, status, err)
		return
	}

	// Save old node name for YAML sync
	oldNodeName := existing.NodeName

	var req nodeRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}
	req.parseChainProxyNodeID()
	req.parseEnabled()

	// 如果节点名称被修改，需要校验新名称
	if req.NodeName != "" && req.NodeName != oldNodeName {
		// 校验节点名称不为空
		if strings.TrimSpace(req.NodeName) == "" {
			logger.Info("[节点更新] 节点名称为空")
			writeBadRequest(w, "节点名称不能为空")
			return
		}

		// 校验节点名称是否重复（数据库层面）
		exists, err := h.repo.CheckNodeNameExists(r.Context(), req.NodeName, username, id)
		if err != nil {
			logger.Info("[节点更新] 检查节点名称重复失败", "error", err)
			writeError(w, http.StatusInternalServerError, errors.New("服务器错误"))
			return
		}
		if exists {
			logger.Info("[节点更新] 节点名称重复", "node_name", req.NodeName)
			writeBadRequest(w, fmt.Sprintf("节点名称 \"%s\" 已存在，请使用其他名称", req.NodeName))
			return
		}
	}

	// 如果 sing-box 配置被修改，需要校验格式
	validatedKind := existing.ResourceKind
	if strings.TrimSpace(req.SingboxConfig) != "" {
		var sbConfig map[string]any
		if err := json.Unmarshal([]byte(req.SingboxConfig), &sbConfig); err != nil {
			logger.Info("[节点更新] sing-box 配置格式错误", "error", err)
			writeBadRequest(w, "sing-box 配置格式错误: "+err.Error())
			return
		}

		newNodeName := req.NodeName
		if newNodeName == "" {
			newNodeName = oldNodeName
		}
		if tag, _ := sbConfig["tag"].(string); tag == "" {
			sbConfig["tag"] = newNodeName
			if updated, err := json.Marshal(sbConfig); err == nil {
				req.SingboxConfig = string(updated)
			}
		} else if tag != newNodeName {
			logger.Info("[节点更新] 配置 tag 不匹配: 节点名=, 配置 tag=", "value", newNodeName, "param", tag)
			writeBadRequest(w, "sing-box 配置中的 tag 字段必须与节点名称一致")
			return
		}

		kindHint := req.ResourceKind
		if kindHint == "" {
			kindHint = existing.ResourceKind
		}
		validated, err := singbox.ValidateNodeJSON(req.SingboxConfig, kindHint)
		if err != nil {
			logger.Info("[节点更新] sing-box 配置校验失败", "error", err)
			writeBadRequest(w, "sing-box 配置校验失败: "+err.Error())
			return
		}
		validatedKind = validated.ResourceKind
		if validated.Protocol != "" && req.Protocol == "" {
			req.Protocol = validated.Protocol
		}
	} else if req.ResourceKind != "" {
		validatedKind = singbox.NormalizeResourceKind(req.ResourceKind, existing.Protocol)
	}

	req.SingboxConfig = normalizeNodeConfigJSON(req.SingboxConfig)
	req.ParsedConfig = normalizeNodeConfigJSON(req.ParsedConfig)

	logger.Info("[节点更新] 校验通过 - 节点ID, 旧名称, 新名称", "value", id, "param", oldNodeName, "node_name", req.NodeName)

	// Update fields
	if req.RawURL != "" {
		existing.RawURL = req.RawURL
	}
	if req.NodeName != "" {
		existing.NodeName = req.NodeName
		if req.SingboxConfig == "" && existing.SingboxConfig != "" {
			existing.SingboxConfig = singbox.RewriteTag(existing.SingboxConfig, req.NodeName)
		}
	}
	if req.Protocol != "" {
		existing.Protocol = req.Protocol
	}
	if req.ParsedConfig != "" {
		existing.ParsedConfig = req.ParsedConfig
	}
	if req.SingboxConfig != "" {
		existing.SingboxConfig = req.SingboxConfig
	}
	if validatedKind != "" {
		existing.ResourceKind = validatedKind
	}
	if req.Tag != "" {
		existing.Tag = req.Tag
	}
	if len(req.Tags) > 0 {
		existing.Tags = req.Tags
		existing.Tag = req.Tags[0]
	}
	// 仅在请求显式带 enabled 时更新，避免解除/创建中转组等局部更新把节点误置为禁用
	if req.hasEnabled() {
		existing.Enabled = req.Enabled
	}
	if req.hasChainProxyNodeID() {
		existing.ChainProxyNodeID = req.ChainProxyNodeID
	}
	if req.RawRelayGroupNodeIDs != nil {
		var relayIDs []int64
		if string(req.RawRelayGroupNodeIDs) != "null" {
			_ = json.Unmarshal(req.RawRelayGroupNodeIDs, &relayIDs)
		}
		existing.RelayGroupNodeIDs = relayIDs
		existing.RelayGroupName = req.RelayGroupName
	}

	updated, err := h.repo.UpdateNode(r.Context(), existing)
	if err != nil {
		logger.Info("[节点更新] 数据库更新失败", "error", err)
		status := http.StatusBadRequest
		if errors.Is(err, storage.ErrNodeNotFound) {
			status = http.StatusNotFound
		}
		writeError(w, status, err)
		return
	}

	logger.Info("[节点更新] 数据库更新成功 - 节点ID, 节点名称", "id", updated.ID, "node_name", updated.NodeName)

	respondJSON(w, http.StatusOK, map[string]any{
		"node": convertNode(updated),
	})
}

func (h *nodesHandler) handleUpdateServer(w http.ResponseWriter, r *http.Request, idSegment string) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}

	id, err := strconv.ParseInt(idSegment, 10, 64)
	if err != nil || id <= 0 {
		writeBadRequest(w, "无效的节点标识")
		return
	}

	existing, err := h.repo.GetNode(r.Context(), id, username)
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, storage.ErrNodeNotFound) {
			status = http.StatusNotFound
		}
		writeError(w, status, err)
		return
	}

	var req struct {
		Server string `json:"server"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	if req.Server == "" {
		writeBadRequest(w, "服务器地址不能为空")
		return
	}

	// Save original server before updating (only if not already saved)
	if existing.OriginalServer == "" {
		var currentMap map[string]any
		if json.Unmarshal([]byte(existing.SingboxConfig), &currentMap) == nil {
			if currentServer, _ := singbox.ExtractServerPort(currentMap); currentServer != "" {
				existing.OriginalServer = currentServer
			}
		}
	}

	// 更新 ParsedConfig 和 SingboxConfig 中的 server 字段
	if updatedParsed, err := singbox.UpdateServer(existing.ParsedConfig, req.Server); err == nil {
		existing.ParsedConfig = updatedParsed
	}
	if updatedSB, err := singbox.UpdateServer(existing.SingboxConfig, req.Server); err == nil {
		existing.SingboxConfig = updatedSB
	}

	updated, err := h.repo.UpdateNode(r.Context(), existing)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, storage.ErrNodeNotFound) {
			status = http.StatusNotFound
		}
		writeError(w, status, err)
		return
	}

	respondJSON(w, http.StatusOK, map[string]any{
		"node": convertNode(updated),
	})
}

func (h *nodesHandler) handleRestoreServer(w http.ResponseWriter, r *http.Request, idSegment string) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}

	id, err := strconv.ParseInt(idSegment, 10, 64)
	if err != nil || id <= 0 {
		writeBadRequest(w, "无效的节点标识")
		return
	}

	existing, err := h.repo.GetNode(r.Context(), id, username)
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, storage.ErrNodeNotFound) {
			status = http.StatusNotFound
		}
		writeError(w, status, err)
		return
	}

	// Check if original server exists
	if existing.OriginalServer == "" {
		writeBadRequest(w, "节点没有保存原始域名")
		return
	}

	// Restore server address from original_server
	originalServer := existing.OriginalServer

	// 更新 ParsedConfig 和 SingboxConfig 中的 server 字段
	if updatedParsed, err := singbox.UpdateServer(existing.ParsedConfig, originalServer); err == nil {
		existing.ParsedConfig = updatedParsed
	}
	if updatedSB, err := singbox.UpdateServer(existing.SingboxConfig, originalServer); err == nil {
		existing.SingboxConfig = updatedSB
	}

	// Clear original_server after restoring
	existing.OriginalServer = ""

	updated, err := h.repo.UpdateNode(r.Context(), existing)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, storage.ErrNodeNotFound) {
			status = http.StatusNotFound
		}
		writeError(w, status, err)
		return
	}

	respondJSON(w, http.StatusOK, map[string]any{
		"node": convertNode(updated),
	})
}

func (h *nodesHandler) handleUpdateConfig(w http.ResponseWriter, r *http.Request, idSegment string) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}

	id, err := strconv.ParseInt(idSegment, 10, 64)
	if err != nil || id <= 0 {
		writeBadRequest(w, "无效的节点标识")
		return
	}

	var req struct {
		SingboxConfig string `json:"singbox_config"`
		ResourceKind  string `json:"resource_kind"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	// Validate JSON format and sing-box v1.14 schema (outbound or endpoint)
	var sbConfigMap map[string]any
	if err := json.Unmarshal([]byte(req.SingboxConfig), &sbConfigMap); err != nil {
		writeBadRequest(w, "sing-box 配置格式不正确: "+err.Error())
		return
	}

	validated, err := singbox.ValidateNodeJSON(req.SingboxConfig, req.ResourceKind)
	if err != nil {
		writeBadRequest(w, "sing-box 配置校验失败: "+err.Error())
		return
	}

	// Get existing node
	node, err := h.repo.GetNode(r.Context(), id, username)
	if err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, storage.ErrNodeNotFound) {
			status = http.StatusNotFound
		}
		writeError(w, status, err)
		return
	}

	req.SingboxConfig = normalizeNodeConfigJSON(req.SingboxConfig)

	// Update node's SingboxConfig, ResourceKind, Protocol and ParsedConfig
	node.SingboxConfig = req.SingboxConfig
	node.ParsedConfig = req.SingboxConfig
	node.ResourceKind = validated.ResourceKind
	if validated.Protocol != "" {
		node.Protocol = validated.Protocol
	}

	// Update node name from the config tag if changed
	if tagValue, ok := sbConfigMap["tag"].(string); ok && strings.TrimSpace(tagValue) != "" {
		node.NodeName = strings.TrimSpace(tagValue)
	}

	// Update node in database
	updated, err := h.repo.UpdateNode(r.Context(), node)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	respondJSON(w, http.StatusOK, map[string]any{
		"node": convertNode(updated),
	})
}

func (h *nodesHandler) handleDelete(w http.ResponseWriter, r *http.Request, idSegment string) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}

	id, err := strconv.ParseInt(idSegment, 10, 64)
	if err != nil || id <= 0 {
		writeBadRequest(w, "无效的节点标识")
		return
	}

	if err := h.repo.DeleteNode(r.Context(), id, username); err != nil {
		status := http.StatusInternalServerError
		if errors.Is(err, storage.ErrNodeNotFound) {
			status = http.StatusNotFound
		}
		writeError(w, status, err)
		return
	}

	respondJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

func (h *nodesHandler) handleClearAll(w http.ResponseWriter, r *http.Request) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}

	if err := h.repo.DeleteAllUserNodes(r.Context(), username); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	respondJSON(w, http.StatusOK, map[string]string{"status": "cleared"})
}

func (h *nodesHandler) handleBatchDelete(w http.ResponseWriter, r *http.Request) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}

	var req struct {
		NodeIDs []int64 `json:"node_ids"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	if len(req.NodeIDs) == 0 {
		writeBadRequest(w, "节点ID列表不能为空")
		return
	}

	// Delete nodes from database
	deletedCount := 0
	for _, id := range req.NodeIDs {
		if err := h.repo.DeleteNode(r.Context(), id, username); err != nil {
			// Continue with other deletions even if one fails
			continue
		}
		deletedCount++
	}

	respondJSON(w, http.StatusOK, map[string]any{
		"status":  "deleted",
		"deleted": deletedCount,
		"total":   len(req.NodeIDs),
	})
}

func (h *nodesHandler) handleBatchRename(w http.ResponseWriter, r *http.Request) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}

	var req struct {
		Updates []struct {
			NodeID  int64  `json:"node_id"`
			NewName string `json:"new_name"`
		} `json:"updates"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	if len(req.Updates) == 0 {
		writeBadRequest(w, "更新列表不能为空")
		return
	}

	successCount := 0
	failCount := 0
	var updatedNodes []nodeDTO

	for _, update := range req.Updates {
		if update.NewName == "" {
			failCount++
			continue
		}

		// Get existing node
		node, err := h.repo.GetNode(r.Context(), update.NodeID, username)
		if err != nil {
			failCount++
			continue
		}

		// Update node name and tag in SingboxConfig and ParsedConfig JSON
		node.NodeName = update.NewName
		node.SingboxConfig = singbox.RewriteTag(node.SingboxConfig, update.NewName)
		node.ParsedConfig = singbox.RewriteTag(node.ParsedConfig, update.NewName)

		// Save to database
		updated, err := h.repo.UpdateNode(r.Context(), node)
		if err != nil {
			failCount++
			continue
		}

		successCount++
		updatedNodes = append(updatedNodes, convertNode(updated))
	}

	respondJSON(w, http.StatusOK, map[string]any{
		"status":  "renamed",
		"success": successCount,
		"failed":  failCount,
		"total":   len(req.Updates),
		"nodes":   updatedNodes,
	})
}

func (h *nodesHandler) handleBatchDisableSkipCert(w http.ResponseWriter, r *http.Request) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}
	var req struct {
		NodeIDs []int64 `json:"node_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || len(req.NodeIDs) == 0 {
		writeBadRequest(w, "节点列表不能为空")
		return
	}
	var successCount, failCount, skippedCount int
	var updatedNodes []nodeDTO
	for _, nodeID := range req.NodeIDs {
		node, err := h.repo.GetNode(r.Context(), nodeID, username)
		if err != nil {
			failCount++
			continue
		}
		sbChanged := disableSkipCertVerifyInJSON(&node.SingboxConfig)
		parsedChanged := disableSkipCertVerifyInJSON(&node.ParsedConfig)
		if !sbChanged && !parsedChanged {
			skippedCount++
			continue
		}
		updated, err := h.repo.UpdateNode(r.Context(), node)
		if err != nil {
			failCount++
			continue
		}
		successCount++
		updatedNodes = append(updatedNodes, convertNode(updated))
	}
	respondJSON(w, http.StatusOK, map[string]any{
		"status": "disabled", "success": successCount, "failed": failCount,
		"skipped": skippedCount, "total": len(req.NodeIDs), "nodes": updatedNodes,
	})
}

// handleBatchRealityOptions 批量开关 VLESS REALITY 节点的 X25519MLKEM768 后量子密钥交换。
// 优先修改规范 sing-box 配置里的 tls.curve_preferences（追加/移除 X25519MLKEM768）；
// 兼容旧 Clash ParsedConfig 里的 reality-opts.support-x25519mlkem768。
func (h *nodesHandler) handleBatchRealityOptions(w http.ResponseWriter, r *http.Request) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}
	var req struct {
		NodeIDs               []int64 `json:"node_ids"`
		SupportX25519MLKEM768 *bool   `json:"support_x25519mlkem768"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}
	if len(req.NodeIDs) == 0 {
		writeBadRequest(w, "节点列表不能为空")
		return
	}
	if req.SupportX25519MLKEM768 == nil {
		writeBadRequest(w, "至少选择一个需要修改的参数")
		return
	}
	var successCount, failCount, skippedCount int
	var updatedNodes []nodeDTO
	for _, nodeID := range req.NodeIDs {
		node, err := h.repo.GetNode(r.Context(), nodeID, username)
		if err != nil {
			failCount++
			continue
		}
		changed := updateRealityMLKEMInJSON(&node.SingboxConfig, *req.SupportX25519MLKEM768)
		changed = updateRealityMLKEMInJSON(&node.ParsedConfig, *req.SupportX25519MLKEM768) || changed
		if !changed {
			// 非 VLESS REALITY 节点,或已经是目标值
			skippedCount++
			continue
		}
		updated, err := h.repo.UpdateNode(r.Context(), node)
		if err != nil {
			failCount++
			continue
		}
		successCount++
		updatedNodes = append(updatedNodes, convertNode(updated))
	}
	respondJSON(w, http.StatusOK, map[string]any{
		"status": "updated", "success": successCount, "failed": failCount,
		"skipped": skippedCount, "total": len(req.NodeIDs), "nodes": updatedNodes,
	})
}

// updateRealityMLKEMInJSON 开关 VLESS REALITY 节点的 X25519MLKEM768：
//   - 规范 sing-box 配置（type=vless 且 tls.reality.enabled=true）：操作 tls.curve_preferences；
//   - 兼容旧 Clash 配置（type=vless 且带 reality-opts）：操作 reality-opts.support-x25519mlkem768。
func updateRealityMLKEMInJSON(raw *string, enable bool) bool {
	if raw == nil || strings.TrimSpace(*raw) == "" {
		return false
	}
	var m map[string]any
	if json.Unmarshal([]byte(*raw), &m) != nil || !strings.EqualFold(fmt.Sprint(m["type"]), "vless") {
		return false
	}

	const mlkemCurve = "X25519MLKEM768"

	// Canonical sing-box VLESS REALITY config: tls.reality.enabled == true
	if tlsMap, ok := m["tls"].(map[string]any); ok && tlsMap != nil {
		if reality, ok := tlsMap["reality"].(map[string]any); ok && reality != nil {
			if rEnabled, _ := reality["enabled"].(bool); rEnabled {
				curves := extractCurvePreferences(tlsMap["curve_preferences"])
				hasMLKEM := false
				for _, c := range curves {
					if strings.EqualFold(c, mlkemCurve) {
						hasMLKEM = true
						break
					}
				}
				if enable {
					if hasMLKEM {
						return false
					}
					curves = append(curves, mlkemCurve)
					tlsMap["curve_preferences"] = curves
				} else {
					if !hasMLKEM {
						return false
					}
					remaining := make([]string, 0, len(curves))
					for _, c := range curves {
						if !strings.EqualFold(c, mlkemCurve) {
							remaining = append(remaining, c)
						}
					}
					if len(remaining) == 0 {
						delete(tlsMap, "curve_preferences")
					} else {
						tlsMap["curve_preferences"] = remaining
					}
				}
				b, err := json.Marshal(m)
				if err != nil {
					return false
				}
				*raw = string(b)
				return true
			}
		}
	}

	// Legacy Clash ParsedConfig fallback: reality-opts.support-x25519mlkem768
	opts, ok := m["reality-opts"].(map[string]any)
	if !ok || opts == nil {
		return false
	}
	const key = "support-x25519mlkem768"
	old, has := opts[key]
	if enable {
		if v, ok := old.(bool); ok && v {
			return false
		}
		opts[key] = true
	} else {
		if !has {
			return false
		}
		delete(opts, key)
	}
	b, err := json.Marshal(m)
	if err != nil {
		return false
	}
	*raw = string(b)
	return true
}

func extractCurvePreferences(raw any) []string {
	switch v := raw.(type) {
	case string:
		if s := strings.TrimSpace(v); s != "" {
			return []string{s}
		}
	case []string:
		out := make([]string, 0, len(v))
		for _, item := range v {
			if s := strings.TrimSpace(item); s != "" {
				out = append(out, s)
			}
		}
		return out
	case []any:
		out := make([]string, 0, len(v))
		for _, item := range v {
			if s, ok := item.(string); ok {
				if s = strings.TrimSpace(s); s != "" {
					out = append(out, s)
				}
			}
		}
		return out
	}
	return nil
}

func disableSkipCertVerifyInJSON(raw *string) bool {
	if raw == nil || strings.TrimSpace(*raw) == "" {
		return false
	}
	var config map[string]any
	if json.Unmarshal([]byte(*raw), &config) != nil {
		return false
	}
	changed := false
	if tlsMap, ok := config["tls"].(map[string]any); ok && isTruthySkipCert(tlsMap["insecure"]) {
		tlsMap["insecure"] = false
		changed = true
	}
	if isTruthySkipCert(config["skip-cert-verify"]) {
		config["skip-cert-verify"] = false
		changed = true
	}
	if !changed {
		return false
	}
	updated, err := json.Marshal(config)
	if err != nil {
		return false
	}
	*raw = string(updated)
	return true
}

func isTruthySkipCert(value any) bool {
	switch value := value.(type) {
	case bool:
		return value
	case string:
		return strings.EqualFold(strings.TrimSpace(value), "true")
	default:
		return false
	}
}

type nodeRequest struct {
	RawURL               string          `json:"raw_url"`
	NodeName             string          `json:"node_name"`
	Protocol             string          `json:"protocol"`
	ParsedConfig         string          `json:"parsed_config"`
	SingboxConfig        string          `json:"singbox_config"`
	ResourceKind         string          `json:"resource_kind"`
	Enabled              bool            `json:"-"`
	RawEnabled           json.RawMessage `json:"enabled"`
	Tag                  string          `json:"tag"`
	Tags                 []string        `json:"tags"`
	ChainProxyNodeID     *int64          `json:"-"`
	RawChainProxyNodeID  json.RawMessage `json:"chain_proxy_node_id"`
	RelayGroupName       string          `json:"relay_group_name"`
	RawRelayGroupNodeIDs json.RawMessage `json:"relay_group_node_ids"`
}

// hasEnabled 报告请求里是否显式带了 enabled 字段(用于区分"未提供"与"false",
// 避免局部更新如解除/创建中转组时把 enabled 误重置)。
func (r *nodeRequest) hasEnabled() bool {
	return r.RawEnabled != nil && string(r.RawEnabled) != "null"
}

// parseEnabled 把 RawEnabled 解析到 Enabled(未提供则保持零值 false)。
func (r *nodeRequest) parseEnabled() {
	if r.hasEnabled() {
		_ = json.Unmarshal(r.RawEnabled, &r.Enabled)
	}
}

// resolvedEnabled 解析 enabled:显式提供则用该值,未提供则用 def。
// 创建/导入应传 def=true(节点默认启用;"禁用"功能已弃用),避免缺省被误建成禁用。
func (r *nodeRequest) resolvedEnabled(def bool) bool {
	if !r.hasEnabled() {
		return def
	}
	var v bool
	if err := json.Unmarshal(r.RawEnabled, &v); err != nil {
		return def
	}
	return v
}

func (r *nodeRequest) hasChainProxyNodeID() bool {
	return r.RawChainProxyNodeID != nil
}

func (r *nodeRequest) parseChainProxyNodeID() {
	if r.RawChainProxyNodeID == nil || string(r.RawChainProxyNodeID) == "null" {
		r.ChainProxyNodeID = nil
		return
	}
	var id int64
	if json.Unmarshal(r.RawChainProxyNodeID, &id) == nil {
		r.ChainProxyNodeID = &id
	}
}

type nodeDTO struct {
	ID            int64  `json:"id"`
	RawURL        string `json:"raw_url"`
	NodeName      string `json:"node_name"`
	Protocol      string `json:"protocol"`
	ParsedConfig  string `json:"parsed_config"`
	SingboxConfig string `json:"singbox_config"`
	ResourceKind  string `json:"resource_kind"`
	Enabled       bool   `json:"enabled"`
	// ProbeEnabled 节点连通性探测开关。列表页据此渲染勾选状态。
	ProbeEnabled      bool      `json:"probe_enabled"`
	Tag               string    `json:"tag"`
	Tags              []string  `json:"tags"`
	OriginalServer    string    `json:"original_server"`
	ChainProxyNodeID  *int64    `json:"chain_proxy_node_id"`
	RelayGroupName    string    `json:"relay_group_name"`
	RelayGroupNodeIDs []int64   `json:"relay_group_node_ids"`
	CreatedAt         time.Time `json:"created_at"`
	UpdatedAt         time.Time `json:"updated_at"`
}

func convertNode(node storage.Node) nodeDTO {
	tags := node.Tags
	if tags == nil {
		tags = []string{}
	}
	relayGroupNodeIDs := node.RelayGroupNodeIDs
	if relayGroupNodeIDs == nil {
		relayGroupNodeIDs = []int64{}
	}
	return nodeDTO{
		ID:                node.ID,
		RawURL:            node.RawURL,
		NodeName:          node.NodeName,
		Protocol:          node.Protocol,
		ParsedConfig:      node.ParsedConfig,
		SingboxConfig:     node.SingboxConfig,
		ResourceKind:      singbox.NormalizeResourceKind(node.ResourceKind, node.Protocol),
		Enabled:           node.Enabled,
		ProbeEnabled:      node.ProbeEnabled,
		Tag:               node.Tag,
		Tags:              tags,
		OriginalServer:    node.OriginalServer,
		ChainProxyNodeID:  node.ChainProxyNodeID,
		RelayGroupName:    node.RelayGroupName,
		RelayGroupNodeIDs: relayGroupNodeIDs,
		CreatedAt:         node.CreatedAt,
		UpdatedAt:         node.UpdatedAt,
	}
}

func convertNodes(nodes []storage.Node) []nodeDTO {
	result := make([]nodeDTO, 0, len(nodes))
	for _, node := range nodes {
		result = append(result, convertNode(node))
	}
	return result
}

func (h *nodesHandler) handleFetchSubscription(w http.ResponseWriter, r *http.Request) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}

	var req struct {
		URL                 string `json:"url"`
		UserAgent           string `json:"user_agent"`
		FetchSkipCertVerify bool   `json:"fetch_skip_cert_verify"` // 仅控制拉取订阅时跳过 HTTPS 证书校验
		ForceNodeSkipCert   bool   `json:"force_node_skip_cert"`   // 是否给每个导入节点强制写 skip-cert-verify
		SkipCertVerify      bool   `json:"skip_cert_verify"`       // 兼容旧前端：等价 fetch_skip_cert_verify
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	if req.URL == "" {
		writeBadRequest(w, "订阅URL是必填项")
		return
	}

	// 拉取订阅是否跳过证书校验（兼容旧字段 skip_cert_verify）。
	// 注意：这与"是否给节点强制写 skip-cert-verify"(ForceNodeSkipCert) 是两个独立语义。
	fetchSkip := req.FetchSkipCertVerify || req.SkipCertVerify

	// 如果没有提供 User-Agent，使用默认值
	userAgent := req.UserAgent
	if userAgent == "" {
		userAgent = defaultSingboxFetchUserAgent
	}

	nodeNameFilter := defaultNodeNameFilterPattern
	userSettings, settingsErr := h.repo.GetUserSettings(r.Context(), username)
	if settingsErr != nil {
		logger.Info("[订阅获取] 获取用户设置失败，使用默认节点名称过滤规则", "user", username, "error", settingsErr)
	} else if strings.TrimSpace(userSettings.NodeNameFilter) != "" {
		nodeNameFilter = strings.TrimSpace(userSettings.NodeNameFilter)
	}

	var filterRegex *regexp.Regexp
	if nodeNameFilter != "" {
		compiled, compileErr := regexp.Compile(nodeNameFilter)
		if compileErr != nil {
			logger.Info("[订阅获取] 节点名称过滤正则表达式无效，跳过过滤", "pattern", nodeNameFilter, "error", compileErr)
		} else {
			filterRegex = compiled
		}
	}

	// 创建HTTP客户端并获取订阅内容。
	// 注:此处为管理员专用(RequireAdmin)的订阅导入,允许指向 LAN/自建订阅源,故不套 SSRF 客户端。
	client := &http.Client{
		Timeout: 30 * time.Second,
	}

	// 如果需要跳过证书验证（仅影响拉取订阅的 HTTP client，不影响节点配置）
	if fetchSkip {
		client.Transport = &http.Transport{
			TLSClientConfig: &tls.Config{InsecureSkipVerify: true},
		}
	}

	httpReq, err := http.NewRequest("GET", req.URL, nil)
	if err != nil {
		writeError(w, http.StatusBadRequest, errors.New("无效的订阅URL"))
		return
	}

	// 添加User-Agent头
	httpReq.Header.Set("User-Agent", userAgent)

	logger.Info("[订阅获取] 开始请求外部订阅", "url", req.URL, "user_agent", userAgent, "fetch_skip_cert_verify", fetchSkip)

	resp, err := client.Do(httpReq)
	if err != nil {
		logger.Info("[订阅获取] 请求失败", "url", req.URL, "error", err)
		writeError(w, http.StatusBadRequest, errors.New("无法获取订阅内容: "+err.Error()))
		return
	}
	defer resp.Body.Close()

	logger.Info("[订阅获取] 收到响应",
		"url", req.URL,
		"status_code", resp.StatusCode,
		"status", resp.Status,
		"content_type", resp.Header.Get("Content-Type"),
		"content_length", resp.ContentLength)

	// 读取响应内容（无论成功还是失败都需要读取以便记录日志）
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		logger.Info("[订阅获取] 读取响应体失败", "url", req.URL, "error", err)
		writeError(w, http.StatusInternalServerError, errors.New("读取订阅内容失败"))
		return
	}

	logger.Info("[订阅获取] 响应体大小", "url", req.URL, "size", len(body))

	if resp.StatusCode != http.StatusOK {
		// 记录详细的错误响应内容
		bodyPreview := string(body)
		if len(bodyPreview) > 500 {
			bodyPreview = bodyPreview[:500] + "...(截断)"
		}
		logger.Info("[订阅获取] 服务器返回错误状态",
			"url", req.URL,
			"status_code", resp.StatusCode,
			"status", resp.Status,
			"response_preview", bodyPreview)
		writeError(w, http.StatusBadRequest, fmt.Errorf("订阅服务器返回错误状态: %d %s", resp.StatusCode, resp.Status))
		return
	}

	// 从 Content-Disposition 头中提取订阅名称作为建议的标签
	suggestedTag := ""
	contentDisposition := resp.Header.Get("Content-Disposition")
	if contentDisposition != "" {
		suggestedTag = parseFilenameFromContentDisposition(contentDisposition)
		// 移除文件扩展名
		if suggestedTag != "" {
			ext := strings.ToLower(filepath.Ext(suggestedTag))
			if ext == ".yaml" || ext == ".yml" || ext == ".json" || ext == ".txt" {
				suggestedTag = suggestedTag[:len(suggestedTag)-len(ext)]
			}
		}
	}

	// 解析流量信息
	var trafficUpload, trafficDownload, trafficTotal int64
	var trafficExpire *time.Time
	userInfo := resp.Header.Get("subscription-userinfo")
	if userInfo != "" {
		trafficUpload, trafficDownload, trafficTotal, trafficExpire = ParseTrafficInfoHeader(userInfo)
		logger.Info("[订阅获取] 解析流量信息", "upload", trafficUpload, "download", trafficDownload, "total", trafficTotal)
	}

	// 部分订阅服务会根据 User-Agent 返回不同格式；这里仅保留补取流量信息的行为，
	// 节点格式始终根据响应内容自动识别。
	if strings.Contains(strings.ToLower(userAgent), "v2ray") {
		// 如果没有获取到流量信息，尝试用 clash-meta UA 再请求一次获取流量信息
		if trafficTotal == 0 {
			logger.Info("[订阅获取] v2ray格式未获取到流量信息，尝试使用 clash-meta UA 获取")
			clashMetaUA := "clash-meta/2.4.0"
			trafficReq, err := http.NewRequest("GET", req.URL, nil)
			if err == nil {
				trafficReq.Header.Set("User-Agent", clashMetaUA)
				trafficResp, err := client.Do(trafficReq)
				if err == nil {
					defer trafficResp.Body.Close()
					if trafficResp.StatusCode == http.StatusOK {
						trafficUserInfo := trafficResp.Header.Get("subscription-userinfo")
						if trafficUserInfo != "" {
							trafficUpload, trafficDownload, trafficTotal, trafficExpire = ParseTrafficInfoHeader(trafficUserInfo)
							logger.Info("[订阅获取] clash-meta UA 获取流量信息成功", "upload", trafficUpload, "download", trafficDownload, "total", trafficTotal)
						}
					}
				} else {
					logger.Info("[订阅获取] clash-meta UA 请求失败", "error", err)
				}
			}
		}
	}

	proxies, contentFormat, err := parseFetchedSubscriptionContent(body)
	if err != nil {
		bodyPreview := string(body)
		if len(bodyPreview) > 500 {
			bodyPreview = bodyPreview[:500] + "...(截断)"
		}
		logger.Info("[订阅获取] 订阅内容解析失败", "url", req.URL, "error", err, "content_preview", bodyPreview)
		writeError(w, http.StatusBadRequest, err)
		return
	}

	logger.Info("[订阅获取] 成功解析订阅", "url", req.URL, "format", contentFormat, "node_count", len(proxies))

	// Convert nil values to empty strings and decode URL-encoded fields in legacy Clash proxies
	for _, proxy := range proxies {
		if singbox.LooksLikeSingboxConfig(proxy) {
			continue
		}
		normalizeProxyFields(proxy)
		decodeProxyURLFields(proxy)
		if req.ForceNodeSkipCert {
			proxy["skip-cert-verify"] = true
		}
	}

	filteredProxies, filteredCount := applyNodeNameFilterToClashProxies(proxies, filterRegex, nodeNameFilter)
	if filteredCount > 0 {
		logger.Info("[订阅获取] 节点过滤完成", "format", contentFormat, "filtered_count", filteredCount, "remaining_count", len(filteredProxies))
	}

	// Convert fetched proxies to canonical sing-box JSON objects
	sbProxies := make([]map[string]any, 0, len(filteredProxies))
	for _, proxy := range filteredProxies {
		if singbox.LooksLikeSingboxConfig(proxy) {
			if req.ForceNodeSkipCert {
				if tlsMap, ok := proxy["tls"].(map[string]any); ok {
					tlsMap["insecure"] = true
				}
			}
			sbProxies = append(sbProxies, proxy)
			continue
		}
		sbMap, kind, convErr := singbox.ConvertClashProxyToSingbox(proxy)
		if convErr != nil {
			continue
		}
		sbMap["resource_kind"] = kind
		if req.ForceNodeSkipCert {
			if tlsMap, ok := sbMap["tls"].(map[string]any); ok {
				tlsMap["insecure"] = true
			}
		}
		sbProxies = append(sbProxies, sbMap)
	}

	response := map[string]any{
		"proxies":        sbProxies,
		"count":          len(sbProxies),
		"filtered_count": filteredCount,
		"suggested_tag":  suggestedTag,
	}
	// 添加流量信息（如果有）
	if trafficTotal > 0 {
		response["traffic"] = map[string]any{
			"upload":   trafficUpload,
			"download": trafficDownload,
			"total":    trafficTotal,
		}
		if trafficExpire != nil {
			response["traffic"].(map[string]any)["expire"] = trafficExpire.Unix()
		}
	}
	respondJSON(w, http.StatusOK, response)
}

// handleParseURIs 解析前端粘贴的多行 URI / base64 订阅文本，返回 clash 节点。
// 前端把含 :// 的行发到这里（Surge INI 行仍由前端本地 parseSurgeLine 兜底）。
// POST /api/admin/nodes/parse-uris  body: {content, force_node_skip_cert}
func (h *nodesHandler) handleParseURIs(w http.ResponseWriter, r *http.Request) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}
	var req struct {
		Content           string `json:"content"`
		ForceNodeSkipCert bool   `json:"force_node_skip_cert"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}
	if strings.TrimSpace(req.Content) == "" {
		writeBadRequest(w, "内容不能为空")
		return
	}

	proxies, err := ParseV2raySubscription(req.Content)
	if err != nil {
		writeError(w, http.StatusBadRequest, errors.New("解析失败: "+err.Error()))
		return
	}
	for _, proxy := range proxies {
		normalizeProxyFields(proxy)
		decodeProxyURLFields(proxy)
		if req.ForceNodeSkipCert {
			if tlsMap, ok := proxy["tls"].(map[string]any); ok {
				tlsMap["insecure"] = true
			}
		}
	}

	respondJSON(w, http.StatusOK, map[string]any{
		"proxies": proxies,
		"count":   len(proxies),
	})
}

// decodeRawSingboxJSON extracts a raw JSON object string from a json.RawMessage
// that may be either a JSON object ({...}) or a JSON-encoded string ("{...}").
func decodeRawSingboxJSON(raw json.RawMessage) (string, error) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return "", errors.New("sing-box 配置不能为空")
	}
	if strings.HasPrefix(trimmed, "\"") {
		var str string
		if err := json.Unmarshal(raw, &str); err != nil {
			return "", fmt.Errorf("sing-box 配置字符串格式错误: %w", err)
		}
		str = strings.TrimSpace(str)
		if str == "" {
			return "", errors.New("sing-box 配置不能为空")
		}
		return str, nil
	}
	return trimmed, nil
}

// handleExportURI converts canonical sing-box 1.14 JSON into a standard share URI
// using singbox.ConvertSingboxToClashProxy and substore.NewURIProducer().ProduceOne.
// POST /api/admin/nodes/export-uri  body: {singbox_config, node_name?}
func (h *nodesHandler) handleExportURI(w http.ResponseWriter, r *http.Request) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}

	var req struct {
		SingboxConfig json.RawMessage `json:"singbox_config"`
		NodeName      string          `json:"node_name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	rawJSON, err := decodeRawSingboxJSON(req.SingboxConfig)
	if err != nil {
		writeBadRequest(w, err.Error())
		return
	}

	var sbConfig map[string]any
	if err := json.Unmarshal([]byte(rawJSON), &sbConfig); err != nil || len(sbConfig) == 0 {
		writeBadRequest(w, "sing-box 配置不是有效的 JSON 对象")
		return
	}

	if tag, _ := sbConfig["tag"].(string); strings.TrimSpace(tag) == "" {
		if fallback := strings.TrimSpace(req.NodeName); fallback != "" {
			sbConfig["tag"] = fallback
		}
	}

	protoType := strings.ToLower(strings.TrimSpace(fmt.Sprint(sbConfig["type"])))
	if protoType == "" || protoType == "<nil>" {
		writeBadRequest(w, "sing-box 配置缺少必需字段: type")
		return
	}

	switch protoType {
	case "tailscale", "snell":
		writeBadRequest(w, fmt.Sprintf("协议 %s 没有标准分享 URI 格式，不支持导出 URI", protoType))
		return
	}

	clashProxy, err := singbox.ConvertSingboxToClashProxy(sbConfig)
	if err != nil {
		writeBadRequest(w, fmt.Sprintf("转换节点配置失败: %s", err.Error()))
		return
	}

	uri, err := substore.NewURIProducer().ProduceOne(substore.Proxy(clashProxy))
	if err != nil || strings.TrimSpace(uri) == "" {
		if err != nil {
			writeBadRequest(w, fmt.Sprintf("协议 %s 不支持导出标准分享 URI: %s", protoType, err.Error()))
		} else {
			writeBadRequest(w, fmt.Sprintf("协议 %s 没有标准分享 URI 格式，不支持导出 URI", protoType))
		}
		return
	}

	respondJSON(w, http.StatusOK, map[string]any{
		"uri": strings.TrimSpace(uri),
	})
}

// handleValidateNode performs stateless sing-box 1.14 schema validation via singbox.ValidateNodeJSON.
// POST /api/admin/nodes/validate  body: {singbox_config, resource_kind?}
func (h *nodesHandler) handleValidateNode(w http.ResponseWriter, r *http.Request) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("用户未认证"))
		return
	}

	var req struct {
		SingboxConfig json.RawMessage `json:"singbox_config"`
		ResourceKind  string          `json:"resource_kind"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	rawJSON, err := decodeRawSingboxJSON(req.SingboxConfig)
	if err != nil {
		respondJSON(w, http.StatusOK, map[string]any{
			"valid": false,
			"error": err.Error(),
		})
		return
	}

	validated, err := singbox.ValidateNodeJSON(rawJSON, req.ResourceKind)
	if err != nil {
		respondJSON(w, http.StatusOK, map[string]any{
			"valid": false,
			"error": err.Error(),
		})
		return
	}

	respondJSON(w, http.StatusOK, map[string]any{
		"valid":         true,
		"resource_kind": validated.ResourceKind,
		"protocol":      validated.Protocol,
		"tag":           validated.Tag,
		"server":        validated.Server,
		"server_port":   validated.ServerPort,
	})
}
