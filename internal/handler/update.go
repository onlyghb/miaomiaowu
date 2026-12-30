package handler

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"syscall"
	"time"

	"miaomiaowu/internal/logger"
	"miaomiaowu/internal/version"
)

const (
	checksumAssetName = "checksums.txt"
	maxChecksumBytes  = 1 << 20 // 1 MiB
)

var (
	githubAPIBaseURL        = "https://api.github.com"
	updateHTTPTransport     http.RoundTripper
	replaceBinaryFunc       = replaceBinary
	restartSelfFunc         = restartSelf
	getUpdateTargetPathFunc = getUpdateTargetPath
	backupBinaryFunc        = backupBinary

	hexSHARegex      = regexp.MustCompile(`^[0-9a-fA-F]{7,40}$`)
	bodyCommitRegex  = regexp.MustCompile("(?i)commit\\s*:\\s*`?([0-9a-f]{7,40})`?")
	nameCommitRegex  = regexp.MustCompile(`\(([0-9a-fA-F]{7,40})\)`)
	semverTagRegex   = regexp.MustCompile(`^v?\d+(\.\d+)*$`)
	sha256Hex64Regex = regexp.MustCompile(`^[0-9a-fA-F]{64}$`)
)

// VersionInfo contains lightweight build metadata for non-admin display.
type VersionInfo struct {
	CurrentVersion   string `json:"current_version"`
	CurrentCommit    string `json:"current_commit,omitempty"`
	CurrentBuildTime string `json:"current_build_time,omitempty"`
	UpdateRepo       string `json:"update_repo"`
	UpdateChannel    string `json:"update_channel,omitempty"`
	ReleaseURL       string `json:"release_url"`
}

// UpdateInfo contains version update information.
type UpdateInfo struct {
	CurrentVersion    string `json:"current_version"`
	CurrentCommit     string `json:"current_commit,omitempty"`
	CurrentBuildTime  string `json:"current_build_time,omitempty"`
	LatestVersion     string `json:"latest_version"`
	LatestCommit      string `json:"latest_commit,omitempty"`
	LatestTag         string `json:"latest_tag,omitempty"`
	UpdateRepo        string `json:"update_repo"`
	UpdateChannel     string `json:"update_channel,omitempty"`
	HasUpdate         bool   `json:"has_update"`
	ReleaseURL        string `json:"release_url"`
	DownloadURL       string `json:"download_url"`
	ChecksumURL       string `json:"checksum_url,omitempty"`
	ChecksumAvailable bool   `json:"checksum_available"`
	ReleaseNotes      string `json:"release_notes"`
}

// UpdateProgress represents the progress of an update operation.
type UpdateProgress struct {
	Step     string `json:"step"`     // checking, downloading, verifying, backing_up, replacing, restarting, done, error
	Progress int    `json:"progress"` // 0-100 for downloading step
	Message  string `json:"message"`
}

// GitHubRelease represents the GitHub API response for a release.
type GitHubRelease struct {
	TagName         string `json:"tag_name"`
	Name            string `json:"name"`
	TargetCommitish string `json:"target_commitish"`
	HTMLURL         string `json:"html_url"`
	Body            string `json:"body"`
	Assets          []struct {
		Name               string `json:"name"`
		BrowserDownloadURL string `json:"browser_download_url"`
	} `json:"assets"`
}

func newUpdateHTTPClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout:   timeout,
		Transport: updateHTTPTransport,
	}
}

func currentBinaryAssetName() string {
	name := fmt.Sprintf("mmw-%s-%s", runtime.GOOS, runtime.GOARCH)
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	return name
}

func getUpdateProxyURL() string {
	return strings.TrimSpace(os.Getenv("MMW_UPDATE_PROXY"))
}

// NewVersionHandler returns a lightweight handler exposing running build metadata
// without making outbound GitHub API requests.
func NewVersionHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeUpdateError(w, http.StatusMethodNotAllowed, errors.New("only GET is supported"))
			return
		}

		repo := version.EffectiveUpdateRepo()
		info := VersionInfo{
			CurrentVersion:   version.Version,
			CurrentCommit:    version.Commit,
			CurrentBuildTime: version.BuildTime,
			UpdateRepo:       repo,
			UpdateChannel:    version.EffectiveUpdateChannel(),
			ReleaseURL:       fmt.Sprintf("https://github.com/%s/releases", repo),
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(info)
	})
}

