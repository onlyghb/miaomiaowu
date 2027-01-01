package handler

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"miaomiaowu/internal/speedtest"
	"miaomiaowu/internal/storage"
)

func TestFilterProbeRemovedNodes(t *testing.T) {
	store := NewNodeProbeStore(0)
	SetNodeProbeStore(store)
	defer SetNodeProbeStore(nil)

	nodes := []storage.Node{
		{ID: 1, NodeName: "A", Enabled: true},
		{ID: 2, NodeName: "B", Enabled: true},
		{ID: 3, NodeName: "C", Enabled: false},
	}
	// 没有摘掉的:原样
	if got := filterProbeRemovedNodes(nodes); len(got) != 3 {
		t.Fatalf("无摘除时不该过滤,得到 %d 个", len(got))
	}
	store.Record(1, 0, false, "master")
	store.MarkRemoved(1, "A", true)
	got := filterProbeRemovedNodes(nodes)
	if len(got) != 2 || got[0].ID != 2 || got[1].ID != 3 {
		t.Fatalf("应只去掉 A,得到 %+v", got)
	}
	// 启用的节点会被全部去掉:不过滤
	store.Record(2, 0, false, "master")
	store.MarkRemoved(2, "B", true)
	if got := filterProbeRemovedNodes(nodes); len(got) != 3 {
		t.Fatalf("会剔光启用节点时应原样返回,得到 %d 个", len(got))
	}
	// 功能关闭:全部放回
	store.ClearRemoved()
	if len(store.RemovedNodes()) != 0 {
		t.Fatal("ClearRemoved 后不该还有摘掉的节点")
	}
}

func TestReconcileRemoval(t *testing.T) {
	store := NewNodeProbeStore(0)
	s := &NodeProbeScheduler{store: store}
	target := storage.ProbeTargetNode{ID: 9, NodeName: "N"}

	// 两次失败 → 阈值 0 分钟 → 立刻摘掉
	store.Record(9, 0, false, "master")
	st := store.Record(9, 0, false, "master")
	s.reconcileRemoval(target, st, nodeProbeRemoveConfig{Enabled: true, Minutes: 0})
	if got := store.RemovedNodes(); got[9] != "N" {
		t.Fatalf("应被摘掉,实际 %v", got)
	}

	// 阈值 30 分钟:刚掉线不到 30 分钟 → 不摘。先放回再验证。
	store.MarkRemoved(9, "N", false)
	st, _ = nodeProbeSnapshot(store, 9)
	s.reconcileRemoval(target, st, nodeProbeRemoveConfig{Enabled: true, Minutes: 30})
	if len(store.RemovedNodes()) != 0 {
		t.Fatal("掉线未满阈值不该被摘掉")
	}
	// 把采样时间倒拨 31 分钟,模拟已掉线很久
	store.mu.Lock()
	for i := range store.data[9].Samples {
		store.data[9].Samples[i].At = time.Now().Add(-31 * time.Minute).Unix()
	}
	store.mu.Unlock()
	st, _ = nodeProbeSnapshot(store, 9)
	s.reconcileRemoval(target, st, nodeProbeRemoveConfig{Enabled: true, Minutes: 30})
	if len(store.RemovedNodes()) != 1 {
		t.Fatal("掉线满阈值应被摘掉")
	}

	// 恢复 → 放回
	st = store.Record(9, 40, true, "master")
	s.reconcileRemoval(target, st, nodeProbeRemoveConfig{Enabled: true})
	if len(store.RemovedNodes()) != 0 {
		t.Fatal("恢复后应放回订阅")
	}

	// 功能关闭时即使不可用也要放回
	store.Record(9, 0, false, "master")
	store.Record(9, 0, false, "master")
	store.MarkRemoved(9, "N", true)
	st, _ = nodeProbeSnapshot(store, 9)
	s.reconcileRemoval(target, st, nodeProbeRemoveConfig{Enabled: false})
	if len(store.RemovedNodes()) != 0 {
		t.Fatal("功能关闭后应放回订阅")
	}
}

