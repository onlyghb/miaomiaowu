import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'

interface BackendVersionInfo {
  current_version: string
  current_commit?: string
  current_build_time?: string
  update_repo: string
  release_url: string
}

interface BackendUpdateCheckInfo extends BackendVersionInfo {
  latest_version: string
  latest_commit?: string
  latest_tag?: string
  has_update: boolean
  download_url: string
  checksum_url?: string
  checksum_available: boolean
  release_notes: string
}

export function formatVersionDisplay(version: string): string {
  const trimmed = version.trim()
  if (!trimmed) return ''
  if (/^\d/.test(trimmed)) {
    return `v${trimmed}`
  }
  return trimmed
}

interface UseVersionCheckOptions {
  isAdmin?: boolean
  enabled?: boolean
}

export function useVersionCheck(options?: UseVersionCheckOptions) {
  const enabled = options?.enabled ?? true
  const isAdmin = options?.isAdmin ?? false

  const { data: versionData } = useQuery({
    queryKey: ['app-version'],
    queryFn: async () => {
      const response = await api.get<BackendVersionInfo>('/api/version')
      return response.data
    },
    enabled,
    staleTime: 1000 * 60 * 60, // 1 hour
    gcTime: 1000 * 60 * 60 * 24, // 24 hours
    retry: 1,
    refetchOnWindowFocus: false,
  })

  const { data: updateData } = useQuery({
    queryKey: ['version-check'],
    queryFn: async () => {
      try {
        const response = await api.get<BackendUpdateCheckInfo>(
          '/api/admin/update/check'
        )
        return response.data
      } catch {
        return null
      }
    },
    enabled: enabled && isAdmin,
    staleTime: 1000 * 60 * 60, // 1 hour
    gcTime: 1000 * 60 * 60 * 24, // 24 hours
    retry: 1,
    refetchOnWindowFocus: false,
  })

  const currentVersion =
    updateData?.current_version || versionData?.current_version || ''
  const currentCommit =
    updateData?.current_commit || versionData?.current_commit || ''
  const latestVersion = updateData?.latest_version || currentVersion
  const latestCommit = updateData?.latest_commit || ''
  const releaseUrl = updateData?.release_url || versionData?.release_url || ''

  return {
    currentVersion,
    currentCommit,
    latestVersion,
    latestCommit,
    hasUpdate: isAdmin ? Boolean(updateData?.has_update) : false,
    releaseUrl,
  }
}
