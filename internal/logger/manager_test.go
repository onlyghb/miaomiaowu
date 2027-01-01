package logger

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestNewLogManager(t *testing.T) {
	baseDir := filepath.Join(t.TempDir(), "logs")
	mgr := NewLogManager(baseDir)
	if mgr.BaseDir != baseDir {
		t.Fatalf("BaseDir = %q, want %q", mgr.BaseDir, baseDir)
	}
	if mgr.maxAge != 7 {
		t.Fatalf("maxAge = %d, want 7", mgr.maxAge)
	}
}

func TestLogManagerCreateGetSizeAndDeleteLogFile(t *testing.T) {
	baseDir := filepath.Join(t.TempDir(), "nested", "logs")
	mgr := NewLogManager(baseDir)

	path, err := mgr.CreateLogFile()
	if err != nil {
		t.Fatalf("CreateLogFile failed: %v", err)
	}
	if filepath.Dir(path) != baseDir {
		t.Fatalf("path dir = %q, want %q", filepath.Dir(path), baseDir)
	}
	base := filepath.Base(path)
	if !strings.HasPrefix(base, "log_") || !strings.HasSuffix(base, ".txt") {
		t.Fatalf("unexpected log filename: %q", base)
	}

	content := []byte("debug log payload\n")
	if err := os.WriteFile(path, content, 0644); err != nil {
		t.Fatalf("write log file: %v", err)
	}

	size, err := mgr.GetLogFileSize(path)
	if err != nil {
		t.Fatalf("GetLogFileSize failed: %v", err)
	}
	if size != int64(len(content)) {
		t.Fatalf("GetLogFileSize = %d, want %d", size, len(content))
	}

	if err := mgr.DeleteLogFile(base); err != nil {
		t.Fatalf("DeleteLogFile failed: %v", err)
	}
	if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("expected deleted file to not exist, got err=%v", err)
	}

	if _, err := mgr.GetLogFileSize(path); err == nil {
		t.Fatalf("expected GetLogFileSize on missing file to fail")
	}
	if err := mgr.DeleteLogFile(base); err == nil {
		t.Fatalf("expected DeleteLogFile on missing file to fail")
	}
}

func TestLogManagerCleanupOldLogs(t *testing.T) {
	t.Run("missing base dir returns nil", func(t *testing.T) {
		mgr := NewLogManager(filepath.Join(t.TempDir(), "does-not-exist"))
		if err := mgr.CleanupOldLogs(); err != nil {
			t.Fatalf("CleanupOldLogs on missing dir returned error: %v", err)
		}
	})

	t.Run("deletes only expired log_ files", func(t *testing.T) {
		baseDir := t.TempDir()
		mgr := NewLogManager(baseDir)

		oldTime := time.Now().AddDate(0, 0, -10)
		recentTime := time.Now().AddDate(0, 0, -1)

		expiredLog := filepath.Join(baseDir, "log_20250101_000000.txt")
		recentLog := filepath.Join(baseDir, "log_20260101_000000.txt")
		otherOldFile := filepath.Join(baseDir, "notes.txt")
		logSubdir := filepath.Join(baseDir, "log_subdir")

		for _, f := range []string{expiredLog, recentLog, otherOldFile} {
			if err := os.WriteFile(f, []byte("x"), 0644); err != nil {
				t.Fatalf("write %s: %v", f, err)
			}
		}
		if err := os.Mkdir(logSubdir, 0755); err != nil {
			t.Fatalf("mkdir %s: %v", logSubdir, err)
		}

		if err := os.Chtimes(expiredLog, oldTime, oldTime); err != nil {
			t.Fatalf("chtimes expiredLog: %v", err)
		}
		if err := os.Chtimes(otherOldFile, oldTime, oldTime); err != nil {
			t.Fatalf("chtimes otherOldFile: %v", err)
		}
		if err := os.Chtimes(logSubdir, oldTime, oldTime); err != nil {
			t.Fatalf("chtimes logSubdir: %v", err)
		}
		if err := os.Chtimes(recentLog, recentTime, recentTime); err != nil {
			t.Fatalf("chtimes recentLog: %v", err)
		}

		if err := mgr.CleanupOldLogs(); err != nil {
			t.Fatalf("CleanupOldLogs failed: %v", err)
		}

		if _, err := os.Stat(expiredLog); !errors.Is(err, os.ErrNotExist) {
			t.Fatalf("expected expired log to be removed, got err=%v", err)
		}
		for _, kept := range []string{recentLog, otherOldFile, logSubdir} {
			if _, err := os.Stat(kept); err != nil {
				t.Fatalf("expected %s to be kept, got err=%v", kept, err)
			}
		}
	})
}
