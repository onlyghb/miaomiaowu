package handler

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"mime"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"miaomiaowu/internal/storage"
)

// 名字里带 ; , = + 空格、中文和 emoji:以前 url.PathEscape 不转义 ; , = +,客户端解析头时会截断名字。
const subNameHeaderTestName = "🇭🇰 我的订阅; v2,a=b+c"

// mihomoPartyFilename 照抄 mihomo Party 解析 content-disposition 的写法:
// 取 `filename*=...”` 之后的全部内容再 decodeURIComponent。
var mihomoPartyFilenameRE = regexp.MustCompile(`filename\*=.*''`)

func mihomoPartyFilename(t *testing.T, header string) string {
	t.Helper()
	parts := mihomoPartyFilenameRE.Split(header, 2)
	if len(parts) != 2 {
		t.Fatalf("content-disposition 里没有 filename*: %q", header)
	}
	name, err := url.PathUnescape(parts[1])
	if err != nil {
		t.Fatalf("filename* 解码失败: %v", err)
	}
	return name
}

func assertSubscriptionNameHeaders(t *testing.T, w *httptest.ResponseRecorder, wantDisposition bool) {
	t.Helper()
	title := w.Header().Get("profile-title")
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(title, "base64:"))
	if !strings.HasPrefix(title, "base64:") || err != nil || string(raw) != subNameHeaderTestName {
		t.Errorf("profile-title 应是订阅名的 base64,实际 %q(解出 %q)", title, raw)
	}

	cd := w.Header().Get("content-disposition")
	if !wantDisposition {
		if cd != "" {
			t.Errorf("浏览器访问不该带 content-disposition(会变成下载),实际 %q", cd)
		}
		return
	}
	_, params, err := mime.ParseMediaType(cd)
	if err != nil || params["filename"] != subNameHeaderTestName {
		t.Errorf("标准解析 content-disposition 得到 %q(err=%v),原始头 %q", params["filename"], err, cd)
	}
	if got := mihomoPartyFilename(t, cd); got != subNameHeaderTestName {
		t.Errorf("按 mihomo Party 的方式解析得到 %q", got)
	}
}

// 真的走一遍短链接:不同客户端都要在响应头里拿到网页上的订阅名;
// 同时确认「自动识别」给 sing-box 客户端的是能直接用的完整配置。
func TestSubscriptionNameHeadersAndAutoFormat(t *testing.T) {
	dir := t.TempDir()
	repo, err := storage.NewTrafficRepository(filepath.Join(dir, "subname.db"))
	if err != nil {
		t.Fatalf("建库: %v", err)
	}
	t.Cleanup(func() { _ = repo.Close() })
	ctx := context.Background()
	if err := repo.CreateUser(ctx, "alice", "a@t.local", "alice", "h", storage.RoleUser, ""); err != nil {
		t.Fatalf("建用户: %v", err)
	}
	baseDir := filepath.Join(dir, "subscribes")
	if err := os.MkdirAll(baseDir, 0o755); err != nil {
		t.Fatal(err)
	}
	rawYAML := "proxies:\n  - {name: HK, type: ss, server: 9.9.9.9, port: 443, cipher: aes-128-gcm, password: p}\n" +
		"proxy-groups:\n  - {name: PROXY, type: select, proxies: [HK]}\nrules:\n  - MATCH,PROXY\n"
	if err := os.WriteFile(filepath.Join(baseDir, "alice.yaml"), []byte(rawYAML), 0o644); err != nil {
		t.Fatal(err)
	}
	sf, err := repo.CreateSubscribeFile(ctx, storage.SubscribeFile{
		Name: subNameHeaderTestName, Type: storage.SubscribeTypeCreate, Filename: "alice.yaml",
	})
	if err != nil {
		t.Fatalf("建订阅文件: %v", err)
	}
	if err := repo.SetUserSubscriptions(ctx, "alice", []int64{sf.ID}); err != nil {
		t.Fatalf("分配订阅: %v", err)
	}
	if _, err := repo.GetOrCreateUserToken(ctx, "alice"); err != nil { // 用户短码随 token 一起生成
		t.Fatal(err)
	}
	userCode, err := repo.GetEffectiveUserShortCode(ctx, "alice")
	if err != nil || userCode == "" {
		t.Fatalf("用户短码: %q %v", userCode, err)
	}
	shortLink := NewShortLinkHandler(repo, NewSubscriptionHandlerConcrete(repo, baseDir))

	fetch := func(query, ua string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest("GET", "/"+sf.FileShortCode+userCode+query, nil)
		r.Header.Set("User-Agent", ua)
		w := httptest.NewRecorder()
		if !shortLink.TryServe(w, r) {
			t.Fatal("短链接没有被处理")
		}
		if w.Code != 200 {
			t.Fatalf("获取订阅 %s (%s): %d %s", query, ua, w.Code, w.Body.String())
		}
		return w
	}

	t.Run("sing-box", func(t *testing.T) {
		w := fetch("?t=auto", "SFA/1.12.0 (34; sing-box 1.12.0)")
		var cfg map[string]json.RawMessage
		if err := json.Unmarshal(w.Body.Bytes(), &cfg); err != nil {
			t.Fatalf("sing-box 客户端应拿到 JSON: %v\n%s", err, w.Body.String())
		}
		for _, key := range []string{"inbounds", "outbounds", "route", "dns"} {
			if _, ok := cfg[key]; !ok {
				t.Errorf("sing-box 配置缺 %s,导入后跑不起来", key)
			}
		}
		assertSubscriptionNameHeaders(t, w, true)
	})

	t.Run("clash", func(t *testing.T) {
		for _, query := range []string{"?t=auto", "?t=clash"} {
			w := fetch(query, "ClashVerge/v2.2.0")
			if !strings.Contains(w.Body.String(), "proxies:") || !strings.Contains(w.Body.String(), "PROXY") {
				t.Errorf("%s: clash 应拿到 Clash YAML 配置:\n%s", query, w.Body.String())
			}
			assertSubscriptionNameHeaders(t, w, true)
		}
	})

	t.Run("shadowrocket", func(t *testing.T) {
		for _, query := range []string{"?t=auto", "?t=shadowrocket"} {
			w := fetch(query, "Shadowrocket/2199 CFNetwork/1496.0.7")
			if !strings.Contains(w.Body.String(), "HK") || strings.Contains(w.Body.String(), "[General]") {
				t.Errorf("%s: shadowrocket 应拿到节点列表:\n%s", query, w.Body.String())
			}
			assertSubscriptionNameHeaders(t, w, true)
		}
	})

	t.Run("v2ray", func(t *testing.T) {
		for _, query := range []string{"?t=auto", "?t=v2ray"} {
			w := fetch(query, "v2rayNG/1.8.19")
			if strings.TrimSpace(w.Body.String()) == "" {
				t.Errorf("%s: v2ray 应拿到非空订阅内容", query)
			}
			assertSubscriptionNameHeaders(t, w, true)
		}
	})

	t.Run("browser", func(t *testing.T) {
		w := fetch("?t=auto", "Mozilla/5.0 (Macintosh) Safari/605.1.15")
		assertSubscriptionNameHeaders(t, w, false)
	})
}

func TestEncodeRFC5987(t *testing.T) {
	if got := encodeRFC5987("a-b_c.d~e f;g"); got != "a-b_c.d~e%20f%3Bg" {
		t.Errorf("encodeRFC5987 = %q", got)
	}
}
