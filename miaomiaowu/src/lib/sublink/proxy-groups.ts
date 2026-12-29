import { api } from '@/lib/api'
import type { ProxyGroupCategory } from '@/lib/sublink/types'

/**
 * Fetch proxy group categories from the API
 * @returns Promise of proxy group categories array
 */
export async function fetchProxyGroupCategories(): Promise<
  ProxyGroupCategory[]
> {
  try {
    const response = await api.get<ProxyGroupCategory[]>('/api/proxy-groups')
    return response.data ?? []
  } catch (error) {
    console.error('Failed to fetch proxy group categories:', error)
    throw error
  }
}

/**
 * Sync proxy group categories from remote source (GitHub)
 * @param sourceUrl - Optional custom source URL, defaults to environment config
 * @returns Promise of sync result
 */
export async function syncProxyGroupCategories(
  sourceUrl?: string
): Promise<{ message: string; timestamp: string }> {
  try {
    const response = await api.post<{ message: string; timestamp: string }>(
      '/api/admin/proxy-groups/sync',
      sourceUrl ? { source_url: sourceUrl } : {}
    )
    return response.data
  } catch (error) {
    console.error('Failed to sync proxy group categories:', error)
    throw error
  }
}
