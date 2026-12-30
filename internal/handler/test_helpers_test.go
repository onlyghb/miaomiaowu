package handler

import (
	"context"
	"path/filepath"
	"testing"

	"miaomiaowu/internal/storage"
)

func relayTestRepo(t *testing.T) *storage.TrafficRepository {
	t.Helper()
	repo, err := storage.NewTrafficRepository(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("NewTrafficRepository: %v", err)
	}
	t.Cleanup(func() { _ = repo.Close() })
	return repo
}

func mustNode(t *testing.T, repo *storage.TrafficRepository, n storage.Node) storage.Node {
	t.Helper()
	created, err := repo.CreateNode(context.Background(), n)
	if err != nil {
		t.Fatalf("CreateNode(%s): %v", n.NodeName, err)
	}
	return created
}
