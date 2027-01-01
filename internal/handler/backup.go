package handler

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"miaomiaowu/internal/storage"
)

// NewBackupDownloadHandler returns a handler that creates and downloads a backup zip file
// This handler requires admin authentication
func NewBackupDownloadHandler(repo *storage.TrafficRepository) http.Handler {
	if repo == nil {
		panic("backup download handler requires repository")
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			writeBackupError(w, http.StatusMethodNotAllowed, errors.New("only GET is supported"))
			return
		}

		archive, err := BuildBackupArchive(r.Context(), repo)
		if err != nil {
			writeBackupError(w, http.StatusInternalServerError, err)
			return
		}
		defer archive.Close()

		w.Header().Set("Content-Type", "application/zip")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%s", archive.Filename))
		w.Header().Set("Content-Length", fmt.Sprint(archive.Size))
		_, _ = io.Copy(w, archive.File)
	})
}

// BackupArchive 是一份打好的备份:落在临时文件里,读位置在开头。用完必须 Close。
type BackupArchive struct {
	File     *os.File
	Filename string
	Size     int64
}

// Close 关闭并删除临时文件。
func (a *BackupArchive) Close() error {
	if a == nil || a.File == nil {
		return nil
	}
	name := a.File.Name()
	err := a.File.Close()
	_ = os.Remove(name)
	return err
}

// BuildBackupArchive 打一份完整备份(data/，包含数据库、subscribes 与 rule_templates),写进临时文件并把读位置倒回开头。
//
// 抽成独立函数是为了让「手工下载」和「自动备份」共用同一份产物定义:两边各打各的,
// 迟早会打出内容不一样的包,而备份最不能有的就是"恢复出来跟你以为的不一样"。
func BuildBackupArchive(ctx context.Context, repo *storage.TrafficRepository) (*BackupArchive, error) {
	// Checkpoint WAL to ensure all data is written to the main database file
	if err := repo.Checkpoint(); err != nil {
		return nil, fmt.Errorf("failed to checkpoint database: %w", err)
	}
	tmp, err := os.CreateTemp("", "pandas-house-backup-*.zip")
	if err != nil {
		return nil, fmt.Errorf("创建临时文件失败: %w", err)
	}
	archive := &BackupArchive{
		File:     tmp,
		Filename: fmt.Sprintf("pandas-house-backup-%s.zip", time.Now().Format("20060102-150405")),
	}
	// 任何一步失败都要把临时文件收干净,别在 /tmp 里堆半成品。
	ok := false
	defer func() {
		if !ok {
			_ = archive.Close()
		}
	}()

	dataDir := storage.DataDir()
	subscribesDir := storage.SubscribesDir()
	ruleTemplatesDir := storage.RuleTemplatesDir()

	zipWriter := zip.NewWriter(tmp)
	if err := addDirToZip(zipWriter, dataDir, "data"); err != nil {
		return nil, fmt.Errorf("打包 data 失败: %w", err)
	}
	if !isSubpathOf(dataDir, subscribesDir) {
		if _, err := os.Stat(subscribesDir); err == nil {
			if err := addDirToZip(zipWriter, subscribesDir, "subscribes"); err != nil {
				return nil, fmt.Errorf("打包 subscribes 失败: %w", err)
			}
		}
	}
	if !isSubpathOf(dataDir, ruleTemplatesDir) {
		if _, err := os.Stat(ruleTemplatesDir); err == nil {
			if err := addDirToZip(zipWriter, ruleTemplatesDir, "rule_templates"); err != nil {
				return nil, fmt.Errorf("打包 rule_templates 失败: %w", err)
			}
		}
	}
	if err := zipWriter.Close(); err != nil {
		return nil, fmt.Errorf("finalize zip: %w", err)
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	info, err := tmp.Stat()
	if err != nil {
		return nil, fmt.Errorf("stat 备份文件失败: %w", err)
	}
	archive.Size = info.Size()
	if _, err := tmp.Seek(0, io.SeekStart); err != nil {
		return nil, fmt.Errorf("seek 备份文件失败: %w", err)
	}
	ok = true
	return archive, nil
}

// NewBackupRestoreHandler returns a handler that restores from a backup zip file
// This handler requires admin authentication
func NewBackupRestoreHandler(repo *storage.TrafficRepository) http.Handler {
	if repo == nil {
		panic("backup restore handler requires repository")
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeBackupError(w, http.StatusMethodNotAllowed, errors.New("only POST is supported"))
			return
		}

		// Limit upload size to 100MB
		r.Body = http.MaxBytesReader(w, r.Body, 100<<20)

		file, _, err := r.FormFile("backup")
		if err != nil {
			writeBackupError(w, http.StatusBadRequest, fmt.Errorf("failed to read backup file: %w", err))
			return
		}
		defer file.Close()

		// Save uploaded file to temp location
		tempFile, err := os.CreateTemp("", "backup-*.zip")
		if err != nil {
			writeBackupError(w, http.StatusInternalServerError, fmt.Errorf("failed to create temp file: %w", err))
			return
		}
		tempPath := tempFile.Name()
		defer os.Remove(tempPath)

		if _, err := io.Copy(tempFile, file); err != nil {
			tempFile.Close()
			writeBackupError(w, http.StatusInternalServerError, fmt.Errorf("failed to save backup file: %w", err))
			return
		}
		tempFile.Close()

		// Extract backup
		if err := extractBackup(tempPath); err != nil {
			writeBackupError(w, http.StatusInternalServerError, fmt.Errorf("failed to extract backup: %w", err))
			return
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"message": "备份恢复成功，请重启服务或刷新页面",
		})
	})
}

