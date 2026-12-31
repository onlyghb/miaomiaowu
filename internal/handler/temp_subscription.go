package handler

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"miaomiaowu/internal/auth"
	"miaomiaowu/internal/singbox"
	"miaomiaowu/internal/storage"
	"miaomiaowu/internal/util"

	"gopkg.in/yaml.v3"
)

// TempSubscription represents a temporary subscription
type TempSubscription struct {
	ID          string    `json:"id"`
	Proxies     []any     `json:"proxies"`
	MaxAccess   int       `json:"max_access"`
	AccessCount int       `json:"access_count"`
	ExpireAt    time.Time `json:"expire_at"`
	CreatedAt   time.Time `json:"created_at"`
	// 签发人(生成这条临时订阅的用户),查其订阅获取开关用,见 subscription_fetch.go。
	CreatedBy string `json:"-"`
}

// TempSubscriptionStore manages temporary subscriptions in memory
type TempSubscriptionStore struct {
	mu            sync.RWMutex
	subscriptions map[string]*TempSubscription
}

// Global store for temporary subscriptions
var tempSubStore = &TempSubscriptionStore{
	subscriptions: make(map[string]*TempSubscription),
}

// generateShortCode generates a random 8-character hex code
func generateTempSubCode() string {
	bytes := make([]byte, 4)
	rand.Read(bytes)
	return hex.EncodeToString(bytes)
}

// CreateFor 创建新的临时订阅，并记下签发人(生成这条临时订阅的用户)。
func (s *TempSubscriptionStore) CreateFor(createdBy string, proxies []any, maxAccess int, expireSeconds int) *TempSubscription {
	s.mu.Lock()
	defer s.mu.Unlock()

	// Clean up expired subscriptions
	s.cleanupLocked()

	id := generateTempSubCode()
	// Ensure unique ID
	for s.subscriptions[id] != nil {
		id = generateTempSubCode()
	}

	sub := &TempSubscription{
		ID:          id,
		Proxies:     proxies,
		MaxAccess:   maxAccess,
		AccessCount: 0,
		ExpireAt:    time.Now().Add(time.Duration(expireSeconds) * time.Second),
		CreatedAt:   time.Now(),
		CreatedBy:   createdBy,
	}

	s.subscriptions[id] = sub
	return sub
}

// Issuer 只读查询临时订阅 id 的签发人,不计访问次数。ok=false 表示不存在 / 已过期 / 已取满。
func (s *TempSubscriptionStore) Issuer(id string) (createdBy string, ok bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	sub, exists := s.subscriptions[id]
	if !exists || time.Now().After(sub.ExpireAt) || sub.AccessCount >= sub.MaxAccess {
		return "", false
	}
	return sub.CreatedBy, true
}

// Get retrieves a temporary subscription by ID and increments access count
func (s *TempSubscriptionStore) Get(id string) (*TempSubscription, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	sub, exists := s.subscriptions[id]
	if !exists {
		return nil, errors.New("subscription not found")
	}

	// Check if expired
	if time.Now().After(sub.ExpireAt) {
		delete(s.subscriptions, id)
		return nil, errors.New("subscription expired")
	}

	// Check if max access reached
	if sub.AccessCount >= sub.MaxAccess {
		delete(s.subscriptions, id)
		return nil, errors.New("subscription access limit reached")
	}

	// Increment access count
	sub.AccessCount++

	// If this was the last allowed access, delete it
	if sub.AccessCount >= sub.MaxAccess {
		delete(s.subscriptions, id)
	}

	return sub, nil
}

// cleanupLocked removes expired subscriptions (must be called with lock held)
func (s *TempSubscriptionStore) cleanupLocked() {
	now := time.Now()
	for id, sub := range s.subscriptions {
		if now.After(sub.ExpireAt) || sub.AccessCount >= sub.MaxAccess {
			delete(s.subscriptions, id)
		}
	}
}

// TempSubscriptionHandler handles temporary subscription requests
type TempSubscriptionHandler struct{}

// NewTempSubscriptionHandler creates a new handler for temporary subscriptions
func NewTempSubscriptionHandler() http.Handler {
	return &TempSubscriptionHandler{}
}

func (h *TempSubscriptionHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodPost:
		h.handleCreate(w, r)
	default:
		writeError(w, http.StatusMethodNotAllowed, errors.New("method not allowed"))
	}
}

// CreateTempSubRequest represents the request to create a temporary subscription
type CreateTempSubRequest struct {
	Proxies       []any `json:"proxies"`
	MaxAccess     int   `json:"max_access"`
	ExpireSeconds int   `json:"expire_seconds"`
}

// CreateTempSubResponse represents the response after creating a temporary subscription
type CreateTempSubResponse struct {
	ID        string    `json:"id"`
	URL       string    `json:"url"`
	MaxAccess int       `json:"max_access"`
	ExpireAt  time.Time `json:"expire_at"`
}

