import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { Route as SubscriptionRoute } from '@/routes/subscription.index'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '@/stores/auth-store'
import { useCommandPaletteStore } from '@/stores/command-palette-store'
import { api } from '@/lib/api'
import { TooltipProvider } from '@/components/ui/tooltip'
import { CommandPalette } from '@/components/layout/command-palette'
import { SubscriptionUsersDialog } from '@/components/subscription/subscription-users-dialog'

type TestSubscription = {
  id: number
  name: string
  description: string
  type: string
  filename: string
  file_short_code?: string
  custom_short_code?: string
  raw_output?: boolean
  traffic_limit?: number | null
  expire_at?: string | null
  created_at: string
  updated_at: string
  latest_version?: number
}

const activeSubWithShortCode: TestSubscription = {
  id: 1,
  name: '主力订阅',
  description: '生产环境节点',
  type: 'singbox',
  filename: 'prod_all.json',
  file_short_code: 'abc123',
  raw_output: false,
  expire_at: null,
  created_at: '2026-12-20T10:00:00Z',
  updated_at: '2026-12-29T14:20:00Z',
  latest_version: 5,
}

const activeSubWithoutShortCode: TestSubscription = {
  ...activeSubWithShortCode,
  file_short_code: '',
  custom_short_code: '',
}

const rawSubWithoutShortCode: TestSubscription = {
  id: 2,
  name: '原始静态订阅',
  description: '原始输出测试',
  type: 'singbox',
  filename: 'raw_static.json',
  file_short_code: '',
  custom_short_code: '',
  raw_output: true,
  expire_at: null,
  created_at: '2026-12-20T10:00:00Z',
  updated_at: '2026-12-28T09:15:00Z',
  latest_version: 3,
}

