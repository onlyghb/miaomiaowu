package storage

import (
	"testing"
)

func TestEnsureTableColumnIdempotent(t *testing.T) {
	repo := newTestRepo(t)

	const table = "system_config"
	const col = "test_helper_col"

	exists, err := repo.tableColumnExists(table, col)
	if err != nil {
		t.Fatalf("tableColumnExists before add: %v", err)
	}
	if exists {
		t.Fatalf("expected column %q to not exist initially", col)
	}

	if err := repo.ensureTableColumn(table, col, "TEXT NOT NULL DEFAULT ''"); err != nil {
		t.Fatalf("first ensureTableColumn: %v", err)
	}

	exists, err = repo.tableColumnExists(table, col)
	if err != nil {
		t.Fatalf("tableColumnExists after add: %v", err)
	}
	if !exists {
		t.Fatalf("expected column %q to exist after ensureTableColumn", col)
	}

	// Verify case-insensitive column matching via strings.EqualFold.
	existsUpper, err := repo.tableColumnExists(table, "TEST_HELPER_COL")
	if err != nil {
		t.Fatalf("tableColumnExists uppercase: %v", err)
	}
	if !existsUpper {
		t.Fatalf("expected case-insensitive match for column %q", col)
	}

	// Calling ensureTableColumn again with the same or differently cased name must be a no-op.
	if err := repo.ensureTableColumn(table, col, "TEXT NOT NULL DEFAULT ''"); err != nil {
		t.Fatalf("second ensureTableColumn (exact case): %v", err)
	}
	if err := repo.ensureTableColumn(table, "TEST_HELPER_COL", "TEXT NOT NULL DEFAULT ''"); err != nil {
		t.Fatalf("third ensureTableColumn (different case): %v", err)
	}
}
