package ruletemplates

import (
	"embed"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

//go:embed *.json
var files embed.FS

// Ensure creates the rule_templates directory if needed and writes embedded
// sing-box 1.14 JSON starter presets if they do not already exist on disk.
// Existing files are never overwritten so user modifications persist across restarts.
func Ensure(targetDir string) error {
	if targetDir == "" {
		targetDir = "."
	}

	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		return err
	}

	entries, err := fs.ReadDir(files, ".")
	if err != nil {
		return err
	}

	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}

		name := entry.Name()
		if !strings.HasSuffix(strings.ToLower(name), ".json") {
			continue
		}

		destination := filepath.Join(targetDir, name)
		if _, err := os.Stat(destination); err == nil {
			continue
		} else if !errors.Is(err, os.ErrNotExist) {
			return err
		}

		data, err := fs.ReadFile(files, name)
		if err != nil {
			return err
		}

		if err := os.WriteFile(destination, data, 0o644); err != nil {
			return err
		}
	}

	return nil
}
