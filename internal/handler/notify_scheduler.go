package handler

import (
	"context"
	"fmt"
	"strings"
	"time"

	"miaomiaowu/internal/logger"
	"miaomiaowu/internal/notify"
	"miaomiaowu/internal/storage"
)

func StartNotifyScheduler(ctx context.Context, repo *storage.TrafficRepository) {
	ticker := time.NewTicker(1 * time.Minute)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			n := GetNotifier()
			if n == nil {
				continue
			}
			cfg := n.GetConfig()

			if cfg.NotifyExpiry && now.Format("15:04") == "09:00" {
				go sendExpiryNotification(ctx, repo, n)
			}
		}
	}
}

func sendExpiryNotification(ctx context.Context, repo *storage.TrafficRepository, n *notify.Notifier) {
	files, err := repo.ListSubscribeFiles(ctx)
	if err != nil {
		logger.Warn("[Notify] 获取订阅文件失败", "error", err)
		return
	}

	now := time.Now()
	threeDaysLater := now.Add(3 * 24 * time.Hour)

	var lines []string
	for _, f := range files {
		if f.ExpireAt == nil {
			continue
		}
		if f.ExpireAt.After(now) && f.ExpireAt.Before(threeDaysLater) {
			days := int(f.ExpireAt.Sub(now).Hours() / 24)
			lines = append(lines, fmt.Sprintf("• %s: %d 天后到期", f.Name, days))
		}
	}

	if len(lines) == 0 {
		return
	}

	msg := strings.Join(lines, "\n")
	_ = n.Send(ctx, notify.Event{
		Type:    notify.EventExpiry,
		Title:   "订阅即将到期",
		Message: msg,
	})
}
