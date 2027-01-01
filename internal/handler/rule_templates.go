package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/storage"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	maxTemplatePreviewNodes = 100
	maxTemplatePreviewBytes = 2 << 20
)

type SingboxTemplateSummary struct {
	Name            string `json:"name"`
	OutboundCount   int    `json:"outbound_count"`
	EndpointCount   int    `json:"endpoint_count"`
	RuleCount       int    `json:"rule_count"`
	DnsServerCount  int    `json:"dns_server_count"`
	Valid           bool   `json:"valid"`
	ErrorCount      int    `json:"error_count"`
	DeprecatedCount int    `json:"deprecated_count"`
	SizeBytes       int64  `json:"size_bytes"`
	UpdatedAt       string `json:"updated_at,omitempty"`
}

func summarizeSingboxTemplate(name, content string, sizeBytes int64, modTime time.Time) SingboxTemplateSummary {
	summary := SingboxTemplateSummary{
		Name:      name,
		SizeBytes: sizeBytes,
	}
	if !modTime.IsZero() {
		summary.UpdatedAt = modTime.UTC().Format(time.RFC3339)
	}

	validation := validateSingboxTemplateDetailed(content)
	summary.Valid = validation.Valid
	summary.ErrorCount = validation.ErrorCount
	summary.DeprecatedCount = validation.DeprecatedCount

	if root, err := parseSingboxTemplate(content); err == nil {
		if obs, err := root.objectList("outbounds"); err == nil {
			summary.OutboundCount = len(obs)
		}
		if eps, err := root.objectList("endpoints"); err == nil {
			summary.EndpointCount = len(eps)
		}
		if rawRoute, ok := root.vals["route"]; ok {
			if routeObj, err := parseSBObject(rawRoute); err == nil {
				if rules, err := routeObj.objectList("rules"); err == nil {
					summary.RuleCount = len(rules)
				}
			}
		}
		if rawDNS, ok := root.vals["dns"]; ok {
			if dnsObj, err := parseSBObject(rawDNS); err == nil {
				if servers, err := dnsObj.objectList("servers"); err == nil {
					summary.DnsServerCount = len(servers)
				}
			}
		}
	}

	return summary
}

type SingboxTemplatePreviewResponse struct {
	Valid          bool                             `json:"valid"`
	Rendered       string                           `json:"rendered,omitempty"`
	Validation     *SingboxTemplateValidationResult `json:"validation"`
	NodeCount      int                              `json:"node_count"`
	TotalNodeCount int                              `json:"total_node_count"`
	Truncated      bool                             `json:"truncated,omitempty"`
	OutboundCount  int                              `json:"outbound_count"`
	EndpointCount  int                              `json:"endpoint_count"`
}

type RuleTemplatesHandler struct {
	repo *storage.TrafficRepository
}

func NewRuleTemplatesHandler(repo *storage.TrafficRepository) *RuleTemplatesHandler {
	return &RuleTemplatesHandler{repo: repo}
}

func (h *RuleTemplatesHandler) isAdmin(r *http.Request) bool {
	if h.repo == nil {
		return false
	}
	username := auth.UsernameFromContext(r.Context())
	user, err := h.repo.GetUser(r.Context(), username)
	return err == nil && user.Role == storage.RoleAdmin
}

