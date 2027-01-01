package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/storage"
)

type userDefaultTemplateHandler struct{ repo *storage.TrafficRepository }

func NewUserDefaultTemplateHandler(repo *storage.TrafficRepository) http.Handler {
	return &userDefaultTemplateHandler{repo: repo}
}

func (h *userDefaultTemplateHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	username := auth.UsernameFromContext(r.Context())
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("unauthorized"))
		return
	}
	settings, err := h.repo.GetUserSettings(r.Context(), username)
	if err != nil && !errors.Is(err, storage.ErrUserSettingsNotFound) {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if errors.Is(err, storage.ErrUserSettingsNotFound) {
		settings = storage.UserSettings{Username: username, MatchRule: "node_name", SyncScope: "saved_only", KeepNodeName: true}
	}
	if r.Method == http.MethodGet {
		respondJSON(w, http.StatusOK, map[string]string{
			"default_singbox_template_filename": settings.DefaultSingboxTemplateFilename,
		})
		return
	}
	if r.Method != http.MethodPut {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		DefaultSingboxTemplateFilename string `json:"default_singbox_template_filename"`
	}
	if json.NewDecoder(r.Body).Decode(&body) != nil {
		writeBadRequest(w, "请求格式不正确")
		return
	}
	filename := strings.TrimSpace(body.DefaultSingboxTemplateFilename)
	if filename != "" {
		if filepath.Base(filename) != filename || !isSingboxTemplateFile(filename) {
			writeBadRequest(w, "模板文件名或类型不正确")
			return
		}
		if _, err := os.Stat(filepath.Join(storage.RuleTemplatesDir(), filename)); err != nil {
			writeBadRequest(w, "模板不存在")
			return
		}
	}
	settings.DefaultSingboxTemplateFilename = filename
	if err := h.repo.UpsertUserSettings(r.Context(), settings); err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	respondJSON(w, http.StatusOK, map[string]string{
		"default_singbox_template_filename": filename,
	})
}
