package handler

import (
	"slices"
	"strings"
	"testing"
)

func TestParseRelayGroups_ClashAndSingboxOptions(t *testing.T) {
	raw := []map[string]any{
		{
			"name":      "  RG-Trim  ",
			"proxies":   []any{"A", "B"},
			"url":       "   ",
			"interval":  "600",
			"tolerance": "80",
		},
		{
			"name":      "RG-Zero",
			"proxies":   []string{"A"},
			"url":       "https://example.com/204",
			"interval":  0,
			"tolerance": -5,
		},
		{
			"name":    "Existing",
			"proxies": []string{"A"},
		},
	}

	t.Run("Clash options trim names, guard whitespace URLs, and parse positive flexible ints", func(t *testing.T) {
		alive := map[string]bool{"Existing": true}
		relays := parseRelayGroups(raw, alive, relayGroupParseOptions{
			trimStrings:            true,
			parseIntervalFlexible:  true,
			parseToleranceFlexible: true,
		})
		if len(relays) != 2 {
			t.Fatalf("expected 2 relays, got %d", len(relays))
		}
		if relays[0].name != "RG-Trim" || relays[0].url != "https://www.gstatic.com/generate_204" || relays[0].interval != 600 || relays[0].tolerance != 80 {
			t.Fatalf("unexpected Clash relay[0]: %+v", relays[0])
		}
		if relays[1].name != "RG-Zero" || relays[1].url != "https://example.com/204" || relays[1].interval != 300 || relays[1].tolerance != 50 {
			t.Fatalf("unexpected Clash relay[1] (non-positive values should keep defaults): %+v", relays[1])
		}
		if !alive["RG-Trim"] || !alive["RG-Zero"] {
			t.Fatalf("expected alive map to register parsed relay names: %+v", alive)
		}
	})

	t.Run("sing-box options skip trimming and positive guard, keep tolerance 50", func(t *testing.T) {
		alive := map[string]bool{"Existing": true}
		relays := parseRelayGroups(raw, alive, relayGroupParseOptions{})
		if len(relays) != 2 {
			t.Fatalf("expected 2 relays, got %d", len(relays))
		}
		if relays[0].name != "  RG-Trim  " || relays[0].url != "   " || relays[0].interval != 300 || relays[0].tolerance != 50 {
			t.Fatalf("unexpected sing-box relay[0]: %+v", relays[0])
		}
		if relays[1].name != "RG-Zero" || relays[1].interval != 0 || relays[1].tolerance != 50 {
			t.Fatalf("unexpected sing-box relay[1]: %+v", relays[1])
		}
	})
}

func TestPruneRelayGraph_ChainedSelfReferenceDanglingAndNoInputMutation(t *testing.T) {
	origMembersA := []string{"RG-A", "Missing"}
	origMembersB := []string{"RG-A"}
	origMembersGood := []string{"Entry-1", "RG-Good", "Missing"}

	alive := map[string]bool{
		"Entry-1":  true,
		"Landing":  true,
		"Cascaded": true,
	}
	relays := parseRelayGroups([]map[string]any{
		{"name": "RG-A", "proxies": origMembersA},
		{"name": "RG-B", "proxies": origMembersB},
		{"name": "RG-Good", "proxies": origMembersGood},
	}, alive, relayGroupParseOptions{})

	droppedEntry := false
	droppedLanding := false
	droppedCascaded := false
	nodes := []relayPruneNode{
		{name: "Entry-1", data: map[string]any{}, dropped: &droppedEntry},
		{name: "Landing", data: map[string]any{"detour": "RG-Good"}, dropped: &droppedLanding},
		{name: "Cascaded", data: map[string]any{"detour": "RG-B"}, dropped: &droppedCascaded},
	}

	var droppedLog []string
	pruneRelayGraph(relays, nodes, alive, "detour", func(name, ref string) {
		droppedLog = append(droppedLog, name+"->"+ref)
	})

	if !relays[0].dead || !relays[1].dead || relays[2].dead {
		t.Fatalf("unexpected relay dead states: A=%v B=%v Good=%v", relays[0].dead, relays[1].dead, relays[2].dead)
	}
	if !slices.Equal(relays[2].members, []string{"Entry-1"}) {
		t.Fatalf("expected RG-Good surviving members [Entry-1], got %v", relays[2].members)
	}
	if droppedEntry || droppedLanding || !droppedCascaded {
		t.Fatalf("unexpected node dropped states: entry=%v landing=%v cascaded=%v", droppedEntry, droppedLanding, droppedCascaded)
	}
	if !slices.Equal(droppedLog, []string{"Cascaded->RG-B"}) {
		t.Fatalf("unexpected droppedLog: %v", droppedLog)
	}
	if alive["RG-A"] || alive["RG-B"] || alive["Cascaded"] || !alive["RG-Good"] || !alive["Landing"] {
		t.Fatalf("unexpected alive map after pruning: %+v", alive)
	}
	// Verify original input member slices were not mutated in place.
	if !slices.Equal(origMembersA, []string{"RG-A", "Missing"}) || !slices.Equal(origMembersGood, []string{"Entry-1", "RG-Good", "Missing"}) {
		t.Fatalf("input member slices were mutated: A=%v Good=%v", origMembersA, origMembersGood)
	}
}