// NewUpdateCheckHandler returns a handler that checks for updates.
func NewUpdateCheckHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeUpdateError(w, http.StatusMethodNotAllowed, errors.New("only GET is supported"))
			return
		}

		info, err := checkLatestVersion()
		if err != nil {
			writeUpdateError(w, http.StatusBadGateway, fmt.Errorf("检查更新失败: %w", err))
			return
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(info)
	})
}

// NewUpdateApplyHandler returns a handler that applies updates.
func NewUpdateApplyHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeUpdateError(w, http.StatusMethodNotAllowed, errors.New("only POST is supported"))
			return
		}

		// 1. Get latest version info
		info, err := checkLatestVersion()
		if err != nil {
			writeUpdateError(w, http.StatusInternalServerError, fmt.Errorf("检查更新失败: %w", err))
			return
		}

		if !info.HasUpdate {
			writeUpdateError(w, http.StatusBadRequest, errors.New("已是最新版本"))
			return
		}

		if info.DownloadURL == "" {
			writeUpdateError(w, http.StatusInternalServerError, errors.New("未找到适合当前系统的下载链接"))
			return
		}

		if info.ChecksumURL == "" {
			writeUpdateError(w, http.StatusInternalServerError, errors.New("发布中缺少 checksums.txt，无法校验文件完整性，已中止更新"))
			return
		}

		// 2. Download new binary to temp file
		logger.Info("[系统更新] 开始下载更新", "url", info.DownloadURL)
		tempFile, err := downloadBinary(info.DownloadURL)
		if err != nil {
			writeUpdateError(w, http.StatusInternalServerError, fmt.Errorf("下载失败: %w", err))
			return
		}
		defer os.Remove(tempFile)

		// 3. Download official checksums.txt and verify SHA-256 before touching the target binary
		logger.Info("[系统更新] 开始校验文件 SHA-256", "checksum_url", info.ChecksumURL)
		if err := downloadChecksumAndVerify(info.ChecksumURL, tempFile, currentBinaryAssetName()); err != nil {
			logger.Error("[系统更新] SHA-256 校验失败，已中止更新", "error", err)
			writeUpdateError(w, http.StatusInternalServerError, fmt.Errorf("校验失败: %w", err))
			return
		}

		// 4. Get target path for the binary
		targetPath, err := getUpdateTargetPathFunc()
		if err != nil {
			writeUpdateError(w, http.StatusInternalServerError, fmt.Errorf("获取程序路径失败: %w", err))
			return
		}

		// 5. Backup current version
		if err := backupBinaryFunc(targetPath); err != nil {
			logger.Warn("[系统更新] 备份当前版本失败（非致命错误）", "error", err)
		}

		// 6. Replace binary
		logger.Info("[系统更新] 正在替换二进制文件", "from", tempFile, "to", targetPath)
		if err := replaceBinaryFunc(tempFile, targetPath); err != nil {
			writeUpdateError(w, http.StatusInternalServerError, fmt.Errorf("替换失败: %w", err))
			return
		}

		// 7. Set execute permission
		if err := os.Chmod(targetPath, 0755); err != nil {
			writeUpdateError(w, http.StatusInternalServerError, fmt.Errorf("设置权限失败: %w", err))
			return
		}

		logger.Info("[系统更新] 更新成功，准备重启服务器")

		// 8. Return success response
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"status":  "success",
			"message": "更新完成，正在重启...",
		})

		// 9. Restart asynchronously (give client time to receive response)
		go func() {
			time.Sleep(500 * time.Millisecond)
			restartSelfFunc(targetPath)
		}()
	})
}

