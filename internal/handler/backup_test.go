package handler

import (
	"archive/zip"
	"context"
	"os"
	"path/filepath"
	"testing"

	"miaomiaowu/internal/storage"
)

func TestBackupArchiveAndRestoreIncludesRuleTemplatesAndSubscribes(t *testing.T) {
	srcWorkdir := t.TempDir()
	t.Chdir(srcWorkdir)

	if err := os.MkdirAll(storage.SubscribesDir(), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(storage.RuleTemplatesDir(), 0o755); err != nil {
		t.Fatal(err)
	}

	repo, err := storage.NewTrafficRepository(filepath.Join(storage.DataDir(), "traffic.db"))
	if err != nil {
		t.Fatalf("NewTrafficRepository: %v", err)
	}
	t.Cleanup(func() { _ = repo.Close() })

	if err := os.WriteFile(filepath.Join(storage.SubscribesDir(), "main.json"), []byte(`{"outbounds":[]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(storage.RuleTemplatesDir(), "custom-1.14.json"), []byte(`{"route":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}

	archive, err := BuildBackupArchive(context.Background(), repo)
	if err != nil {
		t.Fatalf("BuildBackupArchive: %v", err)
	}
	defer archive.Close()

	// Verify zip entries include traffic.db, subscribes, and rule_templates without duplicates.
	zr, err := zip.OpenReader(archive.File.Name())
	if err != nil {
		t.Fatalf("zip.OpenReader: %v", err)
	}
	entries := make(map[string]int)
	for _, f := range zr.File {
		entries[f.Name]++
	}
	_ = zr.Close()

	for _, want := range []string{
		"data/traffic.db",
		"data/subscribes/main.json",
		"data/rule_templates/custom-1.14.json",
	} {
		if entries[want] != 1 {
			t.Fatalf("zip entry %q count = %d, want 1 (entries=%v)", want, entries[want], entries)
		}
	}

	// Restore into a fresh working directory.
	dstWorkdir := t.TempDir()
	t.Chdir(dstWorkdir)

	if err := extractBackup(archive.File.Name()); err != nil {
		t.Fatalf("extractBackup: %v", err)
	}

	if _, err := os.Stat(filepath.Join(storage.DataDir(), "traffic.db")); err != nil {
		t.Fatalf("restored traffic.db missing: %v", err)
	}
	gotSub, err := os.ReadFile(filepath.Join(storage.SubscribesDir(), "main.json"))
	if err != nil || string(gotSub) != `{"outbounds":[]}` {
		t.Fatalf("restored subscribes/main.json = (%q, %v)", string(gotSub), err)
	}
	gotTpl, err := os.ReadFile(filepath.Join(storage.RuleTemplatesDir(), "custom-1.14.json"))
	if err != nil || string(gotTpl) != `{"route":{}}` {
		t.Fatalf("restored rule_templates/custom-1.14.json = (%q, %v)", string(gotTpl), err)
	}
}

func TestExtractBackupLegacyFormatAndTraversalProtection(t *testing.T) {
	workdir := t.TempDir()
	t.Chdir(workdir)

	zipPath := filepath.Join(t.TempDir(), "legacy-backup.zip")
	zf, err := os.Create(zipPath)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(zf)
	writeEntry := func(name, content string) {
		t.Helper()
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("create zip entry %s: %v", name, err)
		}
		if _, err := w.Write([]byte(content)); err != nil {
			t.Fatalf("write zip entry %s: %v", name, err)
		}
	}

	writeEntry("data/traffic.db", "sqlite-bytes")
	writeEntry("subscribes/legacy.yaml", "proxies: []")
	writeEntry("rule_templates/legacy-tpl.json", `{"log":{}}`)
	// Malicious traversal entries must be ignored.
	writeEntry("../escape.txt", "evil")
	writeEntry("data/../../escape2.txt", "evil")
	writeEntry("subscribes/../escape3.txt", "evil")
	writeEntry("/etc/passwd", "evil")
	writeEntry(`data\win-evil.txt`, "evil")

	if err := zw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := zf.Close(); err != nil {
		t.Fatal(err)
	}

	if err := extractBackup(zipPath); err != nil {
		t.Fatalf("extractBackup legacy: %v", err)
	}

	gotDB, err := os.ReadFile(filepath.Join(storage.DataDir(), "traffic.db"))
	if err != nil || string(gotDB) != "sqlite-bytes" {
		t.Fatalf("restored data/traffic.db = (%q, %v)", string(gotDB), err)
	}
	gotSub, err := os.ReadFile(filepath.Join(storage.SubscribesDir(), "legacy.yaml"))
	if err != nil || string(gotSub) != "proxies: []" {
		t.Fatalf("legacy subscribes/ should restore into data/subscribes/: (%q, %v)", string(gotSub), err)
	}
	gotTpl, err := os.ReadFile(filepath.Join(storage.RuleTemplatesDir(), "legacy-tpl.json"))
	if err != nil || string(gotTpl) != `{"log":{}}` {
		t.Fatalf("legacy rule_templates/ should restore into data/rule_templates/: (%q, %v)", string(gotTpl), err)
	}

	// Ensure no traversal files were written.
	for _, forbidden := range []string{
		filepath.Join(workdir, "escape.txt"),
		filepath.Join(workdir, "escape2.txt"),
		filepath.Join(workdir, "escape3.txt"),
		filepath.Join(storage.DataDir(), "escape3.txt"),
	} {
		if _, err := os.Stat(forbidden); !os.IsNotExist(err) {
			t.Fatalf("forbidden traversal path %s exists (err=%v)", forbidden, err)
		}
	}
}

func TestExtractBackupRejectsInvalidArchive(t *testing.T) {
	t.Chdir(t.TempDir())

	zipPath := filepath.Join(t.TempDir(), "invalid.zip")
	zf, err := os.Create(zipPath)
	if err != nil {
		t.Fatal(err)
	}
	zw := zip.NewWriter(zf)
	w, err := zw.Create("other/readme.txt")
	if err != nil {
		t.Fatal(err)
	}
	_, _ = w.Write([]byte("hello"))
	_ = zw.Close()
	_ = zf.Close()

	if err := extractBackup(zipPath); err == nil {
		t.Fatal("expected error for archive without data, subscribes, or rule_templates")
	}
}
