package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/logger"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"miaomiaowu/internal/singbox"
	"miaomiaowu/internal/storage"
	"miaomiaowu/internal/validator"

	"gopkg.in/yaml.v3"
)

type subscribeFilesHandler struct {
	repo *storage.TrafficRepository
}

const (
	subscribeDeliveryModeRaw     = "raw"
	subscribeDeliveryModeDynamic = "dynamic"
	subscribeDeliveryModeStatic  = "static"
)

func classifySubscribeDeliveryMode(file storage.SubscribeFile) string {
	if file.RawOutput {
		return subscribeDeliveryModeRaw
	}
	if file.AllNodes ||
		isSingboxTemplateFile(file.TemplateFilename) ||
		len(file.SelectedTags) > 0 ||
		len(file.SelectedNodeIDs) > 0 {
		return subscribeDeliveryModeDynamic
	}
	return subscribeDeliveryModeStatic
}

func sanitizeRawSubscribeFilename(name string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", errors.New("文件名不能为空")
	}
	if filepath.Base(name) != name || strings.Contains(name, "..") || strings.ContainsAny(name, `/\`) {
		return "", errors.New("文件名不能包含路径或 ..")
	}
	for _, char := range name {
		if char < 0x20 || char == 0x7f {
			return "", errors.New("文件名包含控制字符")
		}
	}
	return name, nil
}

func validateTrafficLimit(limit *float64) error {
	if limit == nil {
		return nil
	}
	if math.IsNaN(*limit) || math.IsInf(*limit, 0) || *limit <= 0 {
		return errors.New("流量限制必须为大于 0 的有效数字")
	}
	return nil
}

type optionalTrafficLimit struct {
	Set   bool
	Value *float64
}

func (o *optionalTrafficLimit) UnmarshalJSON(data []byte) error {
	o.Set = true
	trimmed := bytes.TrimSpace(data)
	if bytes.Equal(trimmed, []byte("null")) {
		o.Value = nil
		return nil
	}
	var v float64
	if err := json.Unmarshal(trimmed, &v); err != nil {
		return err
	}
	o.Value = &v
	return nil
}

func sanitizeSubscribeFilename(name string) (string, error) {
	return sanitizeSubscribeFilenameWithDefaultExt(name, ".yaml")
}

func sanitizeSubscribeFilenameWithDefaultExt(name, defaultExt string) (string, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", errors.New("文件名不能为空")
	}
	if filepath.Base(name) != name || strings.Contains(name, "..") || strings.ContainsAny(name, `/\`) {
		return "", errors.New("文件名不能包含路径或 ..")
	}
	for _, char := range name {
		if char < 0x20 || char == 0x7f {
			return "", errors.New("文件名包含控制字符")
		}
	}
	ext := strings.ToLower(filepath.Ext(name))
	if ext != ".yaml" && ext != ".yml" && ext != ".json" {
		if defaultExt == "" {
			defaultExt = ".yaml"
		}
		name += defaultExt
	}
	return name, nil
}

func isJSONSubscribeContent(content []byte) bool {
	trimmed := bytes.TrimPrefix(content, []byte{0xEF, 0xBB, 0xBF})
	trimmed = bytes.TrimSpace(trimmed)
	return len(trimmed) > 0 && trimmed[0] == '{'
}

func validateSingboxSubscribeContent(content []byte) error {
	validationResult := validator.ValidateSingboxConfig(content)
	if validationResult.Valid {
		return nil
	}
	var errorMessages []string
	for _, issue := range validationResult.Issues {
		if issue.Level == validator.ErrorLevel {
			errorMsg := issue.Message
			if issue.Location != "" {
				errorMsg = fmt.Sprintf("%s (位置: %s)", errorMsg, issue.Location)
			}
			errorMessages = append(errorMessages, errorMsg)
		}
	}
	if len(errorMessages) == 0 {
		return errors.New("配置校验失败: 不是有效的 sing-box JSON 配置")
	}
	return errors.New("配置校验失败: " + strings.Join(errorMessages, "; "))
}

func (h *subscribeFilesHandler) ensureFilenameAvailable(ctx context.Context, filename string) error {
	existing, err := h.repo.GetSubscribeFileByFilename(ctx, filename)
	if errors.Is(err, storage.ErrSubscribeFileNotFound) {
		return nil
	}
	if err != nil {
		return err
	}
	return fmt.Errorf("文件名 %s 已被订阅「%s」使用，请更换文件名", filename, existing.Name)
}

func (h *subscribeFilesHandler) validateCustomShortCode(ctx context.Context, rawCode string, excludeFilename string) (string, error) {
	code := strings.TrimSpace(rawCode)
	if code == "" {
		return "", nil
	}
	for _, c := range code {
		if (c < 'a' || c > 'z') && (c < 'A' || c > 'Z') && (c < '0' || c > '9') {
			return "", errors.New("自定义连接只能包含字母和数字")
		}
	}
	fileCodes, err := h.repo.GetAllFileShortCodes(ctx)
	if err == nil {
		if fn, exists := fileCodes[code]; exists && fn != excludeFilename {
			return "", errors.New("该自定义连接已被其他订阅使用")
		}
	}
	return code, nil
}

// NewSubscribeFilesHandler returns an admin-only handler for managing subscribe files.
func NewSubscribeFilesHandler(repo *storage.TrafficRepository) http.Handler {
	if repo == nil {
		panic("subscribe files handler requires repository")
	}

	return &subscribeFilesHandler{
		repo: repo,
	}
}

func (h *subscribeFilesHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/api/admin/subscribe-files")
	path = strings.Trim(path, "/")

	switch {
	case path == "" && r.Method == http.MethodGet:
		h.handleList(w, r)
	case path == "" && r.Method == http.MethodPost:
		h.handleCreate(w, r)
	case path == "reorder" && r.Method == http.MethodPut:
		h.handleReorder(w, r)
	case path == "import" && r.Method == http.MethodPost:
		h.handleImport(w, r)
	case path == "upload" && r.Method == http.MethodPost:
		h.handleUpload(w, r)
	case path == "create-from-config" && r.Method == http.MethodPost:
		h.handleCreateFromConfig(w, r)
	case path == "create-aggregate" && r.Method == http.MethodPost:
		h.handleCreateAggregate(w, r)
	case strings.HasSuffix(path, "/users") && r.Method == http.MethodGet:
		// GET /api/admin/subscribe-files/{id}/users
		idStr := strings.TrimSuffix(path, "/users")
		h.handleGetSubscriptionUsers(w, r, idStr)
	case strings.HasSuffix(path, "/users") && r.Method == http.MethodPut:
		// PUT /api/admin/subscribe-files/{id}/users
		idStr := strings.TrimSuffix(path, "/users")
		h.handleSetSubscriptionUsers(w, r, idStr)
	case strings.HasSuffix(path, "/content") && r.Method == http.MethodGet:
		// GET /api/admin/subscribe-files/{filename}/content
		filename := strings.TrimSuffix(path, "/content")
		h.handleGetContent(w, r, filename)
	case strings.HasSuffix(path, "/content") && r.Method == http.MethodPut:
		// PUT /api/admin/subscribe-files/{filename}/content
		filename := strings.TrimSuffix(path, "/content")
		h.handleUpdateContent(w, r, filename)
	case path != "" && path != "import" && path != "upload" && path != "create-from-config" && path != "create-aggregate" && (r.Method == http.MethodPut || r.Method == http.MethodPatch):
		h.handleUpdate(w, r, path)
	case path != "" && path != "import" && path != "upload" && path != "create-from-config" && path != "create-aggregate" && r.Method == http.MethodDelete:
		h.handleDelete(w, r, path)
	default:
		allowed := []string{http.MethodGet, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete}
		methodNotAllowed(w, allowed...)
	}
}

func (h *subscribeFilesHandler) handleList(w http.ResponseWriter, r *http.Request) {
	files, err := h.repo.ListSubscribeFiles(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	respondJSON(w, http.StatusOK, map[string]any{
		"files": h.convertSubscribeFilesWithVersions(r.Context(), files),
	})
}

func (h *subscribeFilesHandler) handleReorder(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IDs []int64 `json:"ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}
	if len(req.IDs) == 0 {
		writeBadRequest(w, "排序列表不能为空")
		return
	}
	if err := h.repo.ReorderSubscribeFiles(r.Context(), req.IDs); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	respondJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (h *subscribeFilesHandler) handleCreate(w http.ResponseWriter, r *http.Request) {
	var req subscribeFileRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	if req.Name == "" {
		writeBadRequest(w, "订阅名称是必填项")
		return
	}
	if req.URL == "" {
		writeBadRequest(w, "链接地址是必填项")
		return
	}
	if req.Type == "" {
		writeBadRequest(w, "类型是必填项")
		return
	}
	if req.Filename == "" {
		writeBadRequest(w, "文件名是必填项")
		return
	}
	filename, err := sanitizeSubscribeFilename(req.Filename)
	if err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if err := h.ensureFilenameAvailable(r.Context(), filename); err != nil {
		writeError(w, http.StatusConflict, err)
		return
	}
	req.Filename = filename

	description := ""
	if req.Description != nil {
		description = *req.Description
	}
	file := storage.SubscribeFile{
		Name:        req.Name,
		Description: description,
		URL:         req.URL,
		Type:        req.Type,
		Filename:    req.Filename,
	}

	expireAt, err := parseExpireAt(req.ExpireAt)
	if err != nil {
		writeBadRequest(w, "过期时间格式不正确，需为 RFC3339")
		return
	}
	file.ExpireAt = expireAt
	if req.TrafficLimit.Set {
		if err := validateTrafficLimit(req.TrafficLimit.Value); err != nil {
			writeBadRequest(w, err.Error())
			return
		}
		file.TrafficLimit = req.TrafficLimit.Value
	}

	created, err := h.repo.CreateSubscribeFile(r.Context(), file)
	if err != nil {
		if errors.Is(err, storage.ErrSubscribeFileExists) {
			writeError(w, http.StatusConflict, errors.New("订阅名称已存在"))
			return
		}
		writeError(w, http.StatusBadRequest, err)
		return
	}

	// Don't auto-apply custom rules for URL-based subscriptions
	// They will be applied when the subscription is first fetched

	respondJSON(w, http.StatusCreated, map[string]any{
		"file": convertSubscribeFile(created),
	})
}

func (h *subscribeFilesHandler) handleImport(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name        string `json:"name"`
		Description string `json:"description"`
		URL         string `json:"url"`
		Filename    string `json:"filename"`
		UserAgent   string `json:"user_agent"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	if req.URL == "" {
		writeBadRequest(w, "订阅URL是必填项")
		return
	}
	if req.Name == "" {
		writeBadRequest(w, "订阅名称是必填项")
		return
	}
	if err := validateFetchURL(req.URL); err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}

	// 创建HTTP客户端并获取订阅内容
	client := newSSRFSafeHTTPClient(30 * time.Second)

	httpReq, err := http.NewRequest("GET", req.URL, nil)
	if err != nil {
		writeError(w, http.StatusBadRequest, errors.New("无效的订阅URL"))
		return
	}

	// 添加User-Agent头（优先使用自定义覆盖，否则使用默认 sing-box UA）
	userAgent := strings.TrimSpace(req.UserAgent)
	if userAgent == "" {
		userAgent = defaultSingboxFetchUserAgent
	}
	httpReq.Header.Set("User-Agent", userAgent)

	resp, err := client.Do(httpReq)
	if err != nil {
		writeError(w, http.StatusBadRequest, errors.New("无法获取订阅内容: "+err.Error()))
		return
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		writeError(w, http.StatusBadRequest, errors.New("订阅服务器返回错误状态"))
		return
	}

	// 读取响应内容
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxFetchBodyBytes+1))
	if err != nil {
		writeError(w, http.StatusInternalServerError, errors.New("读取订阅内容失败"))
		return
	}
	if len(body) > maxFetchBodyBytes {
		writeError(w, http.StatusBadRequest, errors.New("订阅内容超过 10MB 限制"))
		return
	}

	isJSON := isJSONSubscribeContent(body)
	if isJSON {
		if err := validateSingboxSubscribeContent(body); err != nil {
			writeError(w, http.StatusBadRequest, err)
			return
		}
	} else {
		// 验证YAML格式
		var yamlCheck map[string]any
		if err := yaml.Unmarshal(body, &yamlCheck); err != nil {
			writeError(w, http.StatusBadRequest, errors.New("订阅内容不是有效的JSON或YAML格式"))
			return
		}
	}

	defaultExt := ".yaml"
	if isJSON {
		defaultExt = ".json"
	}

	// 从content-disposition获取文件名
	filename := req.Filename
	if filename == "" {
		contentDisposition := resp.Header.Get("Content-Disposition")
		if contentDisposition != "" {
			filename = parseFilenameFromContentDisposition(contentDisposition)
		}
		if filename == "" {
			filename = fmt.Sprintf("subscription_%d%s", time.Now().Unix(), defaultExt)
		}
	}

	filename, err = sanitizeSubscribeFilenameWithDefaultExt(filename, defaultExt)
	if err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if err := h.ensureFilenameAvailable(r.Context(), filename); err != nil {
		writeError(w, http.StatusConflict, err)
		return
	}

	// 保存文件到subscribes目录
	subscribesDir := "subscribes"
	if err := os.MkdirAll(subscribesDir, 0755); err != nil {
		writeError(w, http.StatusInternalServerError, errors.New("创建订阅目录失败"))
		return
	}

	filePath := filepath.Join(subscribesDir, filename)
	if err := os.WriteFile(filePath, body, 0644); err != nil {
		writeError(w, http.StatusInternalServerError, errors.New("保存订阅文件失败"))
		return
	}

	// 保存到数据库
	file := storage.SubscribeFile{
		Name:        req.Name,
		Description: req.Description,
		URL:         req.URL,
		Type:        storage.SubscribeTypeImport,
		Filename:    filename,
	}

	created, err := h.repo.CreateSubscribeFile(r.Context(), file)
	if err != nil {
		// 如果数据库保存失败，删除已保存的文件
		_ = os.Remove(filePath)
		if errors.Is(err, storage.ErrSubscribeFileExists) {
			writeError(w, http.StatusConflict, errors.New("订阅名称已存在"))
			return
		}
		writeError(w, http.StatusBadRequest, err)
		return
	}

	// Don't auto-apply custom rules for imported files
	// Users can manually enable auto-sync if needed

	respondJSON(w, http.StatusCreated, map[string]any{
		"file": convertSubscribeFile(created),
	})
}

func (h *subscribeFilesHandler) handleUpload(w http.ResponseWriter, r *http.Request) {
	// 解析multipart form
	if err := r.ParseMultipartForm(10 << 20); err != nil { // 10MB
		writeBadRequest(w, "解析表单失败")
		return
	}

	file, header, err := r.FormFile("file")
	if err != nil {
		writeBadRequest(w, "文件上传失败")
		return
	}
	defer file.Close()

	// 解析覆盖和原始输出参数
	overwriteIDStr := r.FormValue("overwrite_id")
	rawOutputStr := r.FormValue("raw_output")
	rawOutput := rawOutputStr == "true" || rawOutputStr == "1"

	// 读取文件内容
	content, err := io.ReadAll(file)
	if err != nil {
		writeError(w, http.StatusInternalServerError, errors.New("读取文件失败"))
		return
	}

	// 非原始输出模式需要验证 sing-box JSON 或传统 YAML 格式
	isJSON := isJSONSubscribeContent(content)
	if !rawOutput {
		if isJSON {
			if err := validateSingboxSubscribeContent(content); err != nil {
				writeError(w, http.StatusBadRequest, err)
				return
			}
		} else {
			var yamlCheck map[string]any
			if err := yaml.Unmarshal(content, &yamlCheck); err != nil {
				writeError(w, http.StatusBadRequest, errors.New("文件不是有效的JSON或YAML格式"))
				return
			}
		}
	}

	subscribesDir := "subscribes"
	if err := os.MkdirAll(subscribesDir, 0755); err != nil {
		writeError(w, http.StatusInternalServerError, errors.New("创建订阅目录失败"))
		return
	}

	// 覆盖模式：替换已有订阅的文件内容
	if overwriteIDStr != "" && overwriteIDStr != "0" {
		overwriteID, parseErr := strconv.ParseInt(overwriteIDStr, 10, 64)
		if parseErr != nil || overwriteID <= 0 {
			writeBadRequest(w, "无效的覆盖订阅ID")
			return
		}

		existing, getErr := h.repo.GetSubscribeFileByID(r.Context(), overwriteID)
		if getErr != nil {
			if errors.Is(getErr, storage.ErrSubscribeFileNotFound) {
				writeError(w, http.StatusNotFound, errors.New("要覆盖的订阅不存在"))
				return
			}
			writeError(w, http.StatusInternalServerError, getErr)
			return
		}

		// 覆写物理文件
		filePath := filepath.Join(subscribesDir, existing.Filename)
		if err := os.WriteFile(filePath, content, 0644); err != nil {
			writeError(w, http.StatusInternalServerError, errors.New("保存订阅文件失败"))
			return
		}

		// 如果 raw_output 状态变化，更新数据库
		if existing.RawOutput != rawOutput {
			existing.RawOutput = rawOutput
			if _, updateErr := h.repo.UpdateSubscribeFile(r.Context(), existing); updateErr != nil {
				logger.Info("[上传覆盖] 更新 raw_output 失败", "id", overwriteID, "error", updateErr)
			}
		}

		respondJSON(w, http.StatusOK, map[string]any{
			"file": convertSubscribeFile(existing),
		})
		return
	}

	// 新建模式
	name := r.FormValue("name")
	if name == "" {
		name = strings.TrimSuffix(header.Filename, filepath.Ext(header.Filename))
	}

	description := r.FormValue("description")
	filename := r.FormValue("filename")
	if filename == "" {
		filename = header.Filename
	}

	// 非原始输出模式确保文件名有 .json / .yaml / .yml 扩展名
	defaultExt := ".yaml"
	if isJSON {
		defaultExt = ".json"
	}
	if !rawOutput {
		filename, err = sanitizeSubscribeFilenameWithDefaultExt(filename, defaultExt)
		if err != nil {
			writeBadRequest(w, err.Error())
			return
		}
	} else {
		filename, err = sanitizeRawSubscribeFilename(filename)
		if err != nil {
			writeBadRequest(w, err.Error())
			return
		}
	}
	if err := h.ensureFilenameAvailable(r.Context(), filename); err != nil {
		writeError(w, http.StatusConflict, err)
		return
	}

	filePath := filepath.Join(subscribesDir, filename)
	if err := os.WriteFile(filePath, content, 0644); err != nil {
		writeError(w, http.StatusInternalServerError, errors.New("保存订阅文件失败"))
		return
	}

	subscribeFile := storage.SubscribeFile{
		Name:        name,
		Description: description,
		URL:         "",
		Type:        storage.SubscribeTypeUpload,
		Filename:    filename,
		RawOutput:   rawOutput,
	}

	created, err := h.repo.CreateSubscribeFile(r.Context(), subscribeFile)
	if err != nil {
		_ = os.Remove(filePath)
		if errors.Is(err, storage.ErrSubscribeFileExists) {
			writeError(w, http.StatusConflict, errors.New("订阅名称已存在"))
			return
		}
		writeError(w, http.StatusBadRequest, err)
		return
	}

	respondJSON(w, http.StatusCreated, map[string]any{
		"file": convertSubscribeFile(created),
	})
}

func (h *subscribeFilesHandler) handleUpdate(w http.ResponseWriter, r *http.Request, idSegment string) {
	id, err := strconv.ParseInt(idSegment, 10, 64)
	if err != nil || id <= 0 {
		writeBadRequest(w, "无效的订阅ID")
		return
	}

	existing, err := h.repo.GetSubscribeFileByID(r.Context(), id)
	if err != nil {
		if errors.Is(err, storage.ErrSubscribeFileNotFound) {
			writeError(w, http.StatusNotFound, err)
			return
		}
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	var req subscribeFileRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	// 更新字段
	if req.Name != "" {
		existing.Name = req.Name
	}
	if req.Description != nil {
		existing.Description = *req.Description
	}
	if req.URL != "" {
		existing.URL = req.URL
	}
	if req.Type != "" {
		existing.Type = req.Type
	}
	if req.RawOutput != nil {
		existing.RawOutput = *req.RawOutput
	}
	if req.TrafficLimit.Set {
		if err := validateTrafficLimit(req.TrafficLimit.Value); err != nil {
			writeBadRequest(w, err.Error())
			return
		}
		existing.TrafficLimit = req.TrafficLimit.Value
	}
	templateJustBound := false
	tagsChanged := false
	if req.TemplateFilename != nil {
		existing.TemplateFilename = *req.TemplateFilename
		if *req.TemplateFilename != "" {
			templateJustBound = true
		}
	}
	if req.AllNodes != nil {
		existing.AllNodes = *req.AllNodes
		tagsChanged = true
	}
	// 更新选中的节点标签(legacy)
	if req.SelectedTags != nil {
		existing.SelectedTags = req.SelectedTags
		tagsChanged = true
	}
	// 更新选中的节点 ID(新模式,精确)。非空时优先于 SelectedTags
	if req.SelectedNodeIDs != nil {
		existing.SelectedNodeIDs = req.SelectedNodeIDs
		tagsChanged = true
	}
	if existing.AllNodes {
		existing.SelectedTags = nil
		existing.SelectedNodeIDs = nil
	}
	// 更新自定义短链接码
	if req.CustomShortCode != nil {
		code, codeErr := h.validateCustomShortCode(r.Context(), *req.CustomShortCode, existing.Filename)
		if codeErr != nil {
			writeBadRequest(w, codeErr.Error())
			return
		}
		existing.CustomShortCode = code
		if m := GetSilentModeManager(); m != nil {
			m.InvalidateShortLinkCache()
		}
	}
	if req.ExpireAt != nil {
		if *req.ExpireAt == "" {
			existing.ExpireAt = nil
		} else {
			expireAt, parseErr := parseExpireAt(req.ExpireAt)
			if parseErr != nil {
				writeBadRequest(w, "过期时间格式不正确，需为 RFC3339")
				return
			}
			existing.ExpireAt = expireAt
		}
	}

	// 处理文件名更新
	oldFilename := existing.Filename
	needRenameFile := false
	if req.Filename != "" && req.Filename != existing.Filename {
		// [安全] 必须走安全校验(和创建/上传一致)，防止路径穿越与控制字符。
		var (
			safeName string
			serr     error
		)
		if existing.RawOutput {
			safeName, serr = sanitizeRawSubscribeFilename(req.Filename)
		} else {
			defaultExt := ".json"
			oldExt := strings.ToLower(filepath.Ext(oldFilename))
			if oldExt == ".yaml" || oldExt == ".yml" {
				defaultExt = oldExt
			}
			safeName, serr = sanitizeSubscribeFilenameWithDefaultExt(req.Filename, defaultExt)
		}
		if serr != nil {
			writeError(w, http.StatusBadRequest, serr)
			return
		}
		req.Filename = safeName

		if safeName != oldFilename {
			// 检查新文件名是否已被其他订阅使用
			if existingFile, err := h.repo.GetSubscribeFileByFilename(r.Context(), safeName); err == nil && existingFile.ID != id {
				writeError(w, http.StatusConflict, errors.New("文件名已被其他订阅使用"))
				return
			}

			existing.Filename = safeName
			needRenameFile = true
		}
	}

	updated, err := h.repo.UpdateSubscribeFile(r.Context(), existing)
	if err != nil {
		if errors.Is(err, storage.ErrSubscribeFileExists) {
			writeError(w, http.StatusConflict, errors.New("订阅名称已存在"))
			return
		}
		if errors.Is(err, storage.ErrSubscribeFileNotFound) {
			writeError(w, http.StatusNotFound, err)
			return
		}
		writeError(w, http.StatusBadRequest, err)
		return
	}

	// 如果文件名发生变化，重命名物理文件
	if needRenameFile {
		oldPath := filepath.Join("subscribes", oldFilename)
		newPath := filepath.Join("subscribes", req.Filename)

		// 检查旧文件是否存在
		if _, err := os.Stat(oldPath); err == nil {
			// 重命名文件
			if err := os.Rename(oldPath, newPath); err != nil {
				// 重命名失败，回滚数据库更新
				existing.Filename = oldFilename
				_, _ = h.repo.UpdateSubscribeFile(r.Context(), existing)
				writeError(w, http.StatusInternalServerError, errors.New("重命名文件失败: "+err.Error()))
				return
			}
		}
		// 如果旧文件不存在，只更新数据库记录，不报错
	}

	// 如果绑定了 sing-box 模板或标签变化，从模板重新生成订阅文件（原始输出模式不覆盖磁盘文件）
	if !updated.RawOutput && (templateJustBound || tagsChanged) && isSingboxTemplateFile(updated.TemplateFilename) {
		go func() {
			ctx := context.Background()
			username := auth.UsernameFromContext(r.Context())
			if username == "" {
				logger.Info("[模板生成] 无法获取用户名，跳过模板生成", "subscribe_id", updated.ID)
				return
			}
			if err := h.regenerateFromTemplate(ctx, username, updated); err != nil {
				logger.Info("[模板生成] 生成失败", "subscribe_id", updated.ID, "template", updated.TemplateFilename, "error", err)
			} else {
				logger.Info("[模板生成] 生成成功", "subscribe_id", updated.ID, "template", updated.TemplateFilename)
			}
		}()
	}

	respondJSON(w, http.StatusOK, map[string]any{
		"file": convertSubscribeFile(updated),
	})
}

func (h *subscribeFilesHandler) handleDelete(w http.ResponseWriter, r *http.Request, idSegment string) {
	id, err := strconv.ParseInt(idSegment, 10, 64)
	if err != nil || id <= 0 {
		writeBadRequest(w, "无效的订阅ID")
		return
	}

	// 获取文件信息以便删除物理文件
	file, err := h.repo.GetSubscribeFileByID(r.Context(), id)
	if err != nil {
		if errors.Is(err, storage.ErrSubscribeFileNotFound) {
			writeError(w, http.StatusNotFound, err)
			return
		}
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	// 删除数据库记录
	if err := h.repo.DeleteSubscribeFile(r.Context(), id); err != nil {
		if errors.Is(err, storage.ErrSubscribeFileNotFound) {
			writeError(w, http.StatusNotFound, err)
			return
		}
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	// 删除物理文件
	filePath := filepath.Join("subscribes", file.Filename)
	_ = os.Remove(filePath) // 忽略错误，即使文件不存在也继续

	respondJSON(w, http.StatusOK, map[string]string{"status": "deleted"})
}

// parseFilenameFromContentDisposition 从Content-Disposition头解析文件名
// 支持格式: attachment;filename*=UTF-8”%E6%B3%A1%E6%B3%A1Dog
func parseFilenameFromContentDisposition(header string) string {
	// 查找 filename*= 部分
	if _, after, ok := strings.Cut(header, "filename*="); ok {
		// 提取等号后的内容
		value := after
		// 查找两个单引号后的内容
		if idx2 := strings.LastIndex(value, "''"); idx2 != -1 {
			encoded := value[idx2+2:]
			// URL解码
			if decoded, err := url.QueryUnescape(encoded); err == nil {
				return decoded
			}
		}
	}

	// 如果没有filename*=，尝试filename=
	if _, after, ok := strings.Cut(header, "filename="); ok {
		value := after
		value = strings.Trim(value, `"`)
		if idx2 := strings.IndexAny(value, ";,"); idx2 != -1 {
			value = value[:idx2]
		}
		return strings.TrimSpace(value)
	}

	return ""
}