// NewSetupRestoreBackupHandler returns a handler for restoring backup during initial setup
// This handler does NOT require authentication but checks if setup is needed
func NewSetupRestoreBackupHandler(repo *storage.TrafficRepository) http.Handler {
	if repo == nil {
		panic("setup restore backup handler requires repository")
	}

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeBackupError(w, http.StatusMethodNotAllowed, errors.New("only POST is supported"))
			return
		}

		// CRITICAL SECURITY CHECK: Only allow if no users exist
		users, err := repo.ListUsers(r.Context(), 1)
		if err != nil {
			writeBackupError(w, http.StatusInternalServerError, err)
			return
		}

		if len(users) > 0 {
			writeBackupError(w, http.StatusForbidden, errors.New("系统已初始化，无法使用此接口恢复备份"))
			return
		}

		// Limit upload size to 100MB
		r.Body = http.MaxBytesReader(w, r.Body, 100<<20)

		file, _, err := r.FormFile("backup")
		if err != nil {
			writeBackupError(w, http.StatusBadRequest, fmt.Errorf("failed to read backup file: %w", err))
			return
		}
		defer file.Close()

		// Save uploaded file to temp location
		tempFile, err := os.CreateTemp("", "backup-*.zip")
		if err != nil {
			writeBackupError(w, http.StatusInternalServerError, fmt.Errorf("failed to create temp file: %w", err))
			return
		}
		tempPath := tempFile.Name()
		defer os.Remove(tempPath)

		if _, err := io.Copy(tempFile, file); err != nil {
			tempFile.Close()
			writeBackupError(w, http.StatusInternalServerError, fmt.Errorf("failed to save backup file: %w", err))
			return
		}
		tempFile.Close()

		// Extract backup
		if err := extractBackup(tempPath); err != nil {
			writeBackupError(w, http.StatusInternalServerError, fmt.Errorf("failed to extract backup: %w", err))
			return
		}

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_ = json.NewEncoder(w).Encode(map[string]string{
			"message": "备份恢复成功，请刷新页面后登录",
		})
	})
}