// NewUpdateApplySSEHandler returns a handler that applies updates with SSE progress.
func NewUpdateApplySSEHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Set SSE headers
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Connection", "keep-alive")
		w.Header().Set("X-Accel-Buffering", "no") // Disable nginx buffering

		flusher, ok := w.(http.Flusher)
		if !ok {
			http.Error(w, "SSE not supported", http.StatusInternalServerError)
			return
		}

		// Helper to send progress
		sendProgress := func(step string, progress int, message string) {
			p := UpdateProgress{Step: step, Progress: progress, Message: message}
			data, _ := json.Marshal(p)
			fmt.Fprintf(w, "data: %s\n\n", data)
			flusher.Flush()
		}

		// 1. Check version
		sendProgress("checking", 0, "正在检查版本信息...")

		info, err := checkLatestVersion()
		if err != nil {
			sendProgress("error", 0, fmt.Sprintf("检查更新失败: %v", err))
			return
		}

		if !info.HasUpdate {
			sendProgress("error", 0, "已是最新版本")
			return
		}

		if info.DownloadURL == "" {
			sendProgress("error", 0, "未找到适合当前系统的下载链接")
			return
		}

		if info.ChecksumURL == "" {
			sendProgress("error", 0, "发布中缺少 checksums.txt，无法校验文件完整性，已中止更新")
			return
		}

		// 2. Download with progress
		sendProgress("downloading", 0, "正在下载更新...")
		logger.Info("[系统更新] 开始下载更新", "url", info.DownloadURL)

		lastProgress := 0
		tempFile, err := downloadBinaryWithProgressAndRetry(info.DownloadURL, func(downloaded, total int64) {
			progress := int(downloaded * 100 / total)
			// Only send update every 5% to reduce traffic
			if progress >= lastProgress+5 || progress == 100 {
				lastProgress = progress
				sendProgress("downloading", progress, fmt.Sprintf("正在下载... %d%%", progress))
			}
		}, func(proxyURL string) {
			lastProgress = 0
			sendProgress("downloading", 0, "直接下载失败，正在使用配置的代理重试...")
		})
		if err != nil {
			sendProgress("error", 0, fmt.Sprintf("下载失败: %v", err))
			return
		}
		defer os.Remove(tempFile)

		// 3. Verify SHA-256 checksum against official checksums.txt
		sendProgress("verifying", 0, "正在校验文件 SHA-256...")
		logger.Info("[系统更新] 开始校验文件 SHA-256", "checksum_url", info.ChecksumURL)
		if err := downloadChecksumAndVerify(info.ChecksumURL, tempFile, currentBinaryAssetName()); err != nil {
			logger.Error("[系统更新] SHA-256 校验失败，已中止更新", "error", err)
			sendProgress("error", 0, fmt.Sprintf("校验失败: %v", err))
			return
		}

		// 4. Get target path
		targetPath, err := getUpdateTargetPathFunc()
		if err != nil {
			sendProgress("error", 0, fmt.Sprintf("获取程序路径失败: %v", err))
			return
		}

		// 5. Backup current version (only for non-Docker)
		sendProgress("backing_up", 0, "正在备份当前版本...")
		if err := backupBinaryFunc(targetPath); err != nil {
			logger.Warn("[系统更新] 备份当前版本失败（非致命错误）", "error", err)
		}

		// 6. Replace binary
		sendProgress("replacing", 0, "正在替换文件...")
		logger.Info("[系统更新] 正在替换二进制文件", "from", tempFile, "to", targetPath)
		if err := replaceBinaryFunc(tempFile, targetPath); err != nil {
			sendProgress("error", 0, fmt.Sprintf("替换失败: %v", err))
			return
		}

		// 7. Set execute permission
		if err := os.Chmod(targetPath, 0755); err != nil {
			sendProgress("error", 0, fmt.Sprintf("设置权限失败: %v", err))
			return
		}

		// 8. Send restarting status
		sendProgress("restarting", 0, "更新完成，正在重启服务...")
		logger.Info("[系统更新] 更新成功，准备重启服务器")

		// 9. Send done status
		sendProgress("done", 100, "更新完成")

		// 10. Restart asynchronously (give client time to receive response)
		go func() {
			time.Sleep(500 * time.Millisecond)
			restartSelfFunc(targetPath)
		}()
	})
}

func releaseAPIURL(apiBase, repo, channel string) string {
	base := strings.TrimRight(apiBase, "/")
	if version.NormalizeUpdateChannel(channel) == version.UpdateChannelRolling {
		return fmt.Sprintf("%s/repos/%s/releases/tags/latest-main", base, repo)
	}
	return fmt.Sprintf("%s/repos/%s/releases/latest", base, repo)
}