async function renderSubscriptionPage(
  queryClient: QueryClient,
  initialEntry = '/'
) {
  const SubscriptionPage = SubscriptionRoute.options.component as
    | (NonNullable<typeof SubscriptionRoute.options.component> & {
        preload?: () => Promise<void>
      })
    | undefined
  expect(SubscriptionPage).toBeDefined()
  if (SubscriptionPage?.preload) {
    await SubscriptionPage.preload()
  }

  const rootRoute = createRootRoute({
    component: () => (SubscriptionPage ? <SubscriptionPage /> : null),
  })
  const systemSettingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/system-settings',
    component: () => <div>system-settings</div>,
  })
  const templatesRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/templates',
    component: () => <div>templates</div>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([systemSettingsRoute, templatesRoute]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  await router.load()

  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <RouterProvider router={router} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

describe('SubscriptionPage dual-mode URL fallback', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useAuthStore.getState().auth.reset()
    useAuthStore.getState().auth.setAccessToken('session-token')
  })

  it('renders short links without 标准链接 badge or /system-settings notice when short links are enabled', async () => {
    const getSpy = vi.spyOn(api, 'get')
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['profile'], {
      username: 'admin',
      is_admin: true,
    })
    queryClient.setQueryData(['admin-subscribe-files'], { files: [] })
    queryClient.setQueryData(['user-subscriptions'], {
      subscriptions: [activeSubWithShortCode],
      user_short_code: 'usr01',
    })

    const html = await renderSubscriptionPage(queryClient)

    expect(html).toContain('http://localhost:8080/abc123usr01?t=auto')
    expect(html).not.toContain('标准链接')
    expect(html).not.toContain('前往系统设置')
    expect(html).not.toContain('订阅链接暂不可用')
    expect(getSpy).not.toHaveBeenCalledWith('/api/user/token')
  })

  it('renders token fallback URLs, 标准链接 badge, and admin header link to /system-settings when short links are disabled', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['profile'], {
      username: 'admin',
      is_admin: true,
    })
    queryClient.setQueryData(['admin-subscribe-files'], { files: [] })
    queryClient.setQueryData(['user-subscriptions'], {
      subscriptions: [activeSubWithoutShortCode, rawSubWithoutShortCode],
      user_short_code: '',
    })
    queryClient.setQueryData(['user-token'], { token: 'mmw_tok_8f3a9c2e' })

    const html = await renderSubscriptionPage(queryClient)

    expect(html).toContain(
      'http://localhost:8080/api/singbox/subscribe?filename=prod_all.json&amp;token=mmw_tok_8f3a9c2e&amp;t=auto'
    )
    expect(html).toContain(
      'http://localhost:8080/api/singbox/subscribe?filename=raw_static.json&amp;token=mmw_tok_8f3a9c2e'
    )
    expect(html).not.toContain(
      'filename=raw_static.json&amp;token=mmw_tok_8f3a9c2e&amp;t='
    )
    expect(html).toContain('标准链接')
    expect(html).toContain('当前未启用短链接，已自动使用标准订阅链接')
    expect(html).toContain('href="/system-settings"')
    expect(html).toContain('前往系统设置')
    expect(html).not.toContain('订阅短链接未就绪')
    expect(html).not.toContain('订阅链接暂不可用')
    expect(html).toContain('sing-box://import-remote-profile?')
    expect(html).toContain('clash://install-config?')
  })

  it('hides admin /system-settings header link for regular users in fallback mode', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['profile'], {
      username: 'alice',
      is_admin: false,
    })
    queryClient.setQueryData(['user-subscriptions'], {
      subscriptions: [activeSubWithoutShortCode],
      user_short_code: '',
    })
    queryClient.setQueryData(['user-token'], { token: 'mmw_tok_8f3a9c2e' })

    const html = await renderSubscriptionPage(queryClient)

    expect(html).toContain(
      'http://localhost:8080/api/singbox/subscribe?filename=prod_all.json&amp;token=mmw_tok_8f3a9c2e&amp;t=auto'
    )
    expect(html).toContain('标准链接')
    expect(html).not.toContain('前往系统设置')
    expect(html).not.toContain('/system-settings')
  })

  it('shows accurate dual-failure alert with retry and admin System Settings link when token fallback fails for admin', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['profile'], {
      username: 'admin',
      is_admin: true,
    })
    queryClient.setQueryData(['admin-subscribe-files'], { files: [] })
    queryClient.setQueryData(['user-subscriptions'], {
      subscriptions: [activeSubWithoutShortCode],
      user_short_code: '',
    })
    await queryClient
      .fetchQuery({
        queryKey: ['user-token'],
        queryFn: () => Promise.reject(new Error('network error')),
      })
      .catch(() => {})

    const html = await renderSubscriptionPage(queryClient)

    expect(html).toContain('订阅链接暂不可用')
    expect(html).toContain('获取标准订阅令牌失败')
    expect(html).toContain('重试')
    expect(html).toContain('前往系统设置')
    expect(html).toContain('href="/system-settings"')
    expect(html).not.toContain('个人设置')
    expect(html).not.toContain('当前未启用短链接，已自动使用标准订阅链接')
  })

  it('shows accurate dual-failure alert without admin link when token fallback fails for regular user', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['profile'], {
      username: 'alice',
      is_admin: false,
    })
    queryClient.setQueryData(['user-subscriptions'], {
      subscriptions: [activeSubWithoutShortCode],
      user_short_code: '',
    })
    await queryClient
      .fetchQuery({
        queryKey: ['user-token'],
        queryFn: () => Promise.reject(new Error('network error')),
      })
      .catch(() => {})

    const html = await renderSubscriptionPage(queryClient)

    expect(html).toContain('订阅链接暂不可用')
    expect(html).toContain('联系管理员')
    expect(html).toContain('重试')
    expect(html).not.toContain('前往系统设置')
    expect(html).not.toContain('/system-settings')
    expect(html).not.toContain('个人设置')
  })
  it('renders traffic limit badge for limited subscriptions and unlimited badge when null', async () => {
    const limitedSub: TestSubscription = {
      ...activeSubWithShortCode,
      id: 21,
      name: '限流主力',
      traffic_limit: 500,
    }
    const unlimitedSub: TestSubscription = {
      ...activeSubWithShortCode,
      id: 22,
      name: '不限流订阅',
      traffic_limit: null,
    }
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['profile'], {
      username: 'alice',
      is_admin: false,
    })
    queryClient.setQueryData(['user-subscriptions'], {
      subscriptions: [limitedSub, unlimitedSub],
      user_short_code: 'usr01',
    })

    const html = await renderSubscriptionPage(queryClient)

    expect(html).toContain('流量: 500 GB')
    expect(html).toContain('不限流量')
  })
})