// addDirToZip recursively adds a directory to a zip writer
func addDirToZip(zipWriter *zip.Writer, srcDir, baseInZip string) error {
	return filepath.Walk(srcDir, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}

		// Skip directories (they're created implicitly)
		if info.IsDir() {
			return nil
		}

		// Skip hidden files and special files
		if strings.HasPrefix(info.Name(), ".") {
			return nil
		}

		relPath, err := filepath.Rel(srcDir, path)
		if err != nil {
			return err
		}
		zipPath := filepath.ToSlash(filepath.Join(baseInZip, relPath))

		// Create file header with proper modification time
		header, err := zip.FileInfoHeader(info)
		if err != nil {
			return err
		}
		header.Name = zipPath
		header.Method = zip.Deflate

		writer, err := zipWriter.CreateHeader(header)
		if err != nil {
			return err
		}

		file, err := os.Open(path)
		if err != nil {
			return err
		}
		defer file.Close()

		_, err = io.Copy(writer, file)
		return err
	})
}

func isSubpathOf(baseDir, targetDir string) bool {
	rel, err := filepath.Rel(filepath.Clean(baseDir), filepath.Clean(targetDir))
	if err != nil {
		return false
	}
	return rel == "." || (!strings.HasPrefix(rel, "..") && !filepath.IsAbs(rel))
}

func resolveBackupEntryDest(entryName string) (string, bool) {
	if entryName == "" || strings.Contains(entryName, "\\") || strings.HasPrefix(entryName, "/") {
		return "", false
	}
	for _, seg := range strings.Split(entryName, "/") {
		if seg == ".." {
			return "", false
		}
	}

	var rootDir, rel string
	switch {
	case strings.HasPrefix(entryName, "data/"):
		rootDir = storage.DataDir()
		rel = strings.TrimPrefix(entryName, "data/")
	case strings.HasPrefix(entryName, "subscribes/"):
		rootDir = storage.SubscribesDir()
		rel = strings.TrimPrefix(entryName, "subscribes/")
	case strings.HasPrefix(entryName, "rule_templates/"):
		rootDir = storage.RuleTemplatesDir()
		rel = strings.TrimPrefix(entryName, "rule_templates/")
	default:
		return "", false
	}

	destPath := filepath.Join(rootDir, filepath.FromSlash(rel))
	if !isSubpathOf(rootDir, destPath) {
		return "", false
	}
	return destPath, true
}

// extractBackup extracts a backup zip file to the appropriate directories
func extractBackup(zipPath string) error {
	reader, err := zip.OpenReader(zipPath)
	if err != nil {
		return fmt.Errorf("failed to open zip: %w", err)
	}
	defer reader.Close()

	// Validate zip contents first
	hasValidRoot := false
	for _, f := range reader.File {
		if _, ok := resolveBackupEntryDest(f.Name); ok {
			hasValidRoot = true
			break
		}
	}

	if !hasValidRoot {
		return errors.New("备份文件格式无效：缺少 data、subscribes 或 rule_templates 目录")
	}

	// Extract files
	for _, f := range reader.File {
		destPath, ok := resolveBackupEntryDest(f.Name)
		if !ok {
			continue
		}

		if f.FileInfo().IsDir() {
			if err := os.MkdirAll(destPath, 0755); err != nil {
				return fmt.Errorf("failed to create directory %s: %w", destPath, err)
			}
			continue
		}

		// Ensure parent directory exists
		if err := os.MkdirAll(filepath.Dir(destPath), 0755); err != nil {
			return fmt.Errorf("failed to create parent directory for %s: %w", destPath, err)
		}

		// Extract file
		srcFile, err := f.Open()
		if err != nil {
			return fmt.Errorf("failed to open zip file %s: %w", f.Name, err)
		}

		destFile, err := os.Create(destPath)
		if err != nil {
			srcFile.Close()
			return fmt.Errorf("failed to create file %s: %w", destPath, err)
		}

		_, err = io.Copy(destFile, srcFile)
		srcFile.Close()
		destFile.Close()

		if err != nil {
			return fmt.Errorf("failed to extract file %s: %w", f.Name, err)
		}
	}

	return nil
}

func writeBackupError(w http.ResponseWriter, status int, err error) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{
		"error": err.Error(),
	})
}