// checkLatestVersion fetches the latest release info from the configured GitHub repository
// according to the active update channel (stable -> /releases/latest, rolling -> /releases/tags/latest-main).
func checkLatestVersion() (*UpdateInfo, error) {
	repo := version.EffectiveUpdateRepo()
	channel := version.EffectiveUpdateChannel()
	url := releaseAPIURL(githubAPIBaseURL, repo, channel)
	logger.Debug("[系统更新] 检查更新", "repo", repo, "channel", channel, "url", url)

	client := newUpdateHTTPClient(30 * time.Second)
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		logger.Error("[系统更新] 创建请求失败", "error", err)
		return nil, err
	}
	req.Header.Set("Accept", "application/vnd.github.v3+json")
	req.Header.Set("User-Agent", "miaomiaowu-updater")

	resp, err := client.Do(req)
	if err != nil {
		logger.Error("[系统更新] 请求GitHub API失败", "error", err)
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusNotFound {
		logger.Warn("[系统更新] 当前更新通道尚未发布版本", "repo", repo, "channel", channel)
		return &UpdateInfo{
			CurrentVersion:   version.Version,
			CurrentCommit:    version.Commit,
			CurrentBuildTime: version.BuildTime,
			LatestVersion:    version.Version,
			LatestCommit:     version.Commit,
			UpdateRepo:       repo,
			UpdateChannel:    channel,
			HasUpdate:        false,
			ReleaseURL:       fmt.Sprintf("https://github.com/%s/releases", repo),
		}, nil
	}

	if resp.StatusCode != http.StatusOK {
		logger.Error("[系统更新] GitHub API返回错误", "status", resp.StatusCode)
		return nil, fmt.Errorf("GitHub API 返回状态码: %d", resp.StatusCode)
	}

	var release GitHubRelease
	if err := json.NewDecoder(resp.Body).Decode(&release); err != nil {
		logger.Error("[系统更新] 解析GitHub响应失败", "error", err)
		return nil, fmt.Errorf("解析 GitHub 响应失败: %w", err)
	}
	logger.Debug("[系统更新] 获取到最新版本", "tag", release.TagName)

	// Select download URL and checksums.txt URL based on current OS/arch
	binaryName := currentBinaryAssetName()
	var downloadURL, checksumURL string
	for _, asset := range release.Assets {
		switch asset.Name {
		case binaryName:
			downloadURL = asset.BrowserDownloadURL
		case checksumAssetName:
			checksumURL = asset.BrowserDownloadURL
		}
	}

	latestCommit := extractReleaseCommit(release)
	latestVersion, hasUpdate := detectUpdate(version.Version, version.Commit, release.TagName, latestCommit)

	releaseURL := release.HTMLURL
	if releaseURL == "" {
		releaseURL = fmt.Sprintf("https://github.com/%s/releases", repo)
	}

	return &UpdateInfo{
		CurrentVersion:    version.Version,
		CurrentCommit:     version.Commit,
		CurrentBuildTime:  version.BuildTime,
		LatestVersion:     latestVersion,
		LatestCommit:      latestCommit,
		LatestTag:         release.TagName,
		UpdateRepo:        repo,
		UpdateChannel:     channel,
		HasUpdate:         hasUpdate,
		ReleaseURL:        releaseURL,
		DownloadURL:       downloadURL,
		ChecksumURL:       checksumURL,
		ChecksumAvailable: checksumURL != "",
		ReleaseNotes:      release.Body,
	}, nil
}

func extractReleaseCommit(release GitHubRelease) string {
	tc := strings.TrimSpace(release.TargetCommitish)
	if hexSHARegex.MatchString(tc) {
		return strings.ToLower(tc)
	}
	if m := bodyCommitRegex.FindStringSubmatch(release.Body); len(m) == 2 {
		return strings.ToLower(m[1])
	}
	if m := nameCommitRegex.FindStringSubmatch(release.Name); len(m) == 2 {
		return strings.ToLower(m[1])
	}
	return ""
}

func shortSHA(sha string) string {
	sha = strings.TrimSpace(sha)
	if len(sha) > 7 {
		return sha[:7]
	}
	return sha
}

