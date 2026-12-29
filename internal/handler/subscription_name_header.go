package handler

import (
	"encoding/base64"
	"net/http"
	"strings"
)

// setSubscriptionNameHeaders 让客户端导入订阅后显示网页上设置的订阅名,而不是域名或短码。
//
//   - content-disposition 的 filename*(RFC 5987,UTF-8 百分号编码):Clash Verge Rev、mihomo Party、
//     FlClash、Stash 等用它当配置名。filename* 必须是最后一个参数 —— mihomo Party 用正则取
//     `filename*=...”` 之后的全部内容当名字,后面再跟别的参数会混进名字里。
//     浏览器打开时不加,否则会变成下载文件。
//   - profile-title(带 base64: 前缀,中文 / emoji 经过代理也不会被改坏):Hiddify、Happ、v2RayTun 等读它,
//     且优先于 content-disposition。
func setSubscriptionNameHeaders(w http.ResponseWriter, r *http.Request, name string) {
	name = strings.TrimSpace(name)
	if name == "" {
		return
	}
	w.Header().Set("profile-title", "base64:"+base64.StdEncoding.EncodeToString([]byte(name)))
	if !isBrowserUserAgent(r.Header.Get("User-Agent")) {
		w.Header().Set("content-disposition", "attachment; filename*=UTF-8''"+encodeRFC5987(name))
	}
}

func isBrowserUserAgent(ua string) bool {
	return strings.Contains(ua, "Mozilla") || strings.Contains(ua, "Chrome") ||
		strings.Contains(ua, "Safari") || strings.Contains(ua, "Edge")
}

// encodeRFC5987 只保留 RFC 3986 的非保留字符,其余一律百分号编码。
// 以前用 url.PathEscape,它不转义 ; , = + 等,名字里带这些字符时客户端解析头会截断或把 + 解成空格。
func encodeRFC5987(s string) string {
	const hex = "0123456789ABCDEF"
	var b strings.Builder
	b.Grow(len(s) * 3)
	for i := 0; i < len(s); i++ {
		c := s[i]
		if ('a' <= c && c <= 'z') || ('A' <= c && c <= 'Z') || ('0' <= c && c <= '9') ||
			c == '-' || c == '.' || c == '_' || c == '~' {
			b.WriteByte(c)
			continue
		}
		b.WriteByte('%')
		b.WriteByte(hex[c>>4])
		b.WriteByte(hex[c&0x0F])
	}
	return b.String()
}
