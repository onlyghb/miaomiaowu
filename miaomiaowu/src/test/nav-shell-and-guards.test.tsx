import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  isRedirect,
} from '@tanstack/react-router'
import { Route as TemplatesRoute } from '@/routes/templates.index'
import { Route as UsersRoute } from '@/routes/users'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '@/stores/auth-store'
import { useCommandPaletteStore } from '@/stores/command-palette-store'
import { api } from '@/lib/api'
import { ThemeProvider } from '@/context/theme-provider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { CommandPalette } from '@/components/layout/command-palette'
import { Topbar } from '@/components/layout/topbar'
import { NavMenuCard } from '@/components/system-settings/nav-menu-card'

vi.mock('@/components/ui/sheet', () => ({
  Sheet: ({ children }: { children: ReactNode }) => (
    <div data-testid='mobile-sheet'>{children}</div>
  ),
  SheetTrigger: ({ children }: { children: ReactNode }) => (
    <div data-testid='mobile-sheet-trigger'>{children}</div>
  ),
  SheetContent: ({ children }: { children: ReactNode }) => (
    <div data-testid='mobile-sheet-content'>{children}</div>
  ),
  SheetHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetTitle: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetDescription: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}))

vi.mock('@/components/ui/command', () => ({
  CommandDialog: ({ children }: { children: ReactNode }) => (
    <div data-testid='command-dialog'>{children}</div>
  ),
  CommandInput: () => <input />,
  CommandList: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CommandEmpty: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  CommandGroup: ({
    heading,
    children,
  }: {
    heading?: string
    children: ReactNode
  }) => (
    <section data-group-heading={heading ?? ''}>
      {heading ? <h2>{heading}</h2> : null}
      {children}
    </section>
  ),
  CommandItem: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CommandSeparator: () => <hr />,
  CommandShortcut: ({ children }: { children: ReactNode }) => (
    <span>{children}</span>
  ),
}))

vi.mock('@/hooks/use-version-check', () => ({
  formatVersionDisplay: (version: string) => version,
  useVersionCheck: () => ({
    currentVersion: '0.10.1',
    currentCommit: 'abcdef0',
    hasUpdate: false,
    releaseUrl: '',
  }),
}))

async function renderWithRouter(
  element: ReactNode,
  initialPath = '/subscription',
  queryClient?: QueryClient
) {
  const qc =
    queryClient ??
    new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })

  const rootRoute = createRootRoute({
    component: () => <>{element}</>,
  })
  const childPaths = [
    '/subscription',
    '/nodes',
    '/templates',
    '/users',
    '/system-settings',
    '/logs',
    '/settings',
  ]
  const childRoutes = childPaths.map((path) =>
    createRoute({
      getParentRoute: () => rootRoute,
      path,
      component: () => null,
    })
  )
  const router = createRouter({
    routeTree: rootRoute.addChildren(childRoutes),
    history: createMemoryHistory({ initialEntries: [initialPath] }),
  })
  await router.load()

  return renderToStaticMarkup(
    <QueryClientProvider client={qc}>
      <ThemeProvider defaultTheme='light'>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}

describe('Topbar responsive breakpoints, empty drawer guard, and active secondary title', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useAuthStore.getState().auth.reset()
    useAuthStore.getState().auth.setAccessToken('test-token')
  })

  it('uses lg breakpoints for desktop nav and mobile trigger, overflow-x-clip, and xl command label', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    qc.setQueryData(['profile'], {
      username: 'admin',
      nickname: 'Admin',
      role: 'admin',
      is_admin: true,
    })
    qc.setQueryData(['nav-menu'], { order: [], hidden: [] })

    const html = await renderWithRouter(<Topbar />, '/subscription', qc)

    expect(html).toContain('data-glass-nav="true"')
    expect(html).toContain('overflow-x-clip lg:flex')
    expect(html).toContain('lg:hidden')
    expect(html).toContain('hidden text-xs xl:inline">搜索或命令')
    expect(html).toContain('md:inline-block">⌘K')
    expect(html).toContain('data-testid="mobile-sheet-trigger"')
    expect(html).toContain('<span>更多</span>')
  })

  it('displays active secondary route title on the 更多 button when on /users', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    qc.setQueryData(['profile'], {
      username: 'admin',
      nickname: 'Admin',
      role: 'admin',
      is_admin: true,
    })
    qc.setQueryData(['nav-menu'], { order: [], hidden: [] })

    const html = await renderWithRouter(<Topbar />, '/users', qc)

    expect(html).toContain('data-status="active"')
    expect(html).toContain('<span>用户管理</span>')
    expect(html).toContain('更多系统导航菜单（当前：用户管理）')
  })

  it('hides mobile drawer trigger and renders fallback command palette action when all nav items are hidden', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    qc.setQueryData(['profile'], {
      username: 'member',
      nickname: 'Member',
      role: 'user',
      is_admin: false,
    })
    qc.setQueryData(['nav-menu'], { order: [], hidden: ['/subscription'] })

    const html = await renderWithRouter(<Topbar />, '/subscription', qc)

    expect(html).not.toContain('data-testid="mobile-sheet-trigger"')
    expect(html).toContain('打开命令面板')
  })
})

