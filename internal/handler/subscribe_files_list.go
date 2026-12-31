package handler

import (
	"errors"
	"net/http"
	"strings"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/storage"
)

type subscribeFilesListHandler struct {
	repo *storage.TrafficRepository
}

// NewSubscribeFilesListHandler returns a handler for listing subscribe files scoped by user role and assignments.
func NewSubscribeFilesListHandler(repo *storage.TrafficRepository) http.Handler {
	if repo == nil {
		panic("subscribe files list handler requires repository")
	}

	return &subscribeFilesListHandler{
		repo: repo,
	}
}

func (h *subscribeFilesListHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		methodNotAllowed(w, http.MethodGet)
		return
	}

	username := strings.TrimSpace(auth.UsernameFromContext(r.Context()))
	if username == "" {
		writeError(w, http.StatusUnauthorized, errors.New("username not found in context"))
		return
	}

	user, err := h.repo.GetUser(r.Context(), username)
	if err != nil {
		if errors.Is(err, storage.ErrUserNotFound) {
			writeError(w, http.StatusUnauthorized, err)
			return
		}
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	var files []storage.SubscribeFile
	if user.Role == storage.RoleAdmin {
		files, err = h.repo.ListSubscribeFiles(r.Context())
	} else {
		files, err = h.repo.GetUserSubscriptions(r.Context(), username)
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}

	// Convert to DTO format
	result := make([]subscribeFileDTO, 0, len(files))
	for _, file := range files {
		result = append(result, subscribeFileDTO{
			ID:          file.ID,
			Name:        file.Name,
			Description: file.Description,
			Type:        file.Type,
			Filename:    file.Filename,
			ExpireAt:    file.ExpireAt,
			CreatedAt:   file.CreatedAt,
			UpdatedAt:   file.UpdatedAt,
		})
	}

	respondJSON(w, http.StatusOK, map[string]any{
		"files": result,
	})
}
