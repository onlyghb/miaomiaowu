package handler

import (
	"testing"
	"time"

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