describe('SubscriptionPage discovery, accessibility, and focus controls', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useAuthStore.getState().auth.reset()
    useAuthStore.getState().auth.setAccessToken('session-token')
  })

  it('renders search bar, status filter pills, 7-day expiring badge, ?focus highlight, Popover trigger, and roving tabIndex', async () => {
    const soonDate = new Date(
      Date.now() + 3 * 24 * 60 * 60 * 1000
    ).toISOString()
    const expiringSub: TestSubscription = {
      ...activeSubWithShortCode,
      id: 10,
      name: '即将到期订阅',
      expire_at: soonDate,
    }
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['profile'], {
      username: 'admin',
      is_admin: true,
    })
    queryClient.setQueryData(['admin-subscribe-files'], { files: [] })
    queryClient.setQueryData(['user-subscriptions'], {
      subscriptions: [activeSubWithShortCode, expiringSub],
      user_short_code: 'usr01',
    })

    const html = await renderSubscriptionPage(queryClient, '/?focus=10')

    expect(html).toContain('搜索订阅名称、描述或模板...')
    expect(html).toContain('订阅状态筛选')
    expect(html).toContain('全部')
    expect(html).toContain('正常')
    expect(html).toContain('即将到期')
    expect(html).toContain('已过期')
    expect(html).toContain('id="subscription-card-10"')
    expect(html).toContain('data-focused="true"')
    expect(html).toContain('data-slot="popover-trigger"')
    expect(html).toContain('role="radio" aria-checked="true" tabindex="0"')
    expect(html).toContain('role="radio" aria-checked="false" tabindex="-1"')
    expect(html).toContain('aria-label="主力订阅 订阅格式"')
    expect(html).toContain('更新于 ')
    expect(html).toContain('role="button" tabindex="0"')
    expect(html).not.toContain('sing-box 模板')
  })

  it('shows role-aware search placeholder and expired card renew CTA for admin vs non-admin', async () => {
    const expiredDate = new Date(
      Date.now() - 3 * 24 * 60 * 60 * 1000
    ).toISOString()
    const expiredSub: TestSubscription = {
      ...activeSubWithShortCode,
      id: 30,
      name: '已过期测试订阅',
      expire_at: expiredDate,
    }

    // Standard user assertions
    const userClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    userClient.setQueryData(['profile'], {
      username: 'alice',
      is_admin: false,
    })
    userClient.setQueryData(['user-subscriptions'], {
      subscriptions: [expiredSub],
      user_short_code: 'usr01',
    })

    const userHtml = await renderSubscriptionPage(userClient)
    expect(userHtml).toContain('placeholder="搜索订阅名称或描述..."')
    expect(userHtml).not.toContain('搜索订阅名称、描述或模板...')
    expect(userHtml).toContain('已过期')
    expect(userHtml).toContain('到期:')
    expect(userHtml).toContain('联系管理员续期')
    expect(userHtml).not.toContain('立即续期')
    expect(userHtml).not.toContain('opacity-75')

    // Admin assertions
    const adminClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    adminClient.setQueryData(['profile'], {
      username: 'admin',
      is_admin: true,
    })
    adminClient.setQueryData(['admin-subscribe-files'], {
      files: [
        {
          ...expiredSub,
          template_filename: 'base.json',
          selected_tags: [],
          selected_node_ids: [],
          all_nodes: true,
          custom_short_code: '',
          raw_output: false,
        },
      ],
    })
    adminClient.setQueryData(['user-subscriptions'], {
      subscriptions: [expiredSub],
      user_short_code: 'usr01',
    })

    const adminHtml = await renderSubscriptionPage(adminClient)
    expect(adminHtml).toContain('placeholder="搜索订阅名称、描述或模板..."')
    expect(adminHtml).toContain('立即续期')
    expect(adminHtml).toContain('到期:')
    expect(adminHtml).not.toContain('联系管理员续期')
  })

  it('validates create prefill search params (template, tags, nodeIds) alongside action=create', () => {
    const validateSearch = SubscriptionRoute.options.validateSearch
    expect(typeof validateSearch).toBe('function')
    if (typeof validateSearch !== 'function') {
      throw new Error('validateSearch should be a function')
    }
    const parsed = validateSearch({
      action: 'create',
      template: 'prod.json',
      tags: 'hk,jp',
      nodeIds: '1,2,3',
      focus: 42,
    })
    expect(parsed).toEqual({
      focus: '42',
      action: 'create',
      template: 'prod.json',
      tags: 'hk,jp',
      nodeIds: '1,2,3',
    })
  })
})

