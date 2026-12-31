import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
  isRedirect,
} from '@tanstack/react-router'
import { Route as SystemSettingsRoute } from '@/routes/system-settings'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '@/stores/auth-store'
import { api } from '@/lib/api'
import { TooltipProvider } from '@/components/ui/tooltip'

async function invokeBeforeLoad(queryClient: QueryClient) {
  const beforeLoad = SystemSettingsRoute.options.beforeLoad
  expect(beforeLoad).toBeDefined()
  try {
    await beforeLoad!({
      context: { queryClient },
    } as never)
  } catch (err) {
    return err
  }
  return undefined
}

describe('SystemSettingsRoute admin beforeLoad guard', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useAuthStore.getState().auth.reset()
  })

  it('redirects to /login when access token is missing without calling any API', async () => {
    const getSpy = vi.spyOn(api, 'get')
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    const thrown = await invokeBeforeLoad(queryClient)

    expect(isRedirect(thrown)).toBe(true)
    if (isRedirect(thrown)) {
      expect(thrown.options.to).toBe('/login')
    }
    expect(getSpy).not.toHaveBeenCalled()
  })

  it('redirects to /login when profile fetch fails without calling /api/admin/*', async () => {
    useAuthStore.getState().auth.setAccessToken('expired-token')
    const getSpy = vi
      .spyOn(api, 'get')
      .mockRejectedValueOnce(new Error('401 Unauthorized'))
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    const thrown = await invokeBeforeLoad(queryClient)

    expect(isRedirect(thrown)).toBe(true)
    if (isRedirect(thrown)) {
      expect(thrown.options.to).toBe('/login')
    }
    expect(getSpy).toHaveBeenCalledTimes(1)
    expect(getSpy).toHaveBeenCalledWith('/api/user/profile')
    expect(
      getSpy.mock.calls.some(([url]) => String(url).startsWith('/api/admin/'))
    ).toBe(false)
  })

  it('redirects non-admin users to /subscription without calling /api/admin/*', async () => {
    useAuthStore.getState().auth.setAccessToken('user-token')
    const getSpy = vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        username: 'alice',
        email: 'alice@example.com',
        nickname: 'Alice',
        avatar_url: '',
        role: 'user',
        is_admin: false,
      },
    })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    const thrown = await invokeBeforeLoad(queryClient)

    expect(isRedirect(thrown)).toBe(true)
    if (isRedirect(thrown)) {
      expect(thrown.options.to).toBe('/subscription')
    }
    expect(getSpy).toHaveBeenCalledTimes(1)
    expect(getSpy).toHaveBeenCalledWith('/api/user/profile')
    expect(
      getSpy.mock.calls.some(([url]) => String(url).startsWith('/api/admin/'))
    ).toBe(false)
  })

  it('allows admin users to load /system-settings', async () => {
    useAuthStore.getState().auth.setAccessToken('admin-token')
    const getSpy = vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        username: 'admin',
        email: 'admin@example.com',
        nickname: 'Admin',
        avatar_url: '',
        role: 'admin',
        is_admin: true,
      },
    })
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

    const thrown = await invokeBeforeLoad(queryClient)

    expect(thrown).toBeUndefined()
    expect(getSpy).toHaveBeenCalledWith('/api/user/profile')
  })
})

describe('SystemSettingsPage admin query gating', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useAuthStore.getState().auth.reset()
  })

  it('does not invoke /api/admin/* queries when rendered for a non-admin user', async () => {
    useAuthStore.getState().auth.setAccessToken('user-token')
    const getSpy = vi.spyOn(api, 'get')
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['profile'], {
      username: 'alice',
      email: 'alice@example.com',
      nickname: 'Alice',
      avatar_url: '',
      role: 'user',
      is_admin: false,
    })

    const SystemSettingsPage = SystemSettingsRoute.options.component as
      | (NonNullable<typeof SystemSettingsRoute.options.component> & {
          preload?: () => Promise<void>
        })
      | undefined
    expect(SystemSettingsPage).toBeDefined()
    if (SystemSettingsPage?.preload) {
      await SystemSettingsPage.preload()
    }

    const rootRoute = createRootRoute({
      component: () => (SystemSettingsPage ? <SystemSettingsPage /> : null),
    })
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
    await router.load()

    renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    expect(
      getSpy.mock.calls.some(([url]) => String(url).startsWith('/api/admin/'))
    ).toBe(false)
  })
})