type subscribeFileRequest struct {
	Name             string               `json:"name"`
	Description      *string              `json:"description,omitempty"`
	URL              string               `json:"url"`
	Type             string               `json:"type"`
	Filename         string               `json:"filename"`
	TemplateFilename *string              `json:"template_filename,omitempty"`
	SelectedTags     []string             `json:"selected_tags,omitempty"`
	SelectedNodeIDs  []int64              `json:"selected_node_ids,omitempty"`
	AllNodes         *bool                `json:"all_nodes,omitempty"`
	CustomShortCode  *string              `json:"custom_short_code,omitempty"` // 自定义短链接码
	ExpireAt         *string              `json:"expire_at,omitempty"`
	RawOutput        *bool                `json:"raw_output,omitempty"` // 非Clash配置，直接输出原始内容
	TrafficLimit     optionalTrafficLimit `json:"traffic_limit"`
}

type subscribeFileDTO struct {
	ID               int64      `json:"id"`
	Name             string     `json:"name"`
	Description      string     `json:"description"`
	Type             string     `json:"type"`
	Filename         string     `json:"filename"`
	ExpireAt         *time.Time `json:"expire_at,omitempty"`
	TemplateFilename string     `json:"template_filename"`
	SelectedTags     []string   `json:"selected_tags"`
	SelectedNodeIDs  []int64    `json:"selected_node_ids"`
	AllNodes         bool       `json:"all_nodes"`
	CustomShortCode  string     `json:"custom_short_code"`
	RawOutput        bool       `json:"raw_output"`
	TrafficLimit     *float64   `json:"traffic_limit"`
	CreatedAt        time.Time  `json:"created_at"`
	UpdatedAt        time.Time  `json:"updated_at"`
	LatestVersion    int64      `json:"latest_version,omitempty"`
}

