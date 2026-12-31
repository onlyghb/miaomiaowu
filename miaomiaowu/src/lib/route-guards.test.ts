import { QueryClient } from '@tanstack/react-query'
import { isRedirect } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '@/stores/auth-store'
import { api } from '@/lib/api'
import {
  PROFILE_QUERY_KEY,
  PROFILE_STALE_TIME,
  profileQueryFn,
  profileQueryOptions,
  type ProfileResponse,
} from '@/lib/profile'
import {
  loadProfileOrRedirect,
  requireAdmin,
  requireAuth,
} from '@/lib/route-guards'

const ADMIN_PROFILE: ProfileResponse = {
  username: 'admin',
  email: 'admin@example.com',
  nickname: 'Admin',
  avatar_url: '',
  role: 'admin',
  is_admin: true,
}

const USER_PROFILE: ProfileResponse = {
  username: 'alice',
  email: 'alice@example.com',
  nickname: 'Alice',
  avatar_url: '',
  role: 'user',
  is_admin: false,
}

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
}

async function catchThrown(fn: () => unknown): Promise<unknown> {
  try {
    await fn()
    return undefined
  } catch (err) {
    return err
  }
}

describe('profile query helpers', () => {
  it('exports shared query key, stale time, and queryOptions', () => {
    const opts = profileQueryOptions()
    expect(PROFILE_QUERY_KEY).toEqual(['profile'])
    expect(PROFILE_STALE_TIME).toBe(5 * 60 * 1000)
    expect(opts.queryKey).toEqual(PROFILE_QUERY_KEY)
    expect(opts.queryFn).toBe(profileQueryFn)
    expect(opts.staleTime).toBe(PROFILE_STALE_TIME)
  })
})

