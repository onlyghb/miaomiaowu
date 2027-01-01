package storage

import (
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// DataDir returns the root directory for all persistent runtime data.
func DataDir() string {
	return filepath.FromSlash("data")
}

// SubscribesDir returns the resolved directory for persisted subscription files under data/.
func SubscribesDir() string {
	return filepath.Join(DataDir(), "subscribes")
}

// RuleTemplatesDir returns the resolved directory for sing-box rule templates under data/.
func RuleTemplatesDir() string {
	return filepath.Join(DataDir(), "rule_templates")
}

// LegacySubscribesDir returns the pre-consolidation top-level subscribes directory.
func LegacySubscribesDir() string {
	return filepath.FromSlash("subscribes")
}

// LegacyRuleTemplatesDir returns the pre-consolidation top-level rule_templates directory.
func LegacyRuleTemplatesDir() string {
	return filepath.FromSlash("rule_templates")
}

// MigrateLegacyDir safely copies files from a legacy directory into dstDir
// without overwriting any existing files in dstDir.
// Missing or empty legacy directories are treated as a no-op.
func MigrateLegacyDir(srcDir, dstDir string) (int, error) {
	info, err := os.Stat(srcDir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return 0, nil
		}
		return 0, fmt.Errorf("stat legacy dir %s: %w", srcDir, err)
	}
	if !info.IsDir() {
		return 0, nil
	}

	entries, err := os.ReadDir(srcDir)
	if err != nil {
		return 0, fmt.Errorf("read legacy dir %s: %w", srcDir, err)
	}
	if len(entries) == 0 {
		return 0, nil
	}

	if err := os.MkdirAll(dstDir, 0o755); err != nil {
		return 0, fmt.Errorf("create target dir %s: %w", dstDir, err)
	}

	copied := 0
	walkErr := filepath.WalkDir(srcDir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(srcDir, path)
		if err != nil {
			return err
		}
		if rel == "." {
			return nil
		}

		// Skip embedded source files or placeholder files that should not be migrated into runtime state.
		base := filepath.Base(rel)
		if base == ".keep.yaml" || strings.HasSuffix(base, ".go") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}

		targetPath := filepath.Join(dstDir, rel)
		if d.IsDir() {
			return os.MkdirAll(targetPath, 0o755)
		}

		// Skip non-regular files (e.g. symlinks) for safety.
		if !d.Type().IsRegular() {
			return nil
		}

		// Never overwrite an existing destination file.
		if _, err := os.Stat(targetPath); err == nil {
			return nil
		} else if !errors.Is(err, os.ErrNotExist) {
			return err
		}

		if err := os.MkdirAll(filepath.Dir(targetPath), 0o755); err != nil {
			return err
		}

		if err := copyFileExclusive(path, targetPath); err != nil {
			if errors.Is(err, os.ErrExist) {
				return nil
			}
			return err
		}
		copied++
		return nil
	})
	if walkErr != nil {
		return copied, fmt.Errorf("migrate %s to %s: %w", srcDir, dstDir, walkErr)
	}
	return copied, nil
}

func copyFileExclusive(srcPath, dstPath string) error {
	src, err := os.Open(srcPath)
	if err != nil {
		return err
	}
	defer src.Close()

	dst, err := os.OpenFile(dstPath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return err
	}

	if _, err := io.Copy(dst, src); err != nil {
		_ = dst.Close()
		_ = os.Remove(dstPath)
		return err
	}
	return dst.Close()
}