func commitsMatch(a, b string) bool {
	a = strings.ToLower(strings.TrimSpace(a))
	b = strings.ToLower(strings.TrimSpace(b))
	if len(a) < 7 || len(b) < 7 {
		return false
	}
	return strings.HasPrefix(a, b) || strings.HasPrefix(b, a)
}

func isSemverTag(v string) bool {
	return semverTagRegex.MatchString(strings.TrimSpace(v))
}

func detectUpdate(currentVersion, currentCommit, latestTag, latestCommit string) (string, bool) {
	tag := strings.TrimSpace(latestTag)
	if isSemverTag(tag) {
		latestVersion := strings.TrimPrefix(tag, "v")
		if isSemverTag(currentVersion) {
			return latestVersion, compareVersions(currentVersion, latestVersion)
		}
		if currentCommit != "" && latestCommit != "" {
			return latestVersion, !commitsMatch(currentCommit, latestCommit)
		}
		return latestVersion, strings.TrimPrefix(strings.TrimSpace(currentVersion), "v") != latestVersion
	}

	// Rolling release (e.g., latest-main)
	if latestCommit != "" {
		shortLatest := shortSHA(latestCommit)
		latestVersion := fmt.Sprintf("main-%s", shortLatest)
		if currentCommit != "" {
			return latestVersion, !commitsMatch(currentCommit, latestCommit)
		}
		return latestVersion, !strings.HasSuffix(strings.ToLower(strings.TrimSpace(currentVersion)), "-"+strings.ToLower(shortLatest))
	}

	return tag, tag != "" && strings.TrimSpace(currentVersion) != tag
}

// compareVersions returns true if latest > current.
func compareVersions(current, latest string) bool {
	currentParts := parseVersion(current)
	latestParts := parseVersion(latest)

	for i := 0; i < len(latestParts) || i < len(currentParts); i++ {
		var cp, lp int
		if i < len(currentParts) {
			cp = currentParts[i]
		}
		if i < len(latestParts) {
			lp = latestParts[i]
		}

		if lp > cp {
			return true
		}
		if lp < cp {
			return false
		}
	}
	return false
}

// parseVersion splits version string into integer parts.
func parseVersion(v string) []int {
	v = strings.TrimPrefix(v, "v")
	parts := strings.Split(v, ".")
	result := make([]int, len(parts))
	for i, p := range parts {
		var num int
		fmt.Sscanf(p, "%d", &num)
		result[i] = num
	}
	return result
}

// downloadChecksumAndVerify fetches the official checksums.txt directly (never via proxy)
// and verifies the SHA-256 digest of filePath against the entry for assetName.
func downloadChecksumAndVerify(checksumURL, filePath, assetName string) error {
	if strings.TrimSpace(checksumURL) == "" {
		return errors.New("缺少 checksums.txt 下载地址")
	}

	client := newUpdateHTTPClient(30 * time.Second)
	req, err := http.NewRequest(http.MethodGet, checksumURL, nil)
	if err != nil {
		return fmt.Errorf("创建校验文件请求失败: %w", err)
	}
	req.Header.Set("User-Agent", "miaomiaowu-updater")

	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("下载 checksums.txt 失败: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("下载 checksums.txt 返回状态码: %d", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxChecksumBytes))
	if err != nil {
		return fmt.Errorf("读取 checksums.txt 失败: %w", err)
	}

	expectedHash, err := parseChecksumForAsset(string(body), assetName)
	if err != nil {
		return err
	}

	return verifyFileSHA256(filePath, expectedHash)
}

func parseChecksumForAsset(content, assetName string) (string, error) {
	for rawLine := range strings.SplitSeq(content, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		hash := strings.ToLower(fields[0])
		name := strings.TrimPrefix(fields[1], "*")
		name = strings.TrimPrefix(name, "./")
		if name == assetName || filepath.Base(name) == assetName {
			if !sha256Hex64Regex.MatchString(hash) {
				return "", fmt.Errorf("checksums.txt 中 %s 的 SHA-256 格式无效", assetName)
			}
			return hash, nil
		}
	}
	return "", fmt.Errorf("checksums.txt 中未找到 %s 的校验值", assetName)
}

func verifyFileSHA256(filePath, expectedHex string) error {
	f, err := os.Open(filePath)
	if err != nil {
		return fmt.Errorf("打开待校验文件失败: %w", err)
	}
	defer f.Close()

	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return fmt.Errorf("计算文件 SHA-256 失败: %w", err)
	}

	actualHex := strings.ToLower(hex.EncodeToString(h.Sum(nil)))
	expectedLower := strings.ToLower(strings.TrimSpace(expectedHex))
	if subtle.ConstantTimeCompare([]byte(actualHex), []byte(expectedLower)) != 1 {
		return fmt.Errorf("SHA-256 校验不匹配: 期望 %s, 实际 %s", expectedLower, actualHex)
	}
	return nil
}

