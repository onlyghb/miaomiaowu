package proxygroups

import (
	_ "embed"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

//go:embed default_proxy_groups.json
var embeddedProxyGroups []byte

const (
	// DefaultSourceURL 默认配置标识（仅在手动指定远程地址或环境变量时发外网请求）
	DefaultSourceURL = "embedded"
)

var (
	ErrInvalidConfig  = errors.New("proxy groups config is invalid")
	ErrDownloadFailed = errors.New("proxy groups config download failed")
)

// 注:代理组配置源为管理员配置(且默认使用内置配置),允许管理员显式指定 LAN/自建源,故用普通客户端。
var httpClient = &http.Client{
	Timeout: 30 * time.Second,
}

// ResolveSourceURL 解析配置源地址
// 优先级: 传入参数 > 环境变量 > 内置配置 (embedded)
func ResolveSourceURL(overrideURL string) string {
	if trimmed := strings.TrimSpace(overrideURL); trimmed != "" {
		return trimmed
	}

	if env := strings.TrimSpace(os.Getenv("PROXY_GROUPS_SOURCE_URL")); env != "" {
		return env
	}

	return DefaultSourceURL
}

// FetchConfig 加载并验证代理组配置。
// 未配置自定义远程地址时直接从内嵌 JSON 读取，不向第三方服务器发起启动请求。
func FetchConfig(overrideURL string) ([]byte, string, error) {
	resolvedURL := ResolveSourceURL(overrideURL)

	var (
		data []byte
		err  error
	)
	if resolvedURL == DefaultSourceURL {
		data = embeddedProxyGroups
	} else {
		data, err = downloadConfig(resolvedURL)
		if err != nil {
			return nil, resolvedURL, err
		}
	}

	// 规范化并验证配置有效性
	normalized, err := NormalizeConfig(data)
	if err != nil {
		return nil, resolvedURL, err
	}

	return normalized, resolvedURL, nil
}

// downloadConfig 从远程地址下载配置
func downloadConfig(sourceURL string) ([]byte, error) {
	resp, err := httpClient.Get(sourceURL)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrDownloadFailed, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%w: unexpected status %d from %s", ErrDownloadFailed, resp.StatusCode, sourceURL)
	}

	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrDownloadFailed, err)
	}

	return data, nil
}
