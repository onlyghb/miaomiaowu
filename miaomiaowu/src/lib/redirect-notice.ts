import { toast } from 'sonner'

interface RedirectNotice {
  id: string
  message: string
  type?: 'info' | 'success' | 'warning' | 'error'
}

const pendingNotices = new Map<string, RedirectNotice>()

/**
 * Queue a toast notice during route `beforeLoad` redirects so it is flushed
 * after `<Toaster />` mounts in `RootComponent`. Deduplicated by `id`.
 */
export function enqueueRedirectNotice(notice: RedirectNotice): void {
  pendingNotices.set(notice.id, notice)
}

/**
 * Flush all queued redirect notices via Sonner. Safe under React StrictMode
 * because the queue is drained immediately and each toast carries its `id`.
 */
export function flushRedirectNotices(): void {
  if (pendingNotices.size === 0) return
  const notices = Array.from(pendingNotices.values())
  pendingNotices.clear()

  for (const notice of notices) {
    const kind = notice.type ?? 'info'
    toast[kind](notice.message, { id: notice.id })
  }
}

export function clearPendingRedirectNotices(): void {
  pendingNotices.clear()
}