// downloadBinary downloads the binary to a temp file.
func downloadBinary(url string) (string, error) {
	return downloadBinaryWithProgress(url, nil)
}

// downloadBinaryWithProgress downloads the binary to a temp file with progress callback.
func downloadBinaryWithProgress(url string, onProgress func(downloaded, total int64)) (string, error) {
	return downloadBinaryWithProgressAndRetry(url, onProgress, nil)
}

// downloadBinaryWithProgressAndRetry downloads the binary directly and only retries
// through an explicit opt-in proxy configured via MMW_UPDATE_PROXY.
func downloadBinaryWithProgressAndRetry(url string, onProgress func(downloaded, total int64), onRetry func(proxyURL string)) (string, error) {
	tempFile, err := downloadBinaryDirect(url, onProgress, 60*time.Second)
	if err == nil {
		return tempFile, nil
	}

	proxyBase := getUpdateProxyURL()
	if proxyBase == "" {
		return "", err
	}

	logger.Warn("[系统更新] 直接下载失败，尝试使用 MMW_UPDATE_PROXY 重试", "error", err)

	proxyURL := strings.TrimRight(proxyBase, "/") + "/" + url
	logger.Info("[系统更新] 使用配置的代理下载", "url", proxyURL)

	if onRetry != nil {
		onRetry(proxyURL)
	}

	tempFile, err = downloadBinaryDirect(proxyURL, onProgress, 5*time.Minute)
	if err != nil {
		return "", fmt.Errorf("代理下载也失败: %w", err)
	}

	return tempFile, nil
}

// downloadBinaryDirect downloads a binary directly without retry logic.
func downloadBinaryDirect(url string, onProgress func(downloaded, total int64), timeout time.Duration) (string, error) {
	client := newUpdateHTTPClient(timeout)
	resp, err := client.Get(url)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("下载返回状态码: %d", resp.StatusCode)
	}

	tempFile, err := os.CreateTemp("", "mmw-update-*")
	if err != nil {
		return "", err
	}

	totalSize := resp.ContentLength
	var downloaded int64

	// If no progress callback or unknown size, use simple copy
	if onProgress == nil || totalSize <= 0 {
		if _, err := io.Copy(tempFile, resp.Body); err != nil {
			tempFile.Close()
			os.Remove(tempFile.Name())
			return "", err
		}
	} else {
		// Copy with progress tracking
		buf := make([]byte, 32*1024) // 32KB buffer
		for {
			n, readErr := resp.Body.Read(buf)
			if n > 0 {
				if _, writeErr := tempFile.Write(buf[:n]); writeErr != nil {
					tempFile.Close()
					os.Remove(tempFile.Name())
					return "", writeErr
				}
				downloaded += int64(n)
				onProgress(downloaded, totalSize)
			}
			if readErr != nil {
				if readErr == io.EOF {
					break
				}
				tempFile.Close()
				os.Remove(tempFile.Name())
				return "", readErr
			}
		}
	}

	tempFile.Close()
	return tempFile.Name(), nil
}

// getUpdateTargetPath returns the path where the binary should be placed.
func getUpdateTargetPath() (string, error) {
	if isDocker() {
		// In Docker, write to persistent data directory
		targetPath := "/app/data/server"
		// Ensure data directory exists
		if err := os.MkdirAll("/app/data", 0755); err != nil {
			return "", err
		}
		return targetPath, nil
	}

	// Non-Docker: get current executable path
	execPath, err := os.Executable()
	if err != nil {
		return "", err
	}
	execPath, err = filepath.EvalSymlinks(execPath)
	if err != nil {
		return "", err
	}
	return execPath, nil
}

