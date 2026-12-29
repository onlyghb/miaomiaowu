package storage

import (
	"context"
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

func TestProxyProviderConfigReadHelpersRoundTrip(t *testing.T) {
	repo := newTestRepo(t)
	ctx := context.Background()

	subID, err := repo.CreateExternalSubscription(ctx, ExternalSubscription{
		Username: "alice",
		Name:     "sub-a",
		URL:      "https://example.com/sub-a",
	})
	if err != nil {
		t.Fatalf("create external subscription: %v", err)
	}

	mmwCfg := &ProxyProviderConfig{
		Username:                  "alice",
		ExternalSubscriptionID:    subID,
		Name:                      "provider-mmw",
		Type:                      "http",
		Interval:                  3600,
		Proxy:                     "DIRECT",
		SizeLimit:                 1024,
		Header:                    `{"User-Agent":["mmw-test"]}`,
		HealthCheckEnabled:        true,
		HealthCheckURL:            "https://www.gstatic.com/generate_204",
		HealthCheckInterval:       300,
		HealthCheckTimeout:        5000,
		HealthCheckLazy:           false,
		HealthCheckExpectedStatus: 204,
		Filter:                    "HK|SG",
		ExcludeFilter:             "Expired",
		ExcludeType:               "ss",
		GeoIPFilter:               "CN",
		Override:                  `{"udp":true}`,
		ProcessMode:               "mmw",
	}
	mmwID, err := repo.CreateProxyProviderConfig(ctx, mmwCfg)
	if err != nil {
		t.Fatalf("create mmw config: %v", err)
	}

	clientCfg := &ProxyProviderConfig{
		Username:                  "alice",
		ExternalSubscriptionID:    subID,
		Name:                      "provider-client",
		Type:                      "http",
		Interval:                  7200,
		Proxy:                     "PROXY",
		SizeLimit:                 0,
		HealthCheckEnabled:        false,
		HealthCheckURL:            "https://example.com/hc",
		HealthCheckInterval:       600,
		HealthCheckTimeout:        3000,
		HealthCheckLazy:           true,
		HealthCheckExpectedStatus: 200,
		ProcessMode:               "client",
	}
	clientID, err := repo.CreateProxyProviderConfig(ctx, clientCfg)
	if err != nil {
		t.Fatalf("create client config: %v", err)
	}

	// Explicitly set the six COALESCE columns to NULL on the client row to verify COALESCE(..., '') handling.
	if _, err := repo.db.ExecContext(ctx, `
		UPDATE proxy_provider_configs
		SET header = NULL, filter = NULL, exclude_filter = NULL, exclude_type = NULL, geo_ip_filter = NULL, override = NULL
		WHERE id = ?
	`, clientID); err != nil {
		t.Fatalf("set nullable columns to NULL: %v", err)
	}

	// 1. GetProxyProviderConfig (found & not found)
	gotByID, err := repo.GetProxyProviderConfig(ctx, mmwID)
	if err != nil {
		t.Fatalf("GetProxyProviderConfig: %v", err)
	}
	if gotByID == nil {
		t.Fatal("GetProxyProviderConfig returned nil for existing ID")
	}
	assertProxyProviderConfigMatches(t, gotByID, mmwCfg, mmwID)

	gotClientByID, err := repo.GetProxyProviderConfig(ctx, clientID)
	if err != nil {
		t.Fatalf("GetProxyProviderConfig(client): %v", err)
	}
	if gotClientByID == nil {
		t.Fatal("GetProxyProviderConfig(client) returned nil")
	}
	assertProxyProviderConfigMatches(t, gotClientByID, clientCfg, clientID)

	missingByID, err := repo.GetProxyProviderConfig(ctx, 999999)
	if err != nil {
		t.Fatalf("GetProxyProviderConfig(missing) unexpected error: %v", err)
	}
	if missingByID != nil {
		t.Fatalf("GetProxyProviderConfig(missing) = %+v, want nil", missingByID)
	}

	// 2. GetProxyProviderConfigByName (found & not found)
	gotByName, err := repo.GetProxyProviderConfigByName(ctx, "provider-mmw")
	if err != nil {
		t.Fatalf("GetProxyProviderConfigByName: %v", err)
	}
	if gotByName == nil {
		t.Fatal("GetProxyProviderConfigByName returned nil for existing name")
	}
	assertProxyProviderConfigMatches(t, gotByName, mmwCfg, mmwID)

	missingByName, err := repo.GetProxyProviderConfigByName(ctx, "does-not-exist")
	if err != nil {
		t.Fatalf("GetProxyProviderConfigByName(missing) unexpected error: %v", err)
	}
	if missingByName != nil {
		t.Fatalf("GetProxyProviderConfigByName(missing) = %+v, want nil", missingByName)
	}

	// 3. ListProxyProviderConfigs
	allAlice, err := repo.ListProxyProviderConfigs(ctx, "alice")
	if err != nil {
		t.Fatalf("ListProxyProviderConfigs: %v", err)
	}
	if len(allAlice) != 2 {
		t.Fatalf("ListProxyProviderConfigs len = %d, want 2", len(allAlice))
	}
	assertProxyProviderConfigMatches(t, &allAlice[0], mmwCfg, mmwID)
	assertProxyProviderConfigMatches(t, &allAlice[1], clientCfg, clientID)

	// 4. ListMMWProxyProviderConfigs
	mmwList, err := repo.ListMMWProxyProviderConfigs(ctx)
	if err != nil {
		t.Fatalf("ListMMWProxyProviderConfigs: %v", err)
	}
	if len(mmwList) != 1 {
		t.Fatalf("ListMMWProxyProviderConfigs len = %d, want 1", len(mmwList))
	}
	assertProxyProviderConfigMatches(t, &mmwList[0], mmwCfg, mmwID)

	// 5. Nil repository guards
	var nilRepo *TrafficRepository
	if _, err := nilRepo.GetProxyProviderConfig(ctx, mmwID); err == nil {
		t.Fatal("expected error from nilRepo.GetProxyProviderConfig")
	}
	if _, err := nilRepo.GetProxyProviderConfigByName(ctx, "provider-mmw"); err == nil {
		t.Fatal("expected error from nilRepo.GetProxyProviderConfigByName")
	}
	if _, err := nilRepo.ListProxyProviderConfigs(ctx, "alice"); err == nil {
		t.Fatal("expected error from nilRepo.ListProxyProviderConfigs")
	}
	if _, err := nilRepo.ListProxyProviderConfigsBySubscription(ctx, subID, "alice"); err == nil {
		t.Fatal("expected error from nilRepo.ListProxyProviderConfigsBySubscription")
	}
	if _, err := nilRepo.ListMMWProxyProviderConfigs(ctx); err == nil {
		t.Fatal("expected error from nilRepo.ListMMWProxyProviderConfigs")
	}
}

func assertProxyProviderConfigMatches(t *testing.T, got, want *ProxyProviderConfig, wantID int64) {
	t.Helper()
	if got.ID != wantID ||
		got.Username != want.Username ||
		got.ExternalSubscriptionID != want.ExternalSubscriptionID ||
		got.Name != want.Name ||
		got.Type != want.Type ||
		got.Interval != want.Interval ||
		got.Proxy != want.Proxy ||
		got.SizeLimit != want.SizeLimit ||
		got.Header != want.Header ||
		got.HealthCheckEnabled != want.HealthCheckEnabled ||
		got.HealthCheckURL != want.HealthCheckURL ||
		got.HealthCheckInterval != want.HealthCheckInterval ||
		got.HealthCheckTimeout != want.HealthCheckTimeout ||
		got.HealthCheckLazy != want.HealthCheckLazy ||
		got.HealthCheckExpectedStatus != want.HealthCheckExpectedStatus ||
		got.Filter != want.Filter ||
		got.ExcludeFilter != want.ExcludeFilter ||
		got.ExcludeType != want.ExcludeType ||
		got.GeoIPFilter != want.GeoIPFilter ||
		got.Override != want.Override ||
		got.ProcessMode != want.ProcessMode {
		t.Fatalf("ProxyProviderConfig mismatch:\ngot:  %+v\nwant: %+v (id=%d)", got, want, wantID)
	}
}