func convertSubscribeFile(file storage.SubscribeFile) subscribeFileDTO {
	selectedTags := file.SelectedTags
	if selectedTags == nil {
		selectedTags = []string{}
	}
	selectedNodeIDs := file.SelectedNodeIDs
	if selectedNodeIDs == nil {
		selectedNodeIDs = []int64{}
	}
	return subscribeFileDTO{
		ID:               file.ID,
		Name:             file.Name,
		Description:      file.Description,
		Type:             file.Type,
		Filename:         file.Filename,
		ExpireAt:         file.ExpireAt,
		TemplateFilename: file.TemplateFilename,
		SelectedTags:     selectedTags,
		SelectedNodeIDs:  selectedNodeIDs,
		AllNodes:         file.AllNodes,
		CustomShortCode:  file.CustomShortCode,
		RawOutput:        file.RawOutput,
		TrafficLimit:     file.TrafficLimit,
		CreatedAt:        file.CreatedAt,
		UpdatedAt:        file.UpdatedAt,
	}
}

func (h *subscribeFilesHandler) convertSubscribeFilesWithVersions(_ context.Context, files []storage.SubscribeFile) []subscribeFileDTO {
	result := make([]subscribeFileDTO, 0, len(files))
	for _, file := range files {
		result = append(result, convertSubscribeFile(file))
	}
	return result
}