func TestResolveSpeedtestNodeGraph_ChainRelayPrecedenceAndErrors(t *testing.T) {
	repo := relayTestRepo(t)
	ctx := context.Background()

	entry, err := repo.CreateNode(ctx, storage.Node{
		Username:      "admin",
		NodeName:      "entry-node",
		Protocol:      "http",
		SingboxConfig: `{"type":"http","tag":"entry-node","server":"127.0.0.1","server_port":18080}`,
		Enabled:       true,
	})
	if err != nil {
		t.Fatalf("create entry: %v", err)
	}
	relayA, err := repo.CreateNode(ctx, storage.Node{
		Username:      "admin",
		NodeName:      "relay-a",
		Protocol:      "http",
		SingboxConfig: `{"type":"http","tag":"relay-a","server":"127.0.0.1","server_port":18081}`,
		Enabled:       true,
	})
	if err != nil {
		t.Fatalf("create relayA: %v", err)
	}
	disabledEntry, err := repo.CreateNode(ctx, storage.Node{
		Username:      "admin",
		NodeName:      "disabled-entry",
		Protocol:      "http",
		SingboxConfig: `{"type":"http","tag":"disabled-entry","server":"127.0.0.1","server_port":18082}`,
		Enabled:       false,
	})
	if err != nil {
		t.Fatalf("create disabledEntry: %v", err)
	}

	// 1. Relay group takes precedence over ChainProxyNodeID when both are populated on struct.
	bothTarget := storage.Node{
		ID:                9001,
		Username:          "admin",
		NodeName:          "landing-both",
		Protocol:          "http",
		SingboxConfig:     `{"type":"http","tag":"landing-both","server":"127.0.0.1","server_port":18083}`,
		Enabled:           true,
		ChainProxyNodeID:  &entry.ID,
		RelayGroupName:    "RG-1",
		RelayGroupNodeIDs: []int64{relayA.ID},
	}
	g, err := resolveSpeedtestNodeGraph(ctx, repo, bothTarget)
	if err != nil {
		t.Fatalf("resolveSpeedtestNodeGraph(both): %v", err)
	}
	if !strings.Contains(g.TargetConfig, `"detour":"RG-1"`) {
		t.Fatalf("expected relay group RG-1 to take precedence over ChainProxyNodeID, got: %s", g.TargetConfig)
	}
	if len(g.RelayGroups) != 1 || g.RelayGroups[0].Tag != "RG-1" {
		t.Fatalf("expected 1 relay group RG-1, got: %+v", g.RelayGroups)
	}

	// 2. Disabled upstream hop must fail fast (never fall back to direct).
	disabledTarget := storage.Node{
		ID:               9002,
		Username:         "admin",
		NodeName:         "landing-disabled-hop",
		Protocol:         "http",
		SingboxConfig:    `{"type":"http","tag":"landing-disabled-hop","server":"127.0.0.1","server_port":18083}`,
		Enabled:          true,
		ChainProxyNodeID: &disabledEntry.ID,
	}
	if _, err := resolveSpeedtestNodeGraph(ctx, repo, disabledTarget); err == nil || !strings.Contains(err.Error(), "已禁用") {
		t.Fatalf("expected disabled upstream error, got: %v", err)
	}

	// 3. Missing upstream hop ID must fail fast.
	missingID := int64(999999)
	missingTarget := storage.Node{
		ID:               9003,
		Username:         "admin",
		NodeName:         "landing-missing-hop",
		Protocol:         "http",
		SingboxConfig:    `{"type":"http","tag":"landing-missing-hop","server":"127.0.0.1","server_port":18083}`,
		Enabled:          true,
		ChainProxyNodeID: &missingID,
	}
	if _, err := resolveSpeedtestNodeGraph(ctx, repo, missingTarget); err == nil || !strings.Contains(err.Error(), "不存在") {
		t.Fatalf("expected missing upstream error, got: %v", err)
	}
}