func (h *RuleTemplatesHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/api/admin/rule-templates")

	switch path {
	case "", "/":
		if r.Method != http.MethodGet {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		h.handleListTemplates(w, r)
	case "/validate":
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		h.handleValidateTemplate(w, r)
	case "/preview":
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if !h.isAdmin(r) {
			http.Error(w, "仅管理员可预览模板", http.StatusForbidden)
			return
		}
		h.handlePreviewTemplate(w, r)
	case "/upload":
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if !h.isAdmin(r) {
			http.Error(w, "仅管理员可上传模板", http.StatusForbidden)
			return
		}
		h.handleUploadTemplate(w, r)
	case "/rename":
		if r.Method != http.MethodPost {
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
			return
		}
		if !h.isAdmin(r) {
			http.Error(w, "仅管理员可重命名模板", http.StatusForbidden)
			return
		}
		h.handleRenameTemplate(w, r)
	default:
		if strings.HasSuffix(path, "/references") {
			if r.Method != http.MethodGet {
				http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
				return
			}
			if !h.isAdmin(r) {
				http.Error(w, "仅管理员可查看模板引用", http.StatusForbidden)
				return
			}
			templateName := strings.TrimPrefix(strings.TrimSuffix(path, "/references"), "/")
			h.handleGetTemplateReferences(w, r, templateName)
			return
		}

		templateName := strings.TrimPrefix(path, "/")

		switch r.Method {
		case http.MethodGet:
			h.handleGetTemplate(w, r, templateName)
		case http.MethodPut:
			if !h.isAdmin(r) {
				http.Error(w, "无权修改该模板", http.StatusForbidden)
				return
			}
			h.handleUpdateTemplate(w, r, templateName)
		case http.MethodDelete:
			if !h.isAdmin(r) {
				http.Error(w, "无权删除该模板", http.StatusForbidden)
				return
			}
			h.handleDeleteTemplate(w, r, templateName)
		default:
			http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		}
	}
}

func (h *RuleTemplatesHandler) handleListTemplates(w http.ResponseWriter, r *http.Request) {
	templatesDir := storage.RuleTemplatesDir()
	if err := os.MkdirAll(templatesDir, 0o755); err != nil {
		http.Error(w, "Failed to prepare templates directory", http.StatusInternalServerError)
		return
	}

	entries, err := os.ReadDir(templatesDir)
	if err != nil {
		http.Error(w, "Failed to read templates directory", http.StatusInternalServerError)
		return
	}

	templates := make([]string, 0)
	summaries := make([]SingboxTemplateSummary, 0)
	for _, entry := range entries {
		if !entry.IsDir() && isSingboxTemplateFile(entry.Name()) {
			name := entry.Name()
			templates = append(templates, name)
			templatePath := filepath.Join(templatesDir, name)
			var sizeBytes int64
			var modTime time.Time
			if info, infoErr := entry.Info(); infoErr == nil {
				sizeBytes = info.Size()
				modTime = info.ModTime()
			}
			contentBytes, readErr := os.ReadFile(templatePath)
			if readErr != nil {
				summaries = append(summaries, SingboxTemplateSummary{
					Name:       name,
					Valid:      false,
					ErrorCount: 1,
					SizeBytes:  sizeBytes,
				})
				continue
			}
			summaries = append(summaries, summarizeSingboxTemplate(name, string(contentBytes), sizeBytes, modTime))
		}
	}

	resp := map[string]any{
		"templates": templates,
		"summaries": summaries,
	}
	if h.repo != nil && h.isAdmin(r) {
		if usage, err := h.repo.GetAllTemplateUsage(r.Context()); err == nil {
			resp["usage"] = usage
		}
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(resp)
}

func (h *RuleTemplatesHandler) handleGetTemplateReferences(w http.ResponseWriter, r *http.Request, templateName string) {
	if strings.Contains(templateName, "..") || strings.Contains(templateName, "/") || strings.Contains(templateName, "\\") || !isSingboxTemplateFile(templateName) {
		http.Error(w, "Invalid template name", http.StatusBadRequest)
		return
	}

	if h.repo == nil {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(storage.TemplateReferences{
			Subscriptions: make([]storage.TemplateSubscriptionRef, 0),
		})
		return
	}

	refs, err := h.repo.GetTemplateReferences(r.Context(), templateName)
	if err != nil {
		http.Error(w, "Failed to query template references", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(refs)
}

func (h *RuleTemplatesHandler) handleGetTemplate(w http.ResponseWriter, r *http.Request, templateName string) {
	if strings.Contains(templateName, "..") || strings.Contains(templateName, "/") || strings.Contains(templateName, "\\") || !isSingboxTemplateFile(templateName) {
		http.Error(w, "Invalid template name", http.StatusBadRequest)
		return
	}

	templatePath := filepath.Join(storage.RuleTemplatesDir(), templateName)
	if _, err := os.Stat(templatePath); errors.Is(err, os.ErrNotExist) {
		http.Error(w, "Template not found", http.StatusNotFound)
		return
	}

	content, err := os.ReadFile(templatePath)
	if err != nil {
		http.Error(w, "Failed to read template", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"content": string(content),
	})
}

func (h *RuleTemplatesHandler) handleUpdateTemplate(w http.ResponseWriter, r *http.Request, templateName string) {
	if strings.Contains(templateName, "..") || strings.Contains(templateName, "/") || strings.Contains(templateName, "\\") || !isSingboxTemplateFile(templateName) {
		http.Error(w, "Invalid template name", http.StatusBadRequest)
		return
	}

	templatesDir := storage.RuleTemplatesDir()
	if err := os.MkdirAll(templatesDir, 0o755); err != nil {
		http.Error(w, "Failed to prepare templates directory", http.StatusInternalServerError)
		return
	}
	templatePath := filepath.Join(templatesDir, templateName)

	var payload struct {
		Content string `json:"content"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	validation := validateSingboxTemplateDetailed(payload.Content)
	if !validation.Valid {
		errMsg := "sing-box 模板校验失败"
		for _, d := range validation.Diagnostics {
			if d.Level == "error" {
				errMsg = d.Message
				break
			}
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error":      "sing-box 模板无效: " + errMsg,
			"validation": validation,
		})
		return
	}

	if err := os.WriteFile(templatePath, []byte(payload.Content), 0o644); err != nil {
		http.Error(w, "Failed to save template", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"message": "模板保存成功",
	})
}

func (h *RuleTemplatesHandler) handleDeleteTemplate(w http.ResponseWriter, r *http.Request, templateName string) {
	if strings.Contains(templateName, "..") || strings.Contains(templateName, "/") || strings.Contains(templateName, "\\") || !isSingboxTemplateFile(templateName) {
		http.Error(w, "Invalid template name", http.StatusBadRequest)
		return
	}

	templatePath := filepath.Join(storage.RuleTemplatesDir(), templateName)
	if _, err := os.Stat(templatePath); errors.Is(err, os.ErrNotExist) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusNotFound)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error": "模板文件不存在",
		})
		return
	}

	clearBindingsParam := strings.TrimSpace(r.URL.Query().Get("clear_bindings"))
	clearBindings := strings.EqualFold(clearBindingsParam, "true") || clearBindingsParam == "1"

	var subsCleared, usersCleared int64
	if clearBindings && h.repo != nil {
		var err error
		subsCleared, usersCleared, err = h.repo.ClearTemplateReferences(r.Context(), templateName)
		if err != nil {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusInternalServerError)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"error": "清除模板绑定失败，未删除模板文件",
			})
			return
		}
	}

	if err := os.Remove(templatePath); err != nil {
		http.Error(w, "Failed to delete template", http.StatusInternalServerError)
		return
	}

	resp := map[string]any{
		"message": "模板删除成功",
	}
	if clearBindings {
		resp["cleared_subscriptions"] = subsCleared
		resp["cleared_user_defaults"] = usersCleared
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(resp)
}

func (h *RuleTemplatesHandler) handleRenameTemplate(w http.ResponseWriter, r *http.Request) {
	var payload struct {
		OldName string `json:"old_name"`
		NewName string `json:"new_name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	oldName := strings.TrimSpace(payload.OldName)
	newName := strings.TrimSpace(payload.NewName)
	if oldName == "" || newName == "" {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error": "文件名不能为空",
		})
		return
	}

	if strings.Contains(oldName, "..") || strings.Contains(oldName, "/") || strings.Contains(oldName, "\\") ||
		strings.Contains(newName, "..") || strings.Contains(newName, "/") || strings.Contains(newName, "\\") {
		http.Error(w, "Invalid filename", http.StatusBadRequest)
		return
	}

	if !isSingboxTemplateFile(newName) {
		newName += ".json"
	}

	templatesDir := storage.RuleTemplatesDir()
	oldPath := filepath.Join(templatesDir, oldName)
	newPath := filepath.Join(templatesDir, newName)

	if _, err := os.Stat(oldPath); errors.Is(err, os.ErrNotExist) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusNotFound)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error": "原文件不存在",
		})
		return
	}

	if _, err := os.Stat(newPath); err == nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusConflict)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error": "目标文件名已存在",
		})
		return
	}

	if err := os.Rename(oldPath, newPath); err != nil {
		http.Error(w, "Failed to rename template", http.StatusInternalServerError)
		return
	}

	var subsUpdated, usersUpdated int64
	if h.repo != nil {
		var err error
		subsUpdated, usersUpdated, err = h.repo.RenameTemplateReferences(r.Context(), oldName, newName)
		if err != nil {
			_ = os.Rename(newPath, oldPath)
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusInternalServerError)
			_ = json.NewEncoder(w).Encode(map[string]any{
				"error": "更新模板引用失败，已回滚重命名操作",
			})
			return
		}
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"message":               "模板重命名成功",
		"filename":              newName,
		"updated_subscriptions": subsUpdated,
		"updated_user_defaults": usersUpdated,
	})
}