// IsDockerEnvironment 是 isDocker 的导出封装,供 cmd/server 判断是否处于 Docker
// (「仅本机访问」开关在 Docker 里要忽略:容器内 127.0.0.1 收不到宿主转发的端口)。
func IsDockerEnvironment() bool { return isDocker() }

// isDocker checks if running inside a Docker container.
func isDocker() bool {
	// Check for /.dockerenv file
	if _, err := os.Stat("/.dockerenv"); err == nil {
		return true
	}

	// Check for DOCKER environment variable
	if os.Getenv("DOCKER") == "1" {
		return true
	}

	// Check cgroup for docker
	data, err := os.ReadFile("/proc/1/cgroup")
	if err == nil && strings.Contains(string(data), "docker") {
		return true
	}

	return false
}

// replaceBinary replaces the target with the new binary.
func replaceBinary(src, dst string) error {
	// On Linux, we can delete the running binary (it stays in memory)
	// then rename the new file to take its place

	// First, try to remove the old binary
	if err := os.Remove(dst); err != nil && !os.IsNotExist(err) {
		// If removal fails (e.g., permission denied), try direct rename
		if err := os.Rename(src, dst); err == nil {
			return nil
		}
		// If rename also fails, try copy
		return copyFile(src, dst)
	}

	// Old binary removed (or didn't exist), now rename new binary
	if err := os.Rename(src, dst); err != nil {
		// Rename failed (cross-device), try copy instead
		return copyFile(src, dst)
	}

	return nil
}

// copyFile copies a file from src to dst.
func copyFile(src, dst string) error {
	srcFile, err := os.Open(src)
	if err != nil {
		return err
	}
	defer srcFile.Close()

	// Create destination file (truncate if exists)
	dstFile, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer dstFile.Close()

	if _, err := io.Copy(dstFile, srcFile); err != nil {
		return err
	}

	return dstFile.Sync()
}

const maxBackups = 2

func backupBinary(targetPath string) error {
	if _, err := os.Stat(targetPath); err != nil {
		return nil
	}

	backupDir := "data"
	if isDocker() {
		backupDir = "/app/data"
	}
	if err := os.MkdirAll(backupDir, 0755); err != nil {
		return fmt.Errorf("创建备份目录失败: %w", err)
	}

	backupName := fmt.Sprintf("server.bak.%s.%s",
		version.Version,
		time.Now().Format("20060102-150405"),
	)
	backupPath := filepath.Join(backupDir, backupName)

	if err := copyFile(targetPath, backupPath); err != nil {
		return err
	}
	logger.Info("[系统更新] 备份完成", "path", backupPath)

	cleanOldBackups(backupDir)
	return nil
}

func cleanOldBackups(dir string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}

	var backups []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasPrefix(e.Name(), "server.bak.") {
			backups = append(backups, e.Name())
		}
	}

	if len(backups) <= maxBackups {
		return
	}

	slices.Sort(backups)
	for _, name := range backups[:len(backups)-maxBackups] {
		path := filepath.Join(dir, name)
		if err := os.Remove(path); err != nil {
			logger.Warn("[系统更新] 删除旧备份失败", "path", path, "error", err)
		} else {
			logger.Info("[系统更新] 已删除旧备份", "path", path)
		}
	}
}

// restartSelf restarts the current process.
func restartSelf(execPath string) {
	logger.Info("[系统重启] 正在重启服务器", "exec_path", execPath)

	// Use syscall.Exec to replace current process (PID stays the same)
	// This is important for Docker where PID 1 must stay alive
	err := syscall.Exec(execPath, os.Args, os.Environ())
	if err != nil {
		logger.Warn("[系统重启] syscall.Exec失败，尝试启动新进程", "error", err)

		// Fallback: start new process and exit
		cmd := exec.Command(execPath, os.Args[1:]...)
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		cmd.Stdin = os.Stdin

		if err := cmd.Start(); err != nil {
			logger.Error("[系统重启] 启动新进程失败", "error", err)
			return
		}

		logger.Info("[系统重启] 新进程已启动，退出当前进程", "new_pid", cmd.Process.Pid)
		os.Exit(0)
	}
}

func writeUpdateError(w http.ResponseWriter, status int, err error) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{
		"error": err.Error(),
	})
}
