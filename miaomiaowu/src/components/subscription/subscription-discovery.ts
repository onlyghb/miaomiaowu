const EXPIRING_SOON_DAYS = 7

const EXPIRING_SOON_MS = EXPIRING_SOON_DAYS * 24 * 60 * 60 * 1000

type SubscriptionStatus = 'active' | 'expiring' | 'expired'

export type SubscriptionStatusFilter = 'all' | SubscriptionStatus

type SubscriptionSearchable = {
  name: string
  description?: string | null
  filename?: string | null
  file_short_code?: string | null
  custom_short_code?: string | null
  expire_at?: string | null
  template_filename?: string | null
}

export function getSubscriptionStatus(
  expireAt: string | null | undefined,
  now: Date = new Date()
): SubscriptionStatus {
  if (!expireAt) return 'active'
  const expireMs = new Date(expireAt).getTime()
  if (Number.isNaN(expireMs)) return 'active'
  const nowMs = now.getTime()
  if (expireMs < nowMs) return 'expired'
  if (expireMs - nowMs <= EXPIRING_SOON_MS) return 'expiring'
  return 'active'
}

export function matchesSubscriptionFilter(
  file: SubscriptionSearchable,
  query: string,
  statusFilter: SubscriptionStatusFilter,
  now: Date = new Date()
): boolean {
  const status = getSubscriptionStatus(file.expire_at, now)
  if (statusFilter !== 'all' && status !== statusFilter) {
    return false
  }

  const normalizedQuery = query.trim().toLowerCase()
  if (!normalizedQuery) return true

  const haystack = [
    file.name,
    file.description,
    file.filename,
    file.template_filename,
    file.custom_short_code,
    file.file_short_code,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()

  return haystack.includes(normalizedQuery)
}

export function getNextRadioIndex(
  currentIndex: number,
  key: string,
  length: number
): number | null {
  if (length <= 0) return null
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (currentIndex + 1) % length
    case 'ArrowLeft':
    case 'ArrowUp':
      return (currentIndex - 1 + length) % length
    case 'Home':
      return 0
    case 'End':
      return length - 1
    default:
      return null
  }
}

export function areUsernameSetsEqual(a: string[], b: string[]): boolean {
  const setA = new Set(a)
  const setB = new Set(b)
  if (setA.size !== setB.size) return false
  for (const name of setA) {
    if (!setB.has(name)) return false
  }
  return true
}