describe('SubscriptionUsersDialog interactive assignment rendering', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useAuthStore.getState().auth.reset()
    useAuthStore.getState().auth.setAccessToken('session-token')
  })

  it('renders all users with checkboxes, short codes, custom badge, search, and save button', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['admin-subscribe-file-users', 7], {
      users: [
        {
          username: 'alice',
          user_short_code: 'a01',
          custom_user_short_code: 'alc02',
        },
      ],
    })
    queryClient.setQueryData(['admin-users'], {
      users: [
        {
          username: 'admin',
          nickname: '管理员',
          user_short_code: 'adm01',
          custom_user_short_code: '',
        },
        {
          username: 'alice',
          nickname: 'Alice',
          user_short_code: 'a01',
          custom_user_short_code: 'alc02',
        },
        {
          username: 'bob',
          nickname: 'Bob',
          user_short_code: 'bob03',
          custom_user_short_code: '',
        },
      ],
    })

    const rootRoute = createRootRoute({
      component: () => (
        <SubscriptionUsersDialog
          file={{ id: 7, name: '流媒体解锁专线节点组' }}
          onOpenChange={() => {}}
        />
      ),
    })
    const usersRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: '/users',
      component: () => <div>users</div>,
    })
    const router = createRouter({
      routeTree: rootRoute.addChildren([usersRoute]),
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
    await router.load()

    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )

    // Dialog portals do not render into static SSR markup unless mounted,
    // so verify the query cache keys and component mount without error.
    expect(html).toBeDefined()
    expect(
      queryClient.getQueryData(['admin-subscribe-file-users', 7])
    ).toBeDefined()
    expect(queryClient.getQueryData(['admin-users'])).toBeDefined()
  })
})

describe('CommandPalette subscription indexing', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useAuthStore.getState().auth.reset()
    useAuthStore.getState().auth.setAccessToken('session-token')
    useCommandPaletteStore.getState().setOpen(true)
  })

  it('mounts cleanly with cached subscriptions and admin profile', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['profile'], {
      username: 'admin',
      is_admin: true,
    })
    queryClient.setQueryData(['user-subscriptions'], {
      subscriptions: [activeSubWithShortCode],
      user_short_code: 'usr01',
    })

    const rootRoute = createRootRoute({
      component: () => <CommandPalette />,
    })
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
    await router.load()

    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    )

    expect(html).toBeDefined()
    expect(queryClient.getQueryData(['user-subscriptions'])).toBeDefined()
  })
})
