import { type QueryClient } from '@tanstack/react-query'
import { redirect } from '@tanstack/react-router'
import { useAuthStore } from '@/stores/auth-store'
import {
  PROFILE_QUERY_KEY,
  profileQueryFn,
  type ProfileResponse,
} from '@/lib/profile'

type GuardRedirectTarget = NonNullable<Parameters<typeof redirect>[0]['to']>

interface RequireAuthOptions {
  redirectTo?: GuardRedirectTarget
  replace?: boolean
}

interface LoadProfileOrRedirectOptions {
  missingTokenRedirect?: GuardRedirectTarget
  errorRedirect?: GuardRedirectTarget
  checkToken?: boolean
  fetchMode?: 'fetch' | 'ensure'
}

interface RequireAdminOptions extends LoadProfileOrRedirectOptions {
  nonAdminRedirect?: GuardRedirectTarget
}

export function requireAuth(options: RequireAuthOptions = {}): void {
  const { redirectTo = '/', replace } = options
  const token = useAuthStore.getState().auth.accessToken
  if (!token) {
    throw redirect(
      replace !== undefined ? { to: redirectTo, replace } : { to: redirectTo }
    )
  }
}

export async function loadProfileOrRedirect(
  queryClient: QueryClient,
  options: LoadProfileOrRedirectOptions = {}
): Promise<ProfileResponse> {
  const {
    missingTokenRedirect = '/login',
    errorRedirect = '/login',
    checkToken = true,
    fetchMode = 'fetch',
  } = options

  if (checkToken) {
    requireAuth({ redirectTo: missingTokenRedirect })
  }

  try {
    if (fetchMode === 'ensure') {
      return await queryClient.ensureQueryData({
        queryKey: PROFILE_QUERY_KEY,
        queryFn: profileQueryFn,
      })
    }
    return await queryClient.fetchQuery({
      queryKey: PROFILE_QUERY_KEY,
      queryFn: profileQueryFn,
    })
  } catch {
    throw redirect({ to: errorRedirect })
  }
}

export async function requireAdmin(
  queryClient: QueryClient,
  options: RequireAdminOptions = {}
): Promise<ProfileResponse> {
  const { nonAdminRedirect = '/', ...loadOptions } = options
  const profile = await loadProfileOrRedirect(queryClient, loadOptions)
  if (!profile?.is_admin) {
    throw redirect({ to: nonAdminRedirect })
  }
  return profile
}
