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
import { api } from '@/lib/api'
import { TooltipProvider } from '@/components/ui/tooltip'

type TestSubscription = {
  id: number
  name: string
  description: string
  type: string
  filename: string
  file_short_code?: string
  custom_short_code?: string
  raw_output?: boolean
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

async function renderSubscriptionPage(queryClient: QueryClient) {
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
    path: '/templates-v3',
    component: () => <div>templates</div>,
  })
  const router = createRouter({
    routeTree: rootRoute.addChildren([systemSettingsRoute, templatesRoute]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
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
})