func (h *RuleTemplatesHandler) handleUploadTemplate(w http.ResponseWriter, r *http.Request) {
	if err := r.ParseMultipartForm(10 << 20); err != nil {
		http.Error(w, "Failed to parse form data", http.StatusBadRequest)
		return
	}

	file, header, err := r.FormFile("template")
	if err != nil {
		http.Error(w, "Failed to get file from request", http.StatusBadRequest)
		return
	}
	defer file.Close()

	filename := filepath.Base(header.Filename)
	if !isSingboxTemplateFile(filename) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error": "只支持 sing-box .json 模板文件",
		})
		return
	}

	if strings.Contains(filename, "..") {
		http.Error(w, "Invalid filename", http.StatusBadRequest)
		return
	}

	templatesDir := storage.RuleTemplatesDir()
	if err := os.MkdirAll(templatesDir, 0o755); err != nil {
		http.Error(w, "Failed to create templates directory", http.StatusInternalServerError)
		return
	}

	templatePath := filepath.Join(templatesDir, filename)
	if _, err := os.Stat(templatePath); err == nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error": fmt.Sprintf("模板文件 %s 已存在", filename),
		})
		return
	}

	dst, err := os.Create(templatePath)
	if err != nil {
		http.Error(w, "Failed to create template file", http.StatusInternalServerError)
		return
	}
	defer dst.Close()

	if _, err := io.Copy(dst, file); err != nil {
		os.Remove(templatePath)
		http.Error(w, "Failed to save template file", http.StatusInternalServerError)
		return
	}

	uploaded, rerr := os.ReadFile(templatePath)
	if rerr != nil {
		os.Remove(templatePath)
		http.Error(w, "Failed to read uploaded template", http.StatusInternalServerError)
		return
	}
	validation := validateSingboxTemplateDetailed(string(uploaded))
	if !validation.Valid {
		os.Remove(templatePath)
		errMsg := "sing-box 模板校验失败"
		for _, d := range validation.Diagnostics {
			if d.Level == "error" {
				errMsg = d.Message
				break
			}
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error":      "sing-box 模板无效: " + errMsg,
			"validation": validation,
		})
		return
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"filename": filename,
		"message":  "模板上传成功",
	})
}