func parseExpireAt(raw *string) (*time.Time, error) {
	if raw == nil {
		return nil, nil
	}
	value := strings.TrimSpace(*raw)
	if value == "" {
		return nil, nil
	}
	// Try RFC3339 first (without milliseconds)
	parsed, err := time.Parse(time.RFC3339, value)
	if err != nil {
		// Fallback to RFC3339Nano (with milliseconds/nanoseconds)
		parsed, err = time.Parse(time.RFC3339Nano, value)
		if err != nil {
			return nil, err
		}
	}
	return &parsed, nil
}

// handleCreateFromConfig 保存生成的配置为订阅文件
func (h *subscribeFilesHandler) handleCreateFromConfig(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name             string   `json:"name"`
		Description      string   `json:"description"`
		Filename         string   `json:"filename"`
		Content          string   `json:"content"`
		TemplateFilename string   `json:"template_filename"` // V3 模板文件名
		SelectedTags     []string `json:"selected_tags"`     // V3 legacy:按标签选节点
		SelectedNodeIDs  []int64  `json:"selected_node_ids"` // V3 新:按节点 ID 精确选;非空优先于 SelectedTags
		TrafficLimit     *float64 `json:"traffic_limit"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	if req.Name == "" {
		writeBadRequest(w, "订阅名称是必填项")
		return
	}
	if req.Content == "" {
		writeBadRequest(w, "配置内容不能为空")
		return
	}
	if err := validateTrafficLimit(req.TrafficLimit); err != nil {
		writeBadRequest(w, err.Error())
		return
	}

	isJSON := isJSONSubscribeContent([]byte(req.Content))
	defaultExt := ".yaml"
	if isJSON {
		defaultExt = ".json"
	}

	// 设置默认文件名
	filename := req.Filename
	if filename == "" {
		filename = req.Name
	}

	filename, err := sanitizeSubscribeFilenameWithDefaultExt(filename, defaultExt)
	if err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if err := h.ensureFilenameAvailable(r.Context(), filename); err != nil {
		writeError(w, http.StatusConflict, err)
		return
	}

	var reserializedContent []byte
	if isJSON {
		if err := validateSingboxSubscribeContent([]byte(req.Content)); err != nil {
			logger.Info("[创建订阅文件] [配置校验] 校验失败", "filename", filename, "error", err)
			writeError(w, http.StatusBadRequest, err)
			return
		}
		reserializedContent = []byte(req.Content)
	} else {
		// 兼容旧 YAML 格式订阅文件
		var rootNode yaml.Node
		if err := yaml.Unmarshal([]byte(req.Content), &rootNode); err != nil {
			writeError(w, http.StatusBadRequest, errors.New("配置内容不是有效的 JSON 或 YAML 格式"))
			return
		}
		var err error
		reserializedContent, err = MarshalYAMLWithIndent(&rootNode)
		if err != nil {
			writeError(w, http.StatusInternalServerError, errors.New("处理配置内容失败"))
			return
		}
	}

	// Fix emoji/backslash escapes
	fixedContent := RemoveUnicodeEscapeQuotes(string(reserializedContent))

	// 保存文件到subscribes目录
	subscribesDir := "subscribes"
	if err := os.MkdirAll(subscribesDir, 0755); err != nil {
		writeError(w, http.StatusInternalServerError, errors.New("创建订阅目录失败"))
		return
	}

	filePath := filepath.Join(subscribesDir, filename)
	if err := os.WriteFile(filePath, []byte(fixedContent), 0644); err != nil {
		writeError(w, http.StatusInternalServerError, errors.New("保存订阅文件失败"))
		return
	}

	// 保存到数据库
	file := storage.SubscribeFile{
		Name:             req.Name,
		Description:      req.Description,
		URL:              "",
		Type:             storage.SubscribeTypeCreate,
		Filename:         filename,
		TemplateFilename: req.TemplateFilename,
		SelectedTags:     req.SelectedTags,
		SelectedNodeIDs:  req.SelectedNodeIDs,
		TrafficLimit:     req.TrafficLimit,
	}

	created, err := h.repo.CreateSubscribeFile(r.Context(), file)
	if err != nil {
		// 如果数据库保存失败，删除已保存的文件
		_ = os.Remove(filePath)
		if errors.Is(err, storage.ErrSubscribeFileExists) {
			writeError(w, http.StatusConflict, errors.New("订阅名称已存在"))
			return
		}
		writeError(w, http.StatusBadRequest, err)
		return
	}

	respondJSON(w, http.StatusCreated, map[string]any{
		"file": convertSubscribeFile(created),
	})
}

// handleGetContent 获取订阅文件内容
func (h *subscribeFilesHandler) handleGetContent(w http.ResponseWriter, r *http.Request, filename string) {
	if filename == "" {
		writeBadRequest(w, "文件名不能为空")
		return
	}

	// 验证文件名
	filename, err := url.QueryUnescape(filename)
	if err != nil {
		writeBadRequest(w, "无效的文件名")
		return
	}

	// 检查文件是否存在于数据库
	subscribeFile, err := h.repo.GetSubscribeFileByFilename(r.Context(), filename)
	if err != nil {
		if errors.Is(err, storage.ErrSubscribeFileNotFound) {
			writeError(w, http.StatusNotFound, errors.New("订阅文件不存在"))
			return
		}
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	mode := classifySubscribeDeliveryMode(subscribeFile)
	if mode == subscribeDeliveryModeDynamic {
		rawFormat := strings.TrimSpace(r.URL.Query().Get("format"))
		if rawFormat == "" {
			rawFormat = strings.TrimSpace(r.URL.Query().Get("t"))
		}
		username := auth.UsernameFromContext(r.Context())
		subHandler := NewSubscriptionHandlerConcrete(h.repo, "subscribes")
		liveContent, resolvedFormat, contentType, genErr := subHandler.generateDynamicPreview(r.Context(), username, subscribeFile, rawFormat)
		if genErr != nil {
			writeError(w, http.StatusInternalServerError, genErr)
			return
		}
		respondJSON(w, http.StatusOK, map[string]any{
			"content":      string(liveContent),
			"mode":         mode,
			"read_only":    true,
			"format":       resolvedFormat,
			"content_type": contentType,
			"raw_output":   false,
		})
		return
	}

	// 读取文件内容
	filePath := filepath.Join("subscribes", filename)
	content, err := os.ReadFile(filePath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			writeError(w, http.StatusNotFound, errors.New("文件不存在"))
			return
		}
		writeError(w, http.StatusInternalServerError, errors.New("读取文件失败"))
		return
	}

	respondJSON(w, http.StatusOK, map[string]any{
		"content":    string(content),
		"mode":       mode,
		"read_only":  false,
		"raw_output": subscribeFile.RawOutput,
	})
}

// handleUpdateContent 更新订阅文件内容
func (h *subscribeFilesHandler) handleUpdateContent(w http.ResponseWriter, r *http.Request, filename string) {
	if filename == "" {
		writeBadRequest(w, "文件名不能为空")
		return
	}

	// 验证文件名
	filename, err := url.QueryUnescape(filename)
	if err != nil {
		writeBadRequest(w, "无效的文件名")
		return
	}

	// 检查文件是否存在于数据库
	subscribeFile, err := h.repo.GetSubscribeFileByFilename(r.Context(), filename)
	if err != nil {
		if errors.Is(err, storage.ErrSubscribeFileNotFound) {
			writeError(w, http.StatusNotFound, errors.New("订阅文件不存在"))
			return
		}
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	if classifySubscribeDeliveryMode(subscribeFile) == subscribeDeliveryModeDynamic {
		writeError(w, http.StatusConflict, errors.New("动态订阅由数据库节点与模板实时生成，不支持直接编辑文件内容，请通过编辑订阅规则或模板进行修改"))
		return
	}

	// 解析请求体
	var req struct {
		Content string `json:"content"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	if req.Content == "" {
		writeBadRequest(w, "内容不能为空")
		return
	}

	contentToSave := req.Content
	if !subscribeFile.RawOutput {
		trimmedUpdate := strings.TrimSpace(req.Content)
		if strings.HasPrefix(trimmedUpdate, "{") {
			validationResult := validator.ValidateSingboxConfig([]byte(req.Content))
			if !validationResult.Valid {
				logger.Info("[更新订阅文件] [配置校验] 校验失败", "filename", filename)
				var errorMessages []string
				for _, issue := range validationResult.Issues {
					if issue.Level == validator.ErrorLevel {
						errorMsg := issue.Message
						if issue.Location != "" {
							errorMsg = fmt.Sprintf("%s (位置: %s)", errorMsg, issue.Location)
						}
						errorMessages = append(errorMessages, errorMsg)
						logger.Info("[更新订阅文件] [配置校验] 错误", "message", errorMsg)
					}
				}
				writeError(w, http.StatusBadRequest, errors.New("配置校验失败: "+strings.Join(errorMessages, "; ")))
				return
			}
			for _, issue := range validationResult.Issues {
				if issue.Level == validator.WarningLevel {
					logger.Info("[更新订阅文件] [配置校验] 警告", "message", issue.Message, "location", issue.Location)
				}
			}
		} else {
			// 兼容旧 YAML 格式订阅文件
			var rootNode yaml.Node
			if err := yaml.Unmarshal([]byte(req.Content), &rootNode); err != nil {
				writeError(w, http.StatusBadRequest, errors.New("内容不是有效的 JSON 或 YAML 格式: "+err.Error()))
				return
			}
		}
		// 非原始输出模式清理 Unicode 转义引号
		contentToSave = RemoveUnicodeEscapeQuotes(req.Content)
	}

	// 保存文件
	filePath := filepath.Join("subscribes", filename)
	if err := os.WriteFile(filePath, []byte(contentToSave), 0644); err != nil {
		writeError(w, http.StatusInternalServerError, errors.New("保存文件失败"))
		return
	}

	// 更新数据库中的updated_at字段
	subscribeFile.UpdatedAt = time.Now()
	_, err = h.repo.UpdateSubscribeFile(r.Context(), subscribeFile)
	if err != nil {
		// 更新时间戳失败不影响文件保存，只记录错误
		writeError(w, http.StatusInternalServerError, errors.New("更新订阅信息失败"))
		return
	}

	respondJSON(w, http.StatusOK, map[string]any{
		"status": "updated",
	})
}

