package handler

import "strings"

type relayGroup struct {
	name      string
	members   []string
	url       string
	interval  int
	tolerance int
	dead      bool
}

type relayGroupParseOptions struct {
	trimStrings            bool
	parseIntervalFlexible  bool
	parseToleranceFlexible bool
}

type relayPruneNode struct {
	name    string
	data    map[string]any
	dropped *bool
}

// relayGroupMembers 取中转组成员名。生成路径给的是 []string,
// 这里同时容忍 []any(比如从 YAML/JSON 反解出来的组),免得静默得到一个空组。
func relayGroupMembers(group map[string]any) []string {
	switch v := group["proxies"].(type) {
	case []string:
		return v
	case []any:
		out := make([]string, 0, len(v))
		for _, item := range v {
			if s, ok := item.(string); ok && s != "" {
				out = append(out, s)
			}
		}
		return out
	}
	return nil
}

// parseRelayGroups parses raw relay group maps into relayGroup entries and registers
// accepted group names in alive.
func parseRelayGroups(relayGroups []map[string]any, alive map[string]bool, opts relayGroupParseOptions) []*relayGroup {
	var relays []*relayGroup
	for _, g := range relayGroups {
		name, _ := g["name"].(string)
		if opts.trimStrings {
			name = strings.TrimSpace(name)
		}
		if name == "" || alive[name] {
			continue
		}
		rg := &relayGroup{
			name:      name,
			members:   relayGroupMembers(g),
			url:       "https://www.gstatic.com/generate_204",
			interval:  300,
			tolerance: 50,
		}
		if u, _ := g["url"].(string); (opts.trimStrings && strings.TrimSpace(u) != "") || (!opts.trimStrings && u != "") {
			rg.url = u
		}
		if opts.parseIntervalFlexible {
			if iv := intValFromAny(g["interval"]); iv > 0 {
				rg.interval = iv
			}
		} else {
			switch n := g["interval"].(type) {
			case int:
				rg.interval = n
			case int64:
				rg.interval = int(n)
			case float64:
				rg.interval = int(n)
			}
		}
		if opts.parseToleranceFlexible {
			if tol := intValFromAny(g["tolerance"]); tol > 0 {
				rg.tolerance = tol
			}
		}
		alive[name] = true
		relays = append(relays, rg)
	}
	return relays
}

// pruneRelayGraph runs fixed-point pruning over relay groups and nodes referencing
// upstream proxies via refKey (e.g. "dialer-proxy" or "detour"). It mutates alive
// and node dropped flags in place without mutating input member slices.
func pruneRelayGraph(relays []*relayGroup, nodes []relayPruneNode, alive map[string]bool, refKey string, onDrop func(name, ref string)) {
	for changed := true; changed; {
		changed = false
		for _, rg := range relays {
			if rg.dead {
				continue
			}
			kept := make([]string, 0, len(rg.members))
			for _, m := range rg.members {
				if alive[m] && m != rg.name {
					kept = append(kept, m)
				}
			}
			rg.members = kept
			if len(kept) == 0 {
				rg.dead = true
				delete(alive, rg.name)
				changed = true
			}
		}
		for _, n := range nodes {
			if *n.dropped {
				continue
			}
			if ref, _ := n.data[refKey].(string); ref != "" && !alive[ref] {
				if onDrop != nil {
					onDrop(n.name, ref)
				}
				*n.dropped = true
				delete(alive, n.name)
				changed = true
			}
		}
	}
}