func (h *TempSubscriptionHandler) handleCreate(w http.ResponseWriter, r *http.Request) {
	var req CreateTempSubRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, errors.New("invalid request body"))
		return
	}

	if len(req.Proxies) == 0 {
		writeError(w, http.StatusBadRequest, errors.New("proxies cannot be empty"))
		return
	}

	// Set defaults
	if req.MaxAccess <= 0 {
		req.MaxAccess = 1
	}
	if req.ExpireSeconds <= 0 {
		req.ExpireSeconds = 60
	}

	// Limit max values for security
	if req.MaxAccess > 100 {
		req.MaxAccess = 100
	}
	if req.ExpireSeconds > 3600 {
		req.ExpireSeconds = 3600 // Max 1 hour
	}

	sub := tempSubStore.CreateFor(auth.UsernameFromContext(r.Context()), req.Proxies, req.MaxAccess, req.ExpireSeconds)

	resp := CreateTempSubResponse{
		ID:        sub.ID,
		URL:       "/t/" + sub.ID,
		MaxAccess: sub.MaxAccess,
		ExpireAt:  sub.ExpireAt,
	}

	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(resp)
}

// TempSubscriptionAccessHandler handles access to temporary subscriptions
type TempSubscriptionAccessHandler struct {
	repo *storage.TrafficRepository // 查签发人的订阅获取开关;nil = 不查
}

// NewTempSubscriptionAccessHandler creates a handler for accessing temporary subscriptions
func NewTempSubscriptionAccessHandler(repo *storage.TrafficRepository) http.Handler {
	return &TempSubscriptionAccessHandler{repo: repo}
}

func (h *TempSubscriptionAccessHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.NotFound(w, r)
		return
	}

	// 可选 UA 拦截（放在 Get 之前，避免拒绝请求消耗 max_access）
	if rejectBlockedSubscriptionUA(w, r) {
		return
	}

	// Extract ID from URL path: /t/{id}
	path := strings.TrimPrefix(r.URL.Path, "/t/")
	id := strings.TrimSuffix(path, "/")

	if id == "" || len(id) != 8 {
		http.NotFound(w, r)
		return
	}

	// 签发人关了订阅获取就拒(见 subscription_fetch.go)。放在 Get 之前:Get 会计一次访问,
	// 拒掉的请求不该把一次性链接耗掉。
	if createdBy, ok := tempSubStore.Issuer(id); ok && createdBy != "" {
		if rejectSubscriptionFetchDisabled(w, r, h.repo, createdBy) {
			return
		}
	}

	sub, err := tempSubStore.Get(id)
	if err != nil {
		http.NotFound(w, r)
		return
	}

	clientType := resolveClientType(r)
	if clientType == "clash" || clientType == "clashmeta" {
		h.serveClashYAML(w, sub)
		return
	}
	h.serveSingboxJSON(w, sub)
}

func (h *TempSubscriptionAccessHandler) serveSingboxJSON(w http.ResponseWriter, sub *TempSubscription) {
	nodes := make([]singboxNodeInput, 0, len(sub.Proxies))
	for _, proxy := range sub.Proxies {
		proxyMap, ok := proxy.(map[string]any)
		if !ok || len(proxyMap) == 0 {
			continue
		}

		isSingbox := singbox.LooksLikeSingboxConfig(proxyMap)
		sbMap, kind, err := singbox.ConvertClashProxyToSingbox(proxyMap)
		if err != nil {
			continue
		}
		if !isSingbox {
			if dp, _ := proxyMap["dialer-proxy"].(string); dp != "" {
				if _, hasDetour := sbMap["detour"]; !hasDetour {
					sbMap["detour"] = dp
				}
			}
		}
		tag, _ := sbMap["tag"].(string)
		tag = strings.TrimSpace(tag)
		if tag == "" {
			continue
		}
		nodes = append(nodes, singboxNodeInput{
			Tag:          tag,
			ResourceKind: kind,
			Data:         sbMap,
			Selectable:   true,
		})
	}

	sbConfig, err := buildSingboxConfigFromNodes(nodes, nil)
	if err != nil {
		writeError(w, http.StatusInternalServerError, errors.New("failed to generate subscription"))
		return
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(sbConfig)
}

func (h *TempSubscriptionAccessHandler) serveClashYAML(w http.ResponseWriter, sub *TempSubscription) {
	// Build YAML with ordered proxy properties using yaml.Node
	rootNode := &yaml.Node{
		Kind: yaml.MappingNode,
	}

	// Add "proxies" key
	proxiesKeyNode := &yaml.Node{Kind: yaml.ScalarNode, Value: "proxies"}
	proxiesListNode := &yaml.Node{Kind: yaml.SequenceNode}

	for _, proxy := range sub.Proxies {
		proxyMap, ok := proxy.(map[string]any)
		if !ok || len(proxyMap) == 0 {
			continue
		}
		clashMap := proxyMap
		if singbox.LooksLikeSingboxConfig(proxyMap) {
			converted, err := singbox.ConvertSingboxToClashProxy(proxyMap)
			if err != nil {
				continue
			}
			clashMap = converted
		}
		proxiesListNode.Content = append(proxiesListNode.Content, util.ReorderProxyFieldsToNode(clashMap))
	}

	if len(proxiesListNode.Content) == 0 {
		writeError(w, http.StatusInternalServerError, errors.New("failed to generate subscription"))
		return
	}

	rootNode.Content = append(rootNode.Content, proxiesKeyNode, proxiesListNode)

	yamlData, err := MarshalYAMLWithIndent(rootNode)
	if err != nil {
		writeError(w, http.StatusInternalServerError, errors.New("failed to generate subscription"))
		return
	}

	// Fix emoji escape sequences in YAML output
	result := RemoveUnicodeEscapeQuotes(string(yamlData))
	result = string(unpinPublicCACertsInClashYAML([]byte(result))) // 正规 CA 证书节点不钉证书

	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(result))
}