func (h *RuleTemplatesHandler) handleValidateTemplate(w http.ResponseWriter, r *http.Request) {
	var payload struct {
		Content string `json:"content"`
	}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	result := validateSingboxTemplateDetailed(payload.Content)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(result)
}

func (h *RuleTemplatesHandler) handlePreviewTemplate(w http.ResponseWriter, r *http.Request) {
	var payload struct {
		Content string `json:"content"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, maxTemplatePreviewBytes)).Decode(&payload); err != nil {
		http.Error(w, "Invalid request body", http.StatusBadRequest)
		return
	}

	validation := validateSingboxTemplateDetailed(payload.Content)
	if !validation.Valid {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(SingboxTemplatePreviewResponse{
			Valid:      false,
			Validation: validation,
		})
		return
	}

	username := auth.UsernameFromContext(r.Context())
	nodes, relayGroups, totalNodes, truncated, err := h.collectWorkspacePreviewNodes(r.Context(), username)
	if err != nil {
		validation.add(SingboxTemplateDiagnostic{
			Level:   "error",
			Section: "root",
			Message: fmt.Sprintf("读取工作区节点失败: %v", err),
		})
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(SingboxTemplatePreviewResponse{
			Valid:      false,
			Validation: validation,
		})
		return
	}

	rendered, err := injectSingboxNodesIntoTemplate(payload.Content, nodes, relayGroups)
	if err != nil {
		validation.add(SingboxTemplateDiagnostic{
			Level:   "error",
			Section: inferSingboxSectionFromMessage(err.Error()),
			Message: err.Error(),
		})
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(SingboxTemplatePreviewResponse{
			Valid:          false,
			Validation:     validation,
			NodeCount:      len(nodes),
			TotalNodeCount: totalNodes,
			Truncated:      truncated,
		})
		return
	}

	var parsed struct {
		Outbounds []json.RawMessage `json:"outbounds"`
		Endpoints []json.RawMessage `json:"endpoints"`
	}
	_ = json.Unmarshal([]byte(rendered), &parsed)

	if len(rendered) > maxTemplatePreviewBytes {
		rendered = rendered[:maxTemplatePreviewBytes]
		truncated = true
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(SingboxTemplatePreviewResponse{
		Valid:          true,
		Rendered:       rendered,
		Validation:     validation,
		NodeCount:      len(nodes),
		TotalNodeCount: totalNodes,
		Truncated:      truncated,
		OutboundCount:  len(parsed.Outbounds),
		EndpointCount:  len(parsed.Endpoints),
	})
}

func (h *RuleTemplatesHandler) collectWorkspacePreviewNodes(ctx context.Context, username string) ([]singboxNodeInput, []map[string]any, int, bool, error) {
	if h.repo == nil {
		return nil, nil, 0, false, nil
	}
	rawNodes, err := h.repo.ListNodes(ctx, username)
	if err != nil {
		return nil, nil, 0, false, err
	}
	rawNodes = filterProbeRemovedNodes(rawNodes)
	if settings, err := h.repo.GetUserSettings(ctx, username); err == nil && len(settings.NodeOrder) > 0 {
		sortNodesByNodeOrder(rawNodes, settings.NodeOrder)
	}

	nodeIDToName := make(map[int64]string, len(rawNodes))
	nodeByID := make(map[int64]storage.Node, len(rawNodes))
	for _, node := range rawNodes {
		nodeIDToName[node.ID] = node.NodeName
		nodeByID[node.ID] = node
	}

	var validNodes []singboxNodeInput
	var keptStorageNodes []storage.Node
	seenTags := make(map[string]bool)
	for _, node := range rawNodes {
		if !node.Enabled || seenTags[node.NodeName] {
			continue
		}
		item, ok := buildSingboxNodeInput(node, nodeIDToName, singboxNodeBuildOptions{
			selectable: true,
		})
		if !ok {
			continue
		}
		seenTags[node.NodeName] = true
		validNodes = append(validNodes, item)
		keptStorageNodes = append(keptStorageNodes, node)
	}

	totalNodes := len(validNodes)
	truncated := false
	if len(validNodes) > maxTemplatePreviewNodes {
		validNodes = validNodes[:maxTemplatePreviewNodes]
		keptStorageNodes = keptStorageNodes[:maxTemplatePreviewNodes]
		truncated = true
	}

	relayGroups := collectSingboxRelayGroups(keptStorageNodes, nodeByID, collectSingboxRelayGroupsOptions{})

	return validNodes, relayGroups, totalNodes, truncated, nil
}