describe('route guards', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useAuthStore.getState().auth.reset()
  })

  describe('requireAuth', () => {
    it('redirects to / by default when access token is missing', async () => {
      const thrown = await catchThrown(() => requireAuth())
      expect(isRedirect(thrown)).toBe(true)
      if (isRedirect(thrown)) {
        expect(thrown.options.to).toBe('/')
        expect(thrown.options.replace).toBeUndefined()
      }
    })

    it('supports custom redirectTo and replace options', async () => {
      const thrown = await catchThrown(() =>
        requireAuth({ redirectTo: '/login', replace: true })
      )
      expect(isRedirect(thrown)).toBe(true)
      if (isRedirect(thrown)) {
        expect(thrown.options.to).toBe('/login')
        expect(thrown.options.replace).toBe(true)
      }
    })

    it('does not throw when access token is present', () => {
      useAuthStore.getState().auth.setAccessToken('valid-token')
      expect(() => requireAuth()).not.toThrow()
    })
  })

  describe('loadProfileOrRedirect', () => {
    it('redirects without calling API when token is missing and checkToken is true', async () => {
      const getSpy = vi.spyOn(api, 'get')
      const queryClient = createTestQueryClient()

      const thrown = await catchThrown(() =>
        loadProfileOrRedirect(queryClient, {
          missingTokenRedirect: '/login',
          errorRedirect: '/login',
          fetchMode: 'ensure',
        })
      )

      expect(isRedirect(thrown)).toBe(true)
      if (isRedirect(thrown)) {
        expect(thrown.options.to).toBe('/login')
      }
      expect(getSpy).not.toHaveBeenCalled()
    })

    it('fetches profile when checkToken is false even without token', async () => {
      const getSpy = vi
        .spyOn(api, 'get')
        .mockResolvedValueOnce({ data: ADMIN_PROFILE })
      const queryClient = createTestQueryClient()

      const profile = await loadProfileOrRedirect(queryClient, {
        checkToken: false,
        errorRedirect: '/login',
        fetchMode: 'fetch',
      })

      expect(profile).toEqual(ADMIN_PROFILE)
      expect(getSpy).toHaveBeenCalledWith('/api/user/profile')
    })

    it('reuses cached profile in ensure mode without refetching', async () => {
      useAuthStore.getState().auth.setAccessToken('valid-token')
      const getSpy = vi.spyOn(api, 'get')
      const queryClient = createTestQueryClient()
      queryClient.setQueryData(PROFILE_QUERY_KEY, USER_PROFILE)

      const profile = await loadProfileOrRedirect(queryClient, {
        fetchMode: 'ensure',
      })

      expect(profile).toEqual(USER_PROFILE)
      expect(getSpy).not.toHaveBeenCalled()
    })

    it('fetches fresh profile in fetch mode even when cached', async () => {
      useAuthStore.getState().auth.setAccessToken('valid-token')
      const getSpy = vi
        .spyOn(api, 'get')
        .mockResolvedValueOnce({ data: ADMIN_PROFILE })
      const queryClient = createTestQueryClient()
      queryClient.setQueryData(PROFILE_QUERY_KEY, USER_PROFILE)

      const profile = await loadProfileOrRedirect(queryClient, {
        fetchMode: 'fetch',
      })

      expect(profile).toEqual(ADMIN_PROFILE)
      expect(getSpy).toHaveBeenCalledTimes(1)
    })

    it('redirects to errorRedirect when profile fetch rejects', async () => {
      useAuthStore.getState().auth.setAccessToken('expired-token')
      vi.spyOn(api, 'get').mockRejectedValueOnce(new Error('401'))
      const queryClient = createTestQueryClient()

      const thrown = await catchThrown(() =>
        loadProfileOrRedirect(queryClient, {
          missingTokenRedirect: '/',
          errorRedirect: '/login',
          fetchMode: 'fetch',
        })
      )

      expect(isRedirect(thrown)).toBe(true)
      if (isRedirect(thrown)) {
        expect(thrown.options.to).toBe('/login')
      }
    })
  })

  describe('requireAdmin', () => {
    it('redirects to missingTokenRedirect when token is missing', async () => {
      const getSpy = vi.spyOn(api, 'get')
      const queryClient = createTestQueryClient()

      const thrown = await catchThrown(() =>
        requireAdmin(queryClient, {
          missingTokenRedirect: '/',
          errorRedirect: '/login',
          nonAdminRedirect: '/',
        })
      )

      expect(isRedirect(thrown)).toBe(true)
      if (isRedirect(thrown)) {
        expect(thrown.options.to).toBe('/')
      }
      expect(getSpy).not.toHaveBeenCalled()
    })

    it('redirects to errorRedirect when profile fetch fails', async () => {
      useAuthStore.getState().auth.setAccessToken('expired-token')
      vi.spyOn(api, 'get').mockRejectedValueOnce(new Error('401'))
      const queryClient = createTestQueryClient()

      const thrown = await catchThrown(() =>
        requireAdmin(queryClient, {
          missingTokenRedirect: '/',
          errorRedirect: '/login',
          nonAdminRedirect: '/subscription',
        })
      )

      expect(isRedirect(thrown)).toBe(true)
      if (isRedirect(thrown)) {
        expect(thrown.options.to).toBe('/login')
      }
    })

    it('redirects non-admin users to nonAdminRedirect', async () => {
      useAuthStore.getState().auth.setAccessToken('user-token')
      vi.spyOn(api, 'get').mockResolvedValueOnce({ data: USER_PROFILE })
      const queryClient = createTestQueryClient()

      const thrown = await catchThrown(() =>
        requireAdmin(queryClient, {
          missingTokenRedirect: '/login',
          errorRedirect: '/login',
          nonAdminRedirect: '/subscription',
        })
      )

      expect(isRedirect(thrown)).toBe(true)
      if (isRedirect(thrown)) {
        expect(thrown.options.to).toBe('/subscription')
      }
    })

    it('returns admin profile when user is admin', async () => {
      useAuthStore.getState().auth.setAccessToken('admin-token')
      vi.spyOn(api, 'get').mockResolvedValueOnce({ data: ADMIN_PROFILE })
      const queryClient = createTestQueryClient()

      const profile = await requireAdmin(queryClient, {
        missingTokenRedirect: '/login',
        errorRedirect: '/login',
        nonAdminRedirect: '/subscription',
      })

      expect(profile).toEqual(ADMIN_PROFILE)
    })
  })
})
