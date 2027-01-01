package storage

import (
	"os"
	"path/filepath"
	"testing"
)

func TestRuntimePathResolvers(t *testing.T) {
	if got := DataDir(); got != filepath.FromSlash("data") {
		t.Fatalf("DataDir() = %q, want %q", got, filepath.FromSlash("data"))
	}
	if got := SubscribesDir(); got != filepath.Join("data", "subscribes") {
		t.Fatalf("SubscribesDir() = %q, want %q", got, filepath.Join("data", "subscribes"))
	}
	if got := RuleTemplatesDir(); got != filepath.Join("data", "rule_templates") {
		t.Fatalf("RuleTemplatesDir() = %q, want %q", got, filepath.Join("data", "rule_templates"))
	}
	if got := LegacySubscribesDir(); got != filepath.FromSlash("subscribes") {
		t.Fatalf("LegacySubscribesDir() = %q, want %q", got, filepath.FromSlash("subscribes"))
	}
	if got := LegacyRuleTemplatesDir(); got != filepath.FromSlash("rule_templates") {
		t.Fatalf("LegacyRuleTemplatesDir() = %q, want %q", got, filepath.FromSlash("rule_templates"))
	}
}

func TestMigrateLegacyDir(t *testing.T) {
	t.Run("missing or empty source is a no-op", func(t *testing.T) {
		tmp := t.TempDir()
		copied, err := MigrateLegacyDir(filepath.Join(tmp, "missing"), filepath.Join(tmp, "dst"))
		if err != nil || copied != 0 {
			t.Fatalf("missing source: copied=%d err=%v, want 0, nil", copied, err)
		}

		emptySrc := filepath.Join(tmp, "empty")
		if err := os.MkdirAll(emptySrc, 0o755); err != nil {
			t.Fatal(err)
		}
		copied, err = MigrateLegacyDir(emptySrc, filepath.Join(tmp, "dst"))
		if err != nil || copied != 0 {
			t.Fatalf("empty source: copied=%d err=%v, want 0, nil", copied, err)
		}
		if _, err := os.Stat(filepath.Join(tmp, "dst")); !os.IsNotExist(err) {
			t.Fatalf("expected destination not created for empty source, got err=%v", err)
		}
	})

	t.Run("copies missing files without overwriting existing destination and skips .keep.yaml and .go", func(t *testing.T) {
		tmp := t.TempDir()
		src := filepath.Join(tmp, "legacy")
		dst := filepath.Join(tmp, "data", "target")

		if err := os.MkdirAll(filepath.Join(src, "nested"), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.MkdirAll(dst, 0o755); err != nil {
			t.Fatal(err)
		}

		// Legacy files
		if err := os.WriteFile(filepath.Join(src, "existing.json"), []byte("legacy-old"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(src, "migrated.json"), []byte("legacy-new"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(src, "nested", "sub.json"), []byte("nested-data"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(src, ".keep.yaml"), []byte("placeholder"), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(src, "embed.go"), []byte("package ruletemplates"), 0o644); err != nil {
			t.Fatal(err)
		}

		// Pre-existing destination file must not be overwritten
		if err := os.WriteFile(filepath.Join(dst, "existing.json"), []byte("newer-custom"), 0o644); err != nil {
			t.Fatal(err)
		}

		copied, err := MigrateLegacyDir(src, dst)
		if err != nil {
			t.Fatalf("MigrateLegacyDir: %v", err)
		}
		if copied != 2 {
			t.Fatalf("copied = %d, want 2", copied)
		}

		gotExisting, err := os.ReadFile(filepath.Join(dst, "existing.json"))
		if err != nil || string(gotExisting) != "newer-custom" {
			t.Fatalf("existing.json = (%q, %v), want %q", string(gotExisting), err, "newer-custom")
		}
		gotMigrated, err := os.ReadFile(filepath.Join(dst, "migrated.json"))
		if err != nil || string(gotMigrated) != "legacy-new" {
			t.Fatalf("migrated.json = (%q, %v), want %q", string(gotMigrated), err, "legacy-new")
		}
		gotNested, err := os.ReadFile(filepath.Join(dst, "nested", "sub.json"))
		if err != nil || string(gotNested) != "nested-data" {
			t.Fatalf("nested/sub.json = (%q, %v), want %q", string(gotNested), err, "nested-data")
		}
		if _, err := os.Stat(filepath.Join(dst, ".keep.yaml")); !os.IsNotExist(err) {
			t.Fatalf(".keep.yaml should not be migrated, got err=%v", err)
		}
		if _, err := os.Stat(filepath.Join(dst, "embed.go")); !os.IsNotExist(err) {
			t.Fatalf("embed.go should not be migrated, got err=%v", err)
		}
	})
}