describe('NavMenuCard keyboard accessibility', () => {
  it('renders desktop-visible up/down reorder buttons with item-specific aria-labels', () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    qc.setQueryData(['nav-menu'], { order: [], hidden: [] })

    const html = renderToStaticMarkup(
      <QueryClientProvider client={qc}>
        <NavMenuCard />
      </QueryClientProvider>
    )

    expect(html).toContain('aria-label="上移 订阅中心"')
    expect(html).toContain('aria-label="下移 订阅中心"')
    expect(html).toContain('aria-label="拖动排序 节点管理"')
    expect(html).not.toContain('items-center md:hidden')
  })
})

describe('CommandPalette grouping and deduplication', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useAuthStore.getState().auth.reset()
    useAuthStore.getState().auth.setAccessToken('admin-token')
    useCommandPaletteStore.getState().setOpen(true)
  })

  it('renders heading for /settings group and lists /templates only once', async () => {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    qc.setQueryData(['profile'], {
      username: 'admin',
      nickname: 'Admin',
      role: 'admin',
      is_admin: true,
    })
    qc.setQueryData(['nav-menu'], { order: [], hidden: [] })
    qc.setQueryData(['nodes'], { nodes: [] })
    qc.setQueryData(['user-subscriptions'], { subscriptions: [] })

    const html = await renderWithRouter(<CommandPalette />, '/subscription', qc)

    expect(html).toContain('data-group-heading="个人与账户"')
    expect(html).toContain('个人设置')
    expect(html).not.toContain('管理 sing-box 模板')
    expect(html.match(/\/templates/g)?.length).toBe(1)
  })
})

describe('/templates and /users requireAdmin guards', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useAuthStore.getState().auth.reset()
  })

  it.each([
    ['/templates', TemplatesRoute],
    ['/users', UsersRoute],
  ])(
    'redirects non-admin users from %s to /subscription without calling /api/admin/*',
    async (_path, route) => {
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
      const qc = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })

      let thrown: unknown
      try {
        await route.options.beforeLoad!({
          context: { queryClient: qc },
        } as never)
      } catch (err) {
        thrown = err
      }

      expect(isRedirect(thrown)).toBe(true)
      if (isRedirect(thrown)) {
        expect(thrown.options.to).toBe('/subscription')
      }
      expect(
        getSpy.mock.calls.some(([url]) => String(url).startsWith('/api/admin/'))
      ).toBe(false)
    }
  )

  it('renders a 返回订阅中心 link on the /users 权限不足 fallback card', async () => {
    useAuthStore.getState().auth.setAccessToken('user-token')
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    qc.setQueryData(['profile'], {
      username: 'alice',
      email: 'alice@example.com',
      nickname: 'Alice',
      role: 'user',
      is_admin: false,
    })

    const UsersPage = UsersRoute.options.component as
      | (NonNullable<typeof UsersRoute.options.component> & {
          preload?: () => Promise<void>
        })
      | undefined
    expect(UsersPage).toBeDefined()
    if (UsersPage?.preload) {
      await UsersPage.preload()
    }

    const html = await renderWithRouter(
      UsersPage ? <UsersPage /> : null,
      '/users',
      qc
    )

    expect(html).toContain('权限不足')
    expect(html).toContain('返回订阅中心')
    expect(html).toContain('href="/subscription"')
  })
})
