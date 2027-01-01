package web

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func getManifest(t *testing.T) (map[string]any, *httptest.ResponseRecorder) {
	t.Helper()
	rec := httptest.NewRecorder()
	Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/manifest.webmanifest", nil))
	if rec.Code != 200 {
		t.Fatalf("GET /manifest.webmanifest status=%d", rec.Code)
	}
	var m map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &m); err != nil {
		t.Fatalf("manifest 不是合法 JSON: %v\n%s", err, rec.Body.String())
	}
	return m, rec
}

func TestManifestDefaultsAndHeaders(t *testing.T) {
	m, rec := getManifest(t)

	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/manifest+json") {
		t.Fatalf("Content-Type=%q", ct)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-cache" {
		t.Fatalf("Cache-Control=%q", cc)
	}
	if m["name"] != "Panda's House" || m["short_name"] != "Panda's House" {
		t.Fatalf("name=%v short_name=%v", m["name"], m["short_name"])
	}
	for k, want := range map[string]string{
		"start_url":        "/",
		"scope":            "/",
		"display":          "standalone",
		"theme_color":      "#F5F4EF",
		"background_color": "#F5F4EF",
	} {
		if m[k] != want {
			t.Fatalf("%s=%v want %s", k, m[k], want)
		}
	}
	icons, _ := m["icons"].([]any)
	wantIcons := []map[string]string{
		{"src": "/images/pwa-192x192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
		{"src": "/images/pwa-512x512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
		{"src": "/images/pwa-maskable-512x512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
	}
	if len(icons) != len(wantIcons) {
		t.Fatalf("内置图标应为 %d 张,得到 %v", len(wantIcons), m["icons"])
	}
	for i, want := range wantIcons {
		got, _ := icons[i].(map[string]any)
		for k, v := range want {
			if got[k] != v {
				t.Fatalf("icons[%d][%q]=%v want %q", i, k, got[k], v)
			}
		}
	}
}

func serveIndexBody(t *testing.T) string {
	t.Helper()
	rec := httptest.NewRecorder()
	Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/", nil))
	if rec.Code != 200 {
		t.Fatalf("GET / status=%d", rec.Code)
	}
	return rec.Body.String()
}

// 首屏里的 PWA 开关占位符随 SetPWAEnabled 变化。
func TestIndexInjectsPWAPlaceholder(t *testing.T) {
	initOnce.Do(initialize)
	apprMu.Lock()
	saved := indexBytes
	indexBytes = []byte(`<meta name="mmw-pwa" content="__MMW_PWA_ENABLED__">`)
	rebuildServedIndexLocked()
	apprMu.Unlock()
	defer func() {
		apprMu.Lock()
		indexBytes = saved
		rebuildServedIndexLocked()
		apprMu.Unlock()
		SetPWAEnabled(true)
	}()

	SetPWAEnabled(true)
	if got := serveIndexBody(t); !strings.Contains(got, `name="mmw-pwa" content="true"`) {
		t.Fatalf("默认应为 true:\n%s", got)
	}
	SetPWAEnabled(false)
	if got := serveIndexBody(t); !strings.Contains(got, `name="mmw-pwa" content="false"`) {
		t.Fatalf("关掉后应为 false:\n%s", got)
	}
}

// swVersion 返回本次构建的 SW 指纹(覆盖 index.html 与 images/、fonts/ 下的静态资源)。
func swVersion() string {
	initOnce.Do(initialize)
	apprMu.RLock()
	version := currentSWVersion
	apprMu.RUnlock()
	return version
}

func withStaticFS(t *testing.T, files fstest.MapFS) {
	t.Helper()
	initOnce.Do(initialize)
	apprMu.Lock()
	savedFS := staticFS
	savedVersion := currentSWVersion
	staticFS = files
	currentSWVersion = computeSWVersion(staticFS, indexBytes)
	apprMu.Unlock()
	t.Cleanup(func() {
		apprMu.Lock()
		staticFS = savedFS
		currentSWVersion = savedVersion
		apprMu.Unlock()
	})
}

func TestServiceWorkerHeadersAndVersion(t *testing.T) {
	withStaticFS(t, fstest.MapFS{
		"sw.js": {Data: []byte(`const VERSION = '__MMW_SW_VERSION__'`)},
	})
	SetPWAEnabled(true)

	rec := httptest.NewRecorder()
	Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/sw.js", nil))
	if rec.Code != 200 {
		t.Fatalf("status=%d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/javascript") {
		t.Fatalf("Content-Type=%q", ct)
	}
	if cc := rec.Header().Get("Cache-Control"); cc != "no-cache" {
		t.Fatalf("Cache-Control=%q", cc)
	}
	if v := rec.Header().Get("Service-Worker-Allowed"); v != "/" {
		t.Fatalf("Service-Worker-Allowed=%q", v)
	}
	body := rec.Body.String()
	if strings.Contains(body, swVersionPlaceholder) || !strings.Contains(body, swVersion()) {
		t.Fatalf("版本占位符没替换: %s", body)
	}
}

// 关掉 PWA 后 /sw.js 改发自我注销脚本:已装上的 SW 下次检查更新就把自己和缓存一起删掉。
func TestServiceWorkerKillSwitchWhenDisabled(t *testing.T) {
	withStaticFS(t, fstest.MapFS{"sw.js": {Data: []byte(`self.addEventListener('fetch', () => {})`)}})
	SetPWAEnabled(false)
	defer SetPWAEnabled(true)

	rec := httptest.NewRecorder()
	Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/sw.js", nil))
	body := rec.Body.String()
	if rec.Code != 200 || !strings.Contains(body, "unregister()") || strings.Contains(body, "'fetch'") {
		t.Fatalf("status=%d body=%s", rec.Code, body)
	}
	if rec.Header().Get("Cache-Control") != "no-cache" {
		t.Fatal("自我注销脚本同样不能被缓存")
	}
}

// dist 里没有 sw.js(没跑过前端构建)时必须 404,不能被 SPA 兜底成 index.html ——
// 那会让浏览器把 HTML 当脚本注册,反复失败。
func TestServiceWorkerMissingIs404(t *testing.T) {
	withStaticFS(t, fstest.MapFS{"index.html": {Data: []byte("<html></html>")}})
	SetPWAEnabled(true)
	rec := httptest.NewRecorder()
	Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/sw.js", nil))
	if rec.Code != 404 {
		t.Fatalf("status=%d", rec.Code)
	}
}

func fetchSWBody(t *testing.T) string {
	t.Helper()
	rec := httptest.NewRecorder()
	Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/sw.js", nil))
	if rec.Code != 200 {
		t.Fatalf("GET /sw.js status=%d", rec.Code)
	}
	return rec.Body.String()
}

// 更新 public/images/ 或 public/fonts/ 下的未哈希静态资源时,即使 index.html 没变,
// swVersion() 和 /sw.js 中注入的版本号也必须随之变化,从而失效旧缓存。
func TestServiceWorkerVersionChangesOnStaticAssetUpdate(t *testing.T) {
	SetPWAEnabled(true)
	const swTemplate = `const VERSION = '__MMW_SW_VERSION__'`

	withStaticFS(t, fstest.MapFS{
		"sw.js":                    {Data: []byte(swTemplate)},
		"images/admin-avatar.webp": {Data: []byte("avatar-v1")},
		"fonts/ui.woff2":           {Data: []byte("font-v1")},
	})
	v1 := swVersion()
	body1 := fetchSWBody(t)
	if !strings.Contains(body1, v1) {
		t.Fatalf("/sw.js 未包含 v1=%q: %s", v1, body1)
	}

	// 相同文件集合应生成完全一致的确定性指纹。
	withStaticFS(t, fstest.MapFS{
		"sw.js":                    {Data: []byte(swTemplate)},
		"images/admin-avatar.webp": {Data: []byte("avatar-v1")},
		"fonts/ui.woff2":           {Data: []byte("font-v1")},
	})
	if got := swVersion(); got != v1 {
		t.Fatalf("相同静态资源指纹不稳定: got=%q want=%q", got, v1)
	}

	// 修改 images/admin-avatar.webp 内容必须改变 swVersion() 和 /sw.js 响应。
	withStaticFS(t, fstest.MapFS{
		"sw.js":                    {Data: []byte(swTemplate)},
		"images/admin-avatar.webp": {Data: []byte("avatar-v2")},
		"fonts/ui.woff2":           {Data: []byte("font-v1")},
	})
	v2 := swVersion()
	body2 := fetchSWBody(t)
	if v2 == v1 {
		t.Fatalf("修改 images/admin-avatar.webp 后 swVersion 未变化: %q", v2)
	}
	if !strings.Contains(body2, v2) || body2 == body1 {
		t.Fatalf("/sw.js 未更新版本号: v1=%q v2=%q body=%s", v1, v2, body2)
	}

	// 修改 fonts/ 下的文件同样应改变 swVersion()。
	withStaticFS(t, fstest.MapFS{
		"sw.js":                    {Data: []byte(swTemplate)},
		"images/admin-avatar.webp": {Data: []byte("avatar-v2")},
		"fonts/ui.woff2":           {Data: []byte("font-v2")},
	})
	v3 := swVersion()
	body3 := fetchSWBody(t)
	if v3 == v2 {
		t.Fatalf("修改 fonts/ui.woff2 后 swVersion 未变化: %q", v3)
	}
	if !strings.Contains(body3, v3) || body3 == body2 {
		t.Fatalf("/sw.js 未随字体更新版本号: v2=%q v3=%q body=%s", v2, v3, body3)
	}

	// 仅改变文件路径(内容相同)也应改变 swVersion()。
	withStaticFS(t, fstest.MapFS{
		"sw.js":                  {Data: []byte(swTemplate)},
		"images/user-avatar.png": {Data: []byte("avatar-v2")},
		"fonts/ui.woff2":         {Data: []byte("font-v2")},
	})
	v4 := swVersion()
	if v4 == v3 {
		t.Fatalf("修改 images/ 下文件路径后 swVersion 未变化: %q", v4)
	}
}
