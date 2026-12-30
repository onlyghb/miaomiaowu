package ruletemplates

import (
	"os"
)

// Ensure creates the rule_templates directory if it does not already exist.
// Built-in sing-box JSON starter presets will be embedded here in Wave 4.
func Ensure(targetDir string) error {
	if targetDir == "" {
		targetDir = "."
	}

	return os.MkdirAll(targetDir, 0o755)
}