// handleCreateAggregate 聚合多个标签(通常为外部订阅名称)为一个新订阅。
// 使用 selected_tags 动态绑定节点：源订阅更新后，聚合订阅在获取时也会反映最新节点集合。
// 可选绑定 V3 模板；未绑定时按标签实时生成精简 Clash 配置。
func (h *subscribeFilesHandler) handleCreateAggregate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name             string   `json:"name"`
		Description      string   `json:"description"`
		Filename         string   `json:"filename"`
		SelectedTags     []string `json:"selected_tags"`
		SelectedNodeIDs  []int64  `json:"selected_node_ids"`
		AllNodes         bool     `json:"all_nodes"`
		TemplateFilename string   `json:"template_filename"`
		ExpireAt         *string  `json:"expire_at,omitempty"`
		CustomShortCode  *string  `json:"custom_short_code,omitempty"`
		TrafficLimit     *float64 `json:"traffic_limit"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		writeBadRequest(w, "订阅名称是必填项")
		return
	}

	// normalize tags
	tagSet := make(map[string]struct{})
	var tags []string
	for _, t := range req.SelectedTags {
		t = strings.TrimSpace(t)
		if t == "" {
			continue
		}
		if _, ok := tagSet[t]; ok {
			continue
		}
		tagSet[t] = struct{}{}
		tags = append(tags, t)
	}
	// normalize node IDs
	nodeIDSet := make(map[int64]struct{})
	var nodeIDs []int64
	for _, id := range req.SelectedNodeIDs {
		if id <= 0 {
			continue
		}
		if _, ok := nodeIDSet[id]; ok {
			continue
		}
		nodeIDSet[id] = struct{}{}
		nodeIDs = append(nodeIDs, id)
	}
	if req.AllNodes {
		tags = nil
		nodeIDs = nil
	} else if len(nodeIDs) > 0 {
		tags = nil
	}
	if len(tags) == 0 && len(nodeIDs) == 0 && !req.AllNodes {
		writeBadRequest(w, "请至少选择一个源订阅/标签或节点")
		return
	}

	expireAt, err := parseExpireAt(req.ExpireAt)
	if err != nil {
		writeBadRequest(w, "过期时间格式不正确，需为 RFC3339")
		return
	}
	if err := validateTrafficLimit(req.TrafficLimit); err != nil {
		writeBadRequest(w, err.Error())
		return
	}

	customShortCode := ""
	if req.CustomShortCode != nil {
		customShortCode, err = h.validateCustomShortCode(r.Context(), *req.CustomShortCode, "")
		if err != nil {
			writeBadRequest(w, err.Error())
			return
		}
	}

	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("未登录"))
		return
	}

	filename := strings.TrimSpace(req.Filename)
	if filename == "" {
		filename = req.Name
	}
	filename, err = sanitizeSubscribeFilenameWithDefaultExt(filename, ".json")
	if err != nil {
		writeBadRequest(w, err.Error())
		return
	}
	if err := h.ensureFilenameAvailable(r.Context(), filename); err != nil {
		writeError(w, http.StatusConflict, err)
		return
	}

	description := strings.TrimSpace(req.Description)
	if description == "" {
		switch {
		case req.AllNodes:
			description = "永久订阅：自动包含全部已启用节点"
		case len(nodeIDs) > 0:
			description = fmt.Sprintf("节点订阅：已选 %d 个节点", len(nodeIDs))
		default:
			description = "聚合订阅: " + strings.Join(tags, ", ")
		}
	}

	templateFilename := strings.TrimSpace(req.TemplateFilename)

	// Build initial content (also used as fallback file on disk)
	var content []byte
	subHandler := NewSubscriptionHandlerConcrete(h.repo, "subscribes")
	previewFile := storage.SubscribeFile{
		AllNodes:         req.AllNodes,
		SelectedTags:     tags,
		SelectedNodeIDs:  nodeIDs,
		TemplateFilename: templateFilename,
	}
	switch {
	case req.AllNodes:
		if templateFilename != "" {
			content, err = subHandler.generateFromTemplate(r.Context(), username, previewFile)
		} else {
			content, err = subHandler.generateFromAllNodes(r.Context(), username, previewFile)
		}
	case len(nodeIDs) > 0:
		if isSingboxTemplateFile(templateFilename) {
			content, err = subHandler.generateFromTemplate(r.Context(), username, previewFile)
		} else {
			content, err = subHandler.generateFromDynamicNodes(r.Context(), username, previewFile)
		}
	default:
		content, err = buildAggregateConfigContent(r.Context(), h.repo, username, tags, templateFilename)
	}
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}

	subscribesDir := "subscribes"
	if err := os.MkdirAll(subscribesDir, 0755); err != nil {
		writeError(w, http.StatusInternalServerError, errors.New("创建订阅目录失败"))
		return
	}
	filePath := filepath.Join(subscribesDir, filename)
	if err := os.WriteFile(filePath, content, 0644); err != nil {
		writeError(w, http.StatusInternalServerError, errors.New("保存订阅文件失败"))
		return
	}

	file := storage.SubscribeFile{
		Name:             req.Name,
		Description:      description,
		URL:              "",
		Type:             storage.SubscribeTypeCreate,
		Filename:         filename,
		TemplateFilename: templateFilename,
		SelectedTags:     tags,
		SelectedNodeIDs:  nodeIDs,
		AllNodes:         req.AllNodes,
		ExpireAt:         expireAt,
		CustomShortCode:  customShortCode,
		TrafficLimit:     req.TrafficLimit,
	}

	created, err := h.repo.CreateSubscribeFile(r.Context(), file)
	if err != nil {
		_ = os.Remove(filePath)
		if errors.Is(err, storage.ErrSubscribeFileExists) {
			writeError(w, http.StatusConflict, errors.New("订阅名称已存在"))
			return
		}
		writeError(w, http.StatusBadRequest, err)
		return
	}

	if customShortCode != "" {
		if m := GetSilentModeManager(); m != nil {
			m.InvalidateShortLinkCache()
		}
	}

	// 若绑定了 sing-box 模板，异步再刷一次确保与 regenerateFromTemplate 一致
	if isSingboxTemplateFile(created.TemplateFilename) {
		go func() {
			ctx := context.Background()
			if err := h.regenerateFromTemplate(ctx, username, created); err != nil {
				logger.Info("[聚合订阅] 模板生成失败", "subscribe", created.Name, "error", err)
			}
		}()
	}

	respondJSON(w, http.StatusCreated, map[string]any{
		"file": convertSubscribeFile(created),
	})
}

// buildAggregateConfigContent 生成聚合订阅的初始内容。
// 有 sing-box 模板时走 sing-box 模板处理；无模板时生成包含节点的配置。
func buildAggregateConfigContent(ctx context.Context, repo *storage.TrafficRepository, username string, tags []string, templateFilename string) ([]byte, error) {
	if isSingboxTemplateFile(templateFilename) {
		subHandler := NewSubscriptionHandlerConcrete(repo, "subscribes")
		return subHandler.generateFromTemplate(ctx, username, storage.SubscribeFile{
			SelectedTags:     tags,
			TemplateFilename: templateFilename,
		})
	}

	nodes, err := repo.ListNodes(ctx, username)
	if err != nil {
		return nil, fmt.Errorf("获取节点列表失败: %w", err)
	}

	selectedTagsMap := make(map[string]bool, len(tags))
	for _, t := range tags {
		selectedTagsMap[t] = true
	}

	var sbNodes []singboxNodeInput
	for _, node := range nodes {
		if !node.Enabled {
			continue
		}
		if !node.HasAnyTag(selectedTagsMap) {
			continue
		}
		var cfg map[string]any
		if err := json.Unmarshal([]byte(node.SingboxConfig), &cfg); err != nil {
			continue
		}
		cfg["tag"] = node.NodeName
		delete(cfg, "name")
		typ, _ := cfg["type"].(string)
		sbNodes = append(sbNodes, singboxNodeInput{
			Tag:          node.NodeName,
			ResourceKind: singbox.NormalizeResourceKind(node.ResourceKind, typ),
			Data:         cfg,
			Selectable:   true,
		})
	}
	if len(sbNodes) == 0 {
		placeholder := noAvailableNodeProxy()
		tag, _ := placeholder["tag"].(string)
		sbNodes = append(sbNodes, singboxNodeInput{
			Tag:          tag,
			ResourceKind: singbox.ResourceKindOutbound,
			Data:         placeholder,
			Selectable:   true,
		})
	}
	out, err := buildSingboxConfigFromNodes(sbNodes, nil)
	if err != nil {
		return nil, fmt.Errorf("生成 sing-box 配置失败: %w", err)
	}
	return out, nil
}

// regenerateFromTemplate 从 sing-box 模板重新生成订阅文件
func (h *subscribeFilesHandler) regenerateFromTemplate(ctx context.Context, username string, subscribeFile storage.SubscribeFile) error {
	if !isSingboxTemplateFile(subscribeFile.TemplateFilename) {
		return errors.New("仅支持 sing-box (.json) 模板")
	}

	subHandler := NewSubscriptionHandlerConcrete(h.repo, "subscribes")
	result, err := subHandler.generateFromTemplate(ctx, username, subscribeFile)
	if err != nil {
		return err
	}

	subscribePath := filepath.Join("subscribes", subscribeFile.Filename)
	if err := os.WriteFile(subscribePath, result, 0644); err != nil {
		return fmt.Errorf("写入订阅文件失败: %w", err)
	}

	logger.Info("[模板生成] 模板处理完成", "subscribe", subscribeFile.Name, "template", subscribeFile.TemplateFilename, "result_bytes", len(result))
	return nil
}

func (h *subscribeFilesHandler) handleGetSubscriptionUsers(w http.ResponseWriter, r *http.Request, idStr string) {
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil {
		writeBadRequest(w, "invalid subscription file ID")
		return
	}

	users, err := h.repo.GetUsersBySubscriptionID(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if users == nil {
		users = []storage.UserShortCodeInfo{}
	}

	respondJSON(w, http.StatusOK, map[string]any{"users": users})
}

func (h *subscribeFilesHandler) handleSetSubscriptionUsers(w http.ResponseWriter, r *http.Request, idStr string) {
	id, err := strconv.ParseInt(idStr, 10, 64)
	if err != nil || id <= 0 {
		writeBadRequest(w, "invalid subscription file ID")
		return
	}

	var req struct {
		Usernames []string `json:"usernames"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}

	if err := h.repo.SetSubscriptionUsers(r.Context(), id, req.Usernames); err != nil {
		if errors.Is(err, storage.ErrSubscribeFileNotFound) {
			writeError(w, http.StatusNotFound, errors.New("订阅不存在"))
			return
		}
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	users, err := h.repo.GetUsersBySubscriptionID(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if users == nil {
		users = []storage.UserShortCodeInfo{}
	}

	respondJSON(w, http.StatusOK, map[string]any{"users": users})
}