func TestReconcileRemoval_HealthyChainedNodeNotEvicted(t *testing.T) {
	repo := relayTestRepo(t)
	ctx := context.Background()

	// Local target HTTP 204 endpoint.
	targetSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	defer targetSrv.Close()

	// Local entry HTTP CONNECT proxy that tracks hits.
	var entryHits atomic.Int64
	entryProxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		entryHits.Add(1)
		if r.Method == http.MethodConnect {
			dst, err := net.DialTimeout("tcp", r.Host, 3*time.Second)
			if err != nil {
				http.Error(w, err.Error(), http.StatusBadGateway)
				return
			}
			hj, ok := w.(http.Hijacker)
			if !ok {
				_ = dst.Close()
				return
			}
			cc, _, err := hj.Hijack()
			if err != nil {
				_ = dst.Close()
				return
			}
			_, _ = cc.Write([]byte("HTTP/1.1 200 Connection Established\r\n\r\n"))
			go func() { defer dst.Close(); defer cc.Close(); _, _ = io.Copy(dst, cc) }()
			go func() { defer dst.Close(); defer cc.Close(); _, _ = io.Copy(cc, dst) }()
			return
		}
		outReq := r.Clone(r.Context())
		outReq.RequestURI = ""
		resp, err := http.DefaultTransport.RoundTrip(outReq)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		w.WriteHeader(resp.StatusCode)
		_, _ = io.Copy(w, resp.Body)
	}))
	defer entryProxy.Close()
	entryAddr := entryProxy.Listener.Addr().(*net.TCPAddr)

	// Landing HTTP proxy that also forwards to target.
	landingProxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		outReq := r.Clone(r.Context())
		outReq.RequestURI = ""
		resp, err := http.DefaultTransport.RoundTrip(outReq)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		w.WriteHeader(resp.StatusCode)
		_, _ = io.Copy(w, resp.Body)
	}))
	defer landingProxy.Close()
	landingAddr := landingProxy.Listener.Addr().(*net.TCPAddr)

	entryNode, err := repo.CreateNode(ctx, storage.Node{
		Username:      "admin",
		NodeName:      "entry-ok",
		Protocol:      "http",
		SingboxConfig: fmt.Sprintf(`{"type":"http","tag":"entry-ok","server":%q,"server_port":%d}`, entryAddr.IP.String(), entryAddr.Port),
		Enabled:       true,
	})
	if err != nil {
		t.Fatalf("create entry node: %v", err)
	}
	landingNode, err := repo.CreateNode(ctx, storage.Node{
		Username:         "admin",
		NodeName:         "landing-chained",
		Protocol:         "http",
		SingboxConfig:    fmt.Sprintf(`{"type":"http","tag":"landing-chained","server":%q,"server_port":%d}`, landingAddr.IP.String(), landingAddr.Port),
		Enabled:          true,
		ChainProxyNodeID: &entryNode.ID,
	})
	if err != nil {
		t.Fatalf("create landing node: %v", err)
	}

	graph, err := resolveSpeedtestNodeGraph(ctx, repo, landingNode)
	if err != nil {
		t.Fatalf("resolveSpeedtestNodeGraph: %v", err)
	}
	res, err := speedtest.RunNodeTest(ctx, graph.TargetConfig, speedtest.Options{
		LatencyOnly:     true,
		LatencyTimeout:  nodeProbeLatencyTimeout,
		SkipEgressIP:    true,
		FailFast:        true,
		ResourceKind:    graph.ResourceKind,
		TargetTag:       graph.TargetTag,
		Upstreams:       graph.Upstreams,
		RelayGroups:     graph.RelayGroups,
		LatencyProbeURL: targetSrv.URL + "/204",
	})
	if err != nil || res.LatencyMs <= 0 {
		t.Fatalf("expected healthy chained probe to succeed, err=%v res=%+v", err, res)
	}
	if entryHits.Load() == 0 {
		t.Fatal("expected probe traffic to traverse entry-ok upstream hop")
	}

	store := NewNodeProbeStore(0)
	s := &NodeProbeScheduler{repo: repo, store: store}
	target := storage.ProbeTargetNode{
		ID:               landingNode.ID,
		NodeName:         landingNode.NodeName,
		ChainProxyNodeID: landingNode.ChainProxyNodeID,
	}
	// Record two consecutive healthy probes and run reconcileRemoval with aggressive 0-min threshold.
	store.Record(target.ID, res.LatencyMs, true, "master")
	st := store.Record(target.ID, res.LatencyMs, true, "master")
	s.reconcileRemoval(target, st, nodeProbeRemoveConfig{Enabled: true, Minutes: 0})
	if removed := store.RemovedNodes(); len(removed) != 0 {
		t.Fatalf("healthy chained node should not be evicted, got removed=%v", removed)
	}
}
