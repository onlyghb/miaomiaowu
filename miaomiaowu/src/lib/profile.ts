import { queryOptions, useQuery } from '@tanstack/react-query'
import { useAuthStore } from '@/stores/auth-store'
import { api } from '@/lib/api'

export interface ProfileResponse {
  username: string
  email: string
  nickname: string
  avatar_url: string
  role: string
  is_admin: boolean
}

export const PROFILE_QUERY_KEY = ['profile'] as const

export const PROFILE_STALE_TIME = 5 * 60 * 1000

export const profileQueryFn = async (): Promise<ProfileResponse> => {
  const response = await api.get('/api/user/profile')
  return response.data as ProfileResponse
}

export function profileQueryOptions() {
  return queryOptions({
    queryKey: PROFILE_QUERY_KEY,
    queryFn: profileQueryFn,
    staleTime: PROFILE_STALE_TIME,
  })
}

export function useProfileQuery(options?: { enabled?: boolean }) {
  const { auth } = useAuthStore()
  const enabled = options?.enabled ?? Boolean(auth.accessToken)
  return useQuery({
    ...profileQueryOptions(),
    enabled,
  })
}
