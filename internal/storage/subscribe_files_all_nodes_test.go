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
		{"name", func() (SubscribeFile, error) { return repo.GetSubscribeFileByName(ctx, permanent.Name) }},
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
	for _, list := range []func() ([]SubscribeFile, error){
		func() ([]SubscribeFile, error) { return repo.ListSubscribeFiles(ctx) },
		func() ([]SubscribeFile, error) { return repo.GetSubscribeFilesByTemplate(ctx, "test.yaml") },
		func() ([]SubscribeFile, error) { return repo.GetSubscribeFilesWithTemplate(ctx) },
	} {
		files, err := list()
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
	if files, err := repo.GetSubscribeFilesWithTemplate(ctx); err != nil || files != nil {
		t.Fatalf("GetSubscribeFilesWithTemplate on empty db = (%v, %v), want (nil, nil)", files, err)
	}
	if files, err := repo.GetSubscribeFilesByTemplate(ctx, "missing.yaml"); err != nil || files != nil {
		t.Fatalf("GetSubscribeFilesByTemplate on empty db = (%v, %v), want (nil, nil)", files, err)
	}

	notFoundChecks := []struct {
		name string
		get  func() (SubscribeFile, error)
	}{
		{"by_id", func() (SubscribeFile, error) { return repo.GetSubscribeFileByID(ctx, 99999) }},
		{"by_name", func() (SubscribeFile, error) { return repo.GetSubscribeFileByName(ctx, "nonexistent") }},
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
		Name:                      "rich-sub",
		Description:               "full fields test",
		URL:                       "https://example.com/sub.yaml",
		Type:                      SubscribeTypeImport,
		Filename:                  "rich-sub.yaml",
		TemplateFilename:          "templates/base.yaml",
		SelectedTags:              []string{"hk", "jp"},
		SelectedNodeIDs:           []int64{10, 20, 30},
		SelectedCustomRuleIDs:     []int64{100, 200},
		SelectedOverrideScriptIDs: []int64{7, 8},
		ExpireAt:                  &expireAt,
		RawOutput:                 true,
		TrafficLimit:              &trafficLimit,
		StatsServerIDs:            "srv-1,srv-2",
		AllNodes:                  true,
	})
	if err != nil {
		t.Fatalf("create rich subscribe file: %v", err)
	}

	// Update AutoSyncCustomRules to false and set CustomShortCode to verify both boolean states and update persistence.
	createdRich.AutoSyncCustomRules = false
	createdRich.CustomShortCode = "custom-code"
	rich, err := repo.UpdateSubscribeFile(ctx, createdRich)
	if err != nil {
		t.Fatalf("update rich subscribe file: %v", err)
	}

	// Create a second record with nil nullable fields, default AutoSyncCustomRules=true, RawOutput=false, empty slices.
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
			got.TemplateFilename != "templates/base.yaml" || got.StatsServerIDs != "srv-1,srv-2" {
			t.Fatalf("scalar fields mismatch: %+v", got)
		}
		if got.AutoSyncCustomRules {
			t.Fatalf("expected AutoSyncCustomRules=false, got true")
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
		if !reflect.DeepEqual(got.SelectedCustomRuleIDs, []int64{100, 200}) {
			t.Fatalf("SelectedCustomRuleIDs mismatch: %v", got.SelectedCustomRuleIDs)
		}
		if !reflect.DeepEqual(got.SelectedOverrideScriptIDs, []int64{7, 8}) {
			t.Fatalf("SelectedOverrideScriptIDs mismatch: %v", got.SelectedOverrideScriptIDs)
		}
	}

	assertMinimalFields := func(t *testing.T, got SubscribeFile) {
		t.Helper()
		if got.ID != minimal.ID || !got.AutoSyncCustomRules || got.RawOutput || got.AllNodes {
			t.Fatalf("minimal flags mismatch: %+v", got)
		}
		if got.ExpireAt != nil {
			t.Fatalf("expected nil ExpireAt, got %v", got.ExpireAt)
		}
		if got.TrafficLimit != nil {
			t.Fatalf("expected nil TrafficLimit, got %v", got.TrafficLimit)
		}
		if len(got.SelectedTags) != 0 || len(got.SelectedNodeIDs) != 0 ||
			len(got.SelectedCustomRuleIDs) != 0 || len(got.SelectedOverrideScriptIDs) != 0 {
			t.Fatalf("expected empty JSON slices, got tags=%v nodes=%v rules=%v scripts=%v",
				got.SelectedTags, got.SelectedNodeIDs, got.SelectedCustomRuleIDs, got.SelectedOverrideScriptIDs)
		}
	}

	singleLookups := []struct {
		name string
		get  func() (SubscribeFile, error)
	}{
		{"by_id", func() (SubscribeFile, error) { return repo.GetSubscribeFileByID(ctx, rich.ID) }},
		{"by_name", func() (SubscribeFile, error) { return repo.GetSubscribeFileByName(ctx, rich.Name) }},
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
		{"by_template", func() ([]SubscribeFile, error) { return repo.GetSubscribeFilesByTemplate(ctx, "templates/base.yaml") }, 1},
		{"with_template", func() ([]SubscribeFile, error) { return repo.GetSubscribeFilesWithTemplate(ctx) }, 1},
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
				if f.ID == rich.ID {
					foundRich = true
					assertRichFields(t, f)
				} else if f.ID == minimal.ID {
					assertMinimalFields(t, f)
				}
			}
			if !foundRich {
				t.Fatalf("rich subscribe file not found in %s", tc.name)
			}
		})
	}
}