func TestBuildBuiltinClashConfig_RelayPruning(t *testing.T) {
	proxies := []map[string]any{
		{"name": "Entry-A", "type": "ss", "server": "1.1.1.1", "port": 443, "cipher": "aes-128-gcm", "password": "pw"},
		{"name": "Landing-OK", "type": "ss", "server": "2.2.2.2", "port": 443, "cipher": "aes-128-gcm", "password": "pw", "dialer-proxy": "RG-Valid"},
		{"name": "Landing-Orphan", "type": "ss", "server": "3.3.3.3", "port": 443, "cipher": "aes-128-gcm", "password": "pw", "dialer-proxy": "RG-Empty"},
		{"name": "Landing-Dangling", "type": "ss", "server": "4.4.4.4", "port": 443, "cipher": "aes-128-gcm", "password": "pw", "dialer-proxy": "NoSuchProxy"},
	}
	relayGroups := []map[string]any{
		{"name": "RG-Valid", "proxies": []string{"Entry-A", "Missing"}, "url": "https://example.com/204", "interval": "120", "tolerance": "30"},
		{"name": "RG-Empty", "proxies": []string{"Missing"}},
	}

	configMap, _, err := buildBuiltinClashConfig(proxies, relayGroups, true)
	if err != nil {
		t.Fatalf("buildBuiltinClashConfig failed: %v", err)
	}

	proxyNames := make(map[string]bool)
	proxiesAny, _ := configMap["proxies"].([]any)
	for _, rawProxy := range proxiesAny {
		p, _ := rawProxy.(map[string]any)
		if name, ok := p["name"].(string); ok {
			proxyNames[name] = true
		}
	}
	if !proxyNames["Entry-A"] || !proxyNames["Landing-OK"] {
		t.Fatalf("expected Entry-A and Landing-OK in output proxies, got %v", proxyNames)
	}
	if proxyNames["Landing-Orphan"] || proxyNames["Landing-Dangling"] {
		t.Fatalf("expected orphan and dangling proxies to be pruned, got %v", proxyNames)
	}

	proxyGroupsAny, _ := configMap["proxy-groups"].([]any)
	var foundValidRG map[string]any
	for _, rawGroup := range proxyGroupsAny {
		g, _ := rawGroup.(map[string]any)
		name, _ := g["name"].(string)
		if name == "RG-Empty" {
			t.Fatalf("empty relay group RG-Empty should have been pruned")
		}
		if name == "RG-Valid" {
			foundValidRG = g
		}
	}
	if foundValidRG == nil {
		t.Fatalf("expected RG-Valid in proxy-groups: %+v", proxyGroupsAny)
	}
	if foundValidRG["url"] != "https://example.com/204" || foundValidRG["interval"] != 120 || foundValidRG["tolerance"] != 30 {
		t.Fatalf("unexpected RG-Valid fields: %+v", foundValidRG)
	}
	members := relayGroupMembers(foundValidRG)
	if strings.Join(members, ",") != "Entry-A" {
		t.Fatalf("expected RG-Valid members [Entry-A], got %v", members)
	}
}
