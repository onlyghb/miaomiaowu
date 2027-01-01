package storage

import (
	"context"
	"errors"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func TestSubscribeFileAllNodesPersistence(t *testing.T) {
	path := filepath.Join(t.TempDir(), "subscribe.db")
	repo, err := NewTrafficRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	permanent, err := repo.CreateSubscribeFile(ctx, SubscribeFile{
		Name: "permanent", Type: SubscribeTypeCreate, Filename: "permanent.yaml", AllNodes: true, TemplateFilename: "test.yaml",
	})
	if err != nil {
		t.Fatal(err)
	}
	ordinary, err := repo.CreateSubscribeFile(ctx, SubscribeFile{
		Name: "ordinary", Type: SubscribeTypeCreate, Filename: "ordinary.yaml",
	})
	if err != nil {
		t.Fatal(err)
	}
	if ordinary.AllNodes {
		t.Fatal("ordinary subscriptions must remain static by default")
	}
	if err := repo.Close(); err != nil {
		t.Fatal(err)
	}
	repo, err = NewTrafficRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()
	checks := []struct {
		name string
		get  func() (SubscribeFile, error)
	}{
		{"id", func() (SubscribeFile, error) { return repo.GetSubscribeFileByID(ctx, permanent.ID) }},
		{"filename", func() (SubscribeFile, error) { return repo.GetSubscribeFileByFilename(ctx, permanent.Filename) }},
	}
	for _, check := range checks {
		t.Run(check.name, func(t *testing.T) {
			got, err := check.get()
			if err != nil || !got.AllNodes {
				t.Fatalf("read after reopen: AllNodes=%v err=%v", got.AllNodes, err)
			}
		})
	}
	files, err := repo.ListSubscribeFiles(ctx)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, file := range files {
		if file.ID == permanent.ID {
			found = true
			if !file.AllNodes {
				t.Fatal("list lost the permanent subscription flag")
			}
		}
	}
	if !found {
		t.Fatal("list did not return the permanent subscription")
	}
	permanent.Name = "renamed"
	updated, err := repo.UpdateSubscribeFile(ctx, permanent)
	if err != nil || !updated.AllNodes {
		t.Fatalf("metadata update: AllNodes=%v err=%v", updated.AllNodes, err)
	}
}

func TestSubscribeFileReadMethodsHydrationAndNotFound(t *testing.T) {
	path := filepath.Join(t.TempDir(), "subscribe_hydration.db")
	repo, err := NewTrafficRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()

	ctx := context.Background()

	// Empty repository should return nil slices for list methods and ErrSubscribeFileNotFound for lookups.
	if files, err := repo.ListSubscribeFiles(ctx); err != nil || files != nil {
		t.Fatalf("ListSubscribeFiles on empty db = (%v, %v), want (nil, nil)", files, err)
	}

	notFoundChecks := []struct {
		name string
		get  func() (SubscribeFile, error)
	}{
		{"by_id", func() (SubscribeFile, error) { return repo.GetSubscribeFileByID(ctx, 99999) }},
		{"by_filename", func() (SubscribeFile, error) { return repo.GetSubscribeFileByFilename(ctx, "nonexistent.yaml") }},
	}
	for _, tc := range notFoundChecks {
		t.Run("not_found_"+tc.name, func(t *testing.T) {
			_, err := tc.get()
			if !errors.Is(err, ErrSubscribeFileNotFound) {
				t.Fatalf("expected ErrSubscribeFileNotFound, got %v", err)
			}
		})
	}

	expireAt := time.Date(2027, 6, 15, 12, 30, 0, 0, time.UTC)
	trafficLimit := 1024.5
	createdRich, err := repo.CreateSubscribeFile(ctx, SubscribeFile{
		Name:             "rich-sub",
		Description:      "full fields test",
		URL:              "https://example.com/sub.yaml",
		Type:             SubscribeTypeImport,
		Filename:         "rich-sub.yaml",
		TemplateFilename: "templates/base.yaml",
		SelectedTags:     []string{"hk", "jp"},
		SelectedNodeIDs:  []int64{10, 20, 30},
		ExpireAt:         &expireAt,
		RawOutput:        true,
		TrafficLimit:     &trafficLimit,
		AllNodes:         true,
	})
	if err != nil {
		t.Fatalf("create rich subscribe file: %v", err)
	}

	// Set CustomShortCode to verify update persistence.
	createdRich.CustomShortCode = "custom-code"
	rich, err := repo.UpdateSubscribeFile(ctx, createdRich)
	if err != nil {
		t.Fatalf("update rich subscribe file: %v", err)
	}

	// Create a second record with nil nullable fields, RawOutput=false, empty slices.
	minimal, err := repo.CreateSubscribeFile(ctx, SubscribeFile{
		Name:     "minimal-sub",
		Type:     SubscribeTypeCreate,
		Filename: "minimal-sub.yaml",
	})
	if err != nil {
		t.Fatalf("create minimal subscribe file: %v", err)
	}

	assertRichFields := func(t *testing.T, got SubscribeFile) {
		t.Helper()
		if got.ID != rich.ID || got.Name != "rich-sub" || got.Description != "full fields test" ||
			got.URL != "https://example.com/sub.yaml" || got.Type != SubscribeTypeImport ||
			got.Filename != "rich-sub.yaml" || got.CustomShortCode != "custom-code" ||
			got.TemplateFilename != "templates/base.yaml" {
			t.Fatalf("scalar fields mismatch: %+v", got)
		}
		if !got.RawOutput {
			t.Fatalf("expected RawOutput=true, got false")
		}
		if !got.AllNodes {
			t.Fatalf("expected AllNodes=true, got false")
		}
		if got.ExpireAt == nil || !got.ExpireAt.UTC().Equal(expireAt) {
			t.Fatalf("expected ExpireAt=%v, got %v", expireAt, got.ExpireAt)
		}
		if got.TrafficLimit == nil || *got.TrafficLimit != trafficLimit {
			t.Fatalf("expected TrafficLimit=%v, got %v", trafficLimit, got.TrafficLimit)
		}
		if !reflect.DeepEqual(got.SelectedTags, []string{"hk", "jp"}) {
			t.Fatalf("SelectedTags mismatch: %v", got.SelectedTags)
		}
		if !reflect.DeepEqual(got.SelectedNodeIDs, []int64{10, 20, 30}) {
			t.Fatalf("SelectedNodeIDs mismatch: %v", got.SelectedNodeIDs)
		}
	}

	assertMinimalFields := func(t *testing.T, got SubscribeFile) {
		t.Helper()
		if got.ID != minimal.ID || got.RawOutput || got.AllNodes {
			t.Fatalf("minimal flags mismatch: %+v", got)
		}
		if got.ExpireAt != nil {
			t.Fatalf("expected nil ExpireAt, got %v", got.ExpireAt)
		}
		if got.TrafficLimit != nil {
			t.Fatalf("expected nil TrafficLimit, got %v", got.TrafficLimit)
		}
		if len(got.SelectedTags) != 0 || len(got.SelectedNodeIDs) != 0 {
			t.Fatalf("expected empty JSON slices, got tags=%v nodes=%v",
				got.SelectedTags, got.SelectedNodeIDs)
		}
	}

	singleLookups := []struct {
		name string
		get  func() (SubscribeFile, error)
	}{
		{"by_id", func() (SubscribeFile, error) { return repo.GetSubscribeFileByID(ctx, rich.ID) }},
		{"by_filename", func() (SubscribeFile, error) { return repo.GetSubscribeFileByFilename(ctx, rich.Filename) }},
	}
	for _, tc := range singleLookups {
		t.Run("rich_"+tc.name, func(t *testing.T) {
			got, err := tc.get()
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			assertRichFields(t, got)
		})
	}

	gotMin, err := repo.GetSubscribeFileByID(ctx, minimal.ID)
	if err != nil {
		t.Fatalf("get minimal by id: %v", err)
	}
	assertMinimalFields(t, gotMin)

	listChecks := []struct {
		name      string
		list      func() ([]SubscribeFile, error)
		wantCount int
	}{
		{"list_all", func() ([]SubscribeFile, error) { return repo.ListSubscribeFiles(ctx) }, 2},
	}
	for _, tc := range listChecks {
		t.Run(tc.name, func(t *testing.T) {
			files, err := tc.list()
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if len(files) != tc.wantCount {
				t.Fatalf("got %d files, want %d", len(files), tc.wantCount)
			}
			foundRich := false
			for _, f := range files {
				switch f.ID {
				case rich.ID:
					foundRich = true
					assertRichFields(t, f)
				case minimal.ID:
					assertMinimalFields(t, f)
				}
			}
			if !foundRich {
				t.Fatalf("rich subscribe file not found in %s", tc.name)
			}
		})
	}
}

func TestGetUserSubscriptionsHydration(t *testing.T) {
	path := filepath.Join(t.TempDir(), "user_subs_hydration.db")
	repo, err := NewTrafficRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	defer repo.Close()

	ctx := context.Background()

	if err := repo.CreateUser(ctx, "alice", "alice@example.com", "Alice", "hash", RoleUser, ""); err != nil {
		t.Fatalf("create user alice: %v", err)
	}

	expireAt := time.Date(2027, 8, 20, 15, 0, 0, 0, time.UTC)
	limitGB := 500.0
	cappedRaw, err := repo.CreateSubscribeFile(ctx, SubscribeFile{
		Name:             "capped-raw",
		Description:      "raw output with cap",
		Type:             SubscribeTypeCreate,
		Filename:         "capped-raw.json",
		TemplateFilename: "base.json",
		SelectedTags:     []string{"hk"},
		SelectedNodeIDs:  []int64{1, 2},
		ExpireAt:         &expireAt,
		RawOutput:        true,
		TrafficLimit:     &limitGB,
		AllNodes:         false,
	})
	if err != nil {
		t.Fatalf("create capped-raw subscribe file: %v", err)
	}

	unlimited, err := repo.CreateSubscribeFile(ctx, SubscribeFile{
		Name:     "unlimited-sub",
		Type:     SubscribeTypeCreate,
		Filename: "unlimited.json",
		AllNodes: true,
	})
	if err != nil {
		t.Fatalf("create unlimited subscribe file: %v", err)
	}

	if err := repo.SetUserSubscriptions(ctx, "alice", []int64{cappedRaw.ID, unlimited.ID}); err != nil {
		t.Fatalf("assign subscriptions to alice: %v", err)
	}

	subs, err := repo.GetUserSubscriptions(ctx, "alice")
	if err != nil {
		t.Fatalf("GetUserSubscriptions: %v", err)
	}
	if len(subs) != 2 {
		t.Fatalf("got %d user subscriptions, want 2", len(subs))
	}

	byID := make(map[int64]SubscribeFile, len(subs))
	for _, s := range subs {
		byID[s.ID] = s
	}

	gotCapped, ok := byID[cappedRaw.ID]
	if !ok {
		t.Fatalf("cappedRaw subscription not returned")
	}
	if !gotCapped.RawOutput {
		t.Fatalf("expected RawOutput=true, got false")
	}
	if gotCapped.TrafficLimit == nil || *gotCapped.TrafficLimit != limitGB {
		t.Fatalf("expected TrafficLimit=%v, got %v", limitGB, gotCapped.TrafficLimit)
	}
	if gotCapped.ExpireAt == nil || !gotCapped.ExpireAt.UTC().Equal(expireAt) {
		t.Fatalf("expected ExpireAt=%v, got %v", expireAt, gotCapped.ExpireAt)
	}
	if !reflect.DeepEqual(gotCapped.SelectedTags, []string{"hk"}) {
		t.Fatalf("SelectedTags mismatch: %v", gotCapped.SelectedTags)
	}
	if !reflect.DeepEqual(gotCapped.SelectedNodeIDs, []int64{1, 2}) {
		t.Fatalf("SelectedNodeIDs mismatch: %v", gotCapped.SelectedNodeIDs)
	}

	gotUnlimited, ok := byID[unlimited.ID]
	if !ok {
		t.Fatalf("unlimited subscription not returned")
	}
	if gotUnlimited.RawOutput {
		t.Fatalf("expected RawOutput=false, got true")
	}
	if gotUnlimited.TrafficLimit != nil {
		t.Fatalf("expected nil TrafficLimit for unlimited sub, got %v", *gotUnlimited.TrafficLimit)
	}
	if gotUnlimited.ExpireAt != nil {
		t.Fatalf("expected nil ExpireAt for unlimited sub, got %v", gotUnlimited.ExpireAt)
	}
	if !gotUnlimited.AllNodes {
		t.Fatalf("expected AllNodes=true, got false")
	}
}
