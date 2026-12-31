package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"miaomiaowu/internal/storage"
)

func TestSyncSubscribeFilesToDatabaseIncludesJSONAndYAML(t *testing.T) {
	tmpDir := t.TempDir()
	repo, err := storage.NewTrafficRepository(filepath.Join(tmpDir, "traffic.db"))
	if err != nil {
		t.Fatalf("NewTrafficRepository: %v", err)
	}
	t.Cleanup(func() { _ = repo.Close() })

	subDir := filepath.Join(tmpDir, "subscribes")
	if err := os.MkdirAll(subDir, 0o755); err != nil {
		t.Fatalf("MkdirAll: %v", err)
	}

	files := map[string]string{
		"singbox-primary.json": `{"outbounds":[{"type":"direct","tag":"direct"}]}`,
		"UPPER-CASE.JSON":      `{"outbounds":[{"type":"direct","tag":"direct"}]}`,
		"legacy.yaml":          "proxies: []\n",
		"legacy-short.yml":     "proxies: []\n",
		".keep.yaml":           "proxies: []\n",
		"ignored.txt":          "hello",
	}
	for name, content := range files {
		if err := os.WriteFile(filepath.Join(subDir, name), []byte(content), 0o644); err != nil {
			t.Fatalf("WriteFile(%s): %v", name, err)
		}
	}

	syncSubscribeFilesToDatabase(repo, subDir)
	// Second run should be idempotent.
	syncSubscribeFilesToDatabase(repo, subDir)

	ctx := context.Background()
	records, err := repo.ListSubscribeFiles(ctx)
	if err != nil {
		t.Fatalf("ListSubscribeFiles: %v", err)
	}

	got := make(map[string]string, len(records))
	for _, rec := range records {
		got[rec.Filename] = rec.Name
	}

	want := map[string]string{
		"singbox-primary.json": "singbox-primary",
		"UPPER-CASE.JSON":      "UPPER-CASE",
		"legacy.yaml":          "legacy",
		"legacy-short.yml":     "legacy-short",
	}
	if len(got) != len(want) {
		t.Fatalf("synced files = %v, want %v", got, want)
	}
	for filename, wantName := range want {
		if got[filename] != wantName {
			t.Fatalf("file %q synced name = %q, want %q", filename, got[filename], wantName)
		}
	}
}
