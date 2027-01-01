import { QueryClient } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  isRedirect,
} from '@tanstack/react-router'
import { Route as RootRoute } from '@/routes/__root'
import { Route as GeneratorRoute } from '@/routes/generator'
import { Route as IndexRoute } from '@/routes/index'
import { Route as SubscribeFilesRoute } from '@/routes/subscribe-files'
import { renderToStaticMarkup } from 'react-dom/server'
import { toast } from 'sonner'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '@/stores/auth-store'
import {
  clearPendingRedirectNotices,
  flushRedirectNotices,
} from '@/lib/redirect-notice'

function invokeBeforeLoad(
  route: typeof GeneratorRoute | typeof SubscribeFilesRoute
) {
  const beforeLoad = route.options.beforeLoad
  expect(beforeLoad).toBeDefined()
  try {
    beforeLoad!({} as never)
  } catch (err) {
    return err
  }
  return undefined
}

describe('legacy subscription redirect routes', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    clearPendingRedirectNotices()
    useAuthStore.getState().auth.reset()
  })

  it.each([
    ['/generator', GeneratorRoute],
    ['/subscribe-files', SubscribeFilesRoute],
  ])(
    'redirects unauthenticated %s visits to / without queuing or firing a toast',
    (_path, route) => {
      const toastSpy = vi.spyOn(toast, 'info').mockImplementation(() => '')

      const thrown = invokeBeforeLoad(route)
      expect(isRedirect(thrown)).toBe(true)
      if (isRedirect(thrown)) {
        expect(thrown.options.to).toBe('/')
        expect(thrown.options.replace).toBe(true)
      }
      flushRedirectNotices()
      expect(toastSpy).not.toHaveBeenCalled()
    }
  )

  it('chains unauthenticated / redirect to /login without looping', async () => {
    const queryClient = new QueryClient()
    const indexBeforeLoad = IndexRoute.options.beforeLoad
    expect(indexBeforeLoad).toBeDefined()

    let thrown: unknown
    try {
      await indexBeforeLoad!({
        context: { queryClient },
      } as never)
    } catch (err) {
      thrown = err
    }

    expect(isRedirect(thrown)).toBe(true)
    if (isRedirect(thrown)) {
      expect(thrown.options.to).toBe('/login')
    }
  })

  it.each([
    ['admin', true],
    ['standard user', false],
  ])(
    'redirects authenticated %s from / to /subscription',
    async (_label, isAdmin) => {
      useAuthStore.getState().auth.setAccessToken('test-token')
      const queryClient = new QueryClient()
      queryClient.setQueryData(['profile'], {
        username: isAdmin ? 'admin' : 'member',
        is_admin: isAdmin,
      })

      let thrown: unknown
      try {
        await IndexRoute.options.beforeLoad!({
          context: { queryClient },
        } as never)
      } catch (err) {
        thrown = err
      }

      expect(isRedirect(thrown)).toBe(true)
      if (isRedirect(thrown)) {
        expect(thrown.options.to).toBe('/subscription')
      }
    }
  )

  it.each([
    ['/generator', GeneratorRoute],
    ['/subscribe-files', SubscribeFilesRoute],
  ])(
    'redirects signed-in %s visits to /subscription with replace and queues a post-mount deduplicated toast',
    (_path, route) => {
      useAuthStore.getState().auth.setAccessToken('test-token')
      const toastSpy = vi.spyOn(toast, 'info').mockImplementation(() => '')

      const thrown = invokeBeforeLoad(route)
      expect(isRedirect(thrown)).toBe(true)
      if (isRedirect(thrown)) {
        expect(thrown.options.to).toBe('/subscription')
        expect(thrown.options.replace).toBe(true)
      }
      // Toast must NOT fire pre-mount inside beforeLoad
      expect(toastSpy).not.toHaveBeenCalled()

      // Flushed post-mount in RootComponent after <Toaster /> mounts
      flushRedirectNotices()
      expect(toastSpy).toHaveBeenCalledTimes(1)
      expect(toastSpy).toHaveBeenCalledWith('该页面已整合至订阅中心', {
        id: 'legacy-subscription-redirect',
      })
    }
  )
})

describe('root notFoundComponent recovery link', () => {
  it('renders a 返回订阅中心 link pointing to /subscription', async () => {
    const NotFound = RootRoute.options.notFoundComponent
    expect(NotFound).toBeDefined()

    const testRootRoute = createRootRoute({
      component: () => (NotFound ? <NotFound data={{}} /> : null),
    })
    const subscriptionRoute = createRoute({
      getParentRoute: () => testRootRoute,
      path: '/subscription',
      component: () => <div>subscription</div>,
    })
    const router = createRouter({
      routeTree: testRootRoute.addChildren([subscriptionRoute]),
      history: createMemoryHistory({ initialEntries: ['/does-not-exist'] }),
    })
    await router.load()

    const html = renderToStaticMarkup(<RouterProvider router={router} />)
    expect(html).toContain('页面不存在')
    expect(html).toContain('返回订阅中心')
    expect(html).toContain('href="/subscription"')
  })
})
