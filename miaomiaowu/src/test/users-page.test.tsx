import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from '@tanstack/react-router'
import { Route as UsersRoute } from '@/routes/users'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuthStore } from '@/stores/auth-store'
import {
  DEFAULT_USER_FILTERS,
  type FilterableUser,
  filterUsers,
  hasActiveUserFilters,
} from '@/lib/user-filters'
import { TooltipProvider } from '@/components/ui/tooltip'

const sampleUsers: FilterableUser[] = [
  {
    username: 'admin',
    nickname: '超级管理员',
    email: 'admin@example.com',
    role: 'admin',
    is_active: true,
  },
  {
    username: 'alice',
    nickname: 'Alice Zhang',
    email: 'alice.z@company.org',
    role: 'user',
    is_active: true,
  },
  {
    username: 'bob',
    nickname: null,
    email: '',
    role: 'user',
    is_active: false,
  },
  {
    username: 'ops_admin',
    nickname: '运维',
    email: null,
    role: 'admin',
    is_active: false,
  },
]

describe('filterUsers and hasActiveUserFilters', () => {
  it('returns all users and reports no active filters by default', () => {
    expect(hasActiveUserFilters(DEFAULT_USER_FILTERS)).toBe(false)
    expect(filterUsers(sampleUsers, DEFAULT_USER_FILTERS)).toHaveLength(4)
  })

  it('matches username, nickname, and email case-insensitively and handles null/empty fields safely', () => {
    expect(
      filterUsers(sampleUsers, {
        ...DEFAULT_USER_FILTERS,
        searchQuery: 'ALICE',
      }).map((u) => u.username)
    ).toEqual(['alice'])

    expect(
      filterUsers(sampleUsers, {
        ...DEFAULT_USER_FILTERS,
        searchQuery: '超级管理',
      }).map((u) => u.username)
    ).toEqual(['admin'])

    expect(
      filterUsers(sampleUsers, {
        ...DEFAULT_USER_FILTERS,
        searchQuery: 'company.org',
      }).map((u) => u.username)
    ).toEqual(['alice'])

    expect(
      filterUsers(sampleUsers, {
        ...DEFAULT_USER_FILTERS,
        searchQuery: '  bob  ',
      }).map((u) => u.username)
    ).toEqual(['bob'])
  })

  it('filters by role (admin vs user)', () => {
    expect(
      filterUsers(sampleUsers, {
        ...DEFAULT_USER_FILTERS,
        roleFilter: 'admin',
      }).map((u) => u.username)
    ).toEqual(['admin', 'ops_admin'])

    expect(
      filterUsers(sampleUsers, {
        ...DEFAULT_USER_FILTERS,
        roleFilter: 'user',
      }).map((u) => u.username)
    ).toEqual(['alice', 'bob'])
  })

  it('filters by status (active vs disabled)', () => {
    expect(
      filterUsers(sampleUsers, {
        ...DEFAULT_USER_FILTERS,
        statusFilter: 'active',
      }).map((u) => u.username)
    ).toEqual(['admin', 'alice'])

    expect(
      filterUsers(sampleUsers, {
        ...DEFAULT_USER_FILTERS,
        statusFilter: 'disabled',
      }).map((u) => u.username)
    ).toEqual(['bob', 'ops_admin'])
  })

  it('combines search, role, and status filters and supports resetting to defaults', () => {
    const combined = {
      searchQuery: 'ops',
      roleFilter: 'admin' as const,
      statusFilter: 'disabled' as const,
    }
    expect(hasActiveUserFilters(combined)).toBe(true)
    expect(filterUsers(sampleUsers, combined).map((u) => u.username)).toEqual([
      'ops_admin',
    ])

    const emptyMatch = {
      searchQuery: 'alice',
      roleFilter: 'admin' as const,
      statusFilter: 'active' as const,
    }
    expect(hasActiveUserFilters(emptyMatch)).toBe(true)
    expect(filterUsers(sampleUsers, emptyMatch)).toEqual([])

    const reset = { ...DEFAULT_USER_FILTERS }
    expect(hasActiveUserFilters(reset)).toBe(false)
    expect(filterUsers(sampleUsers, reset)).toHaveLength(4)
  })
})

describe('UsersPage search and filter toolbar rendering', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    useAuthStore.getState().auth.reset()
    useAuthStore.getState().auth.setAccessToken('admin-token')
  })

  it('renders search input, role/status filter chips, and user rows for admin', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(['profile'], {
      username: 'admin',
      is_admin: true,
    })
    queryClient.setQueryData(['admin-users'], {
      users: [
        {
          username: 'admin',
          email: 'admin@example.com',
          nickname: '超级管理员',
          role: 'admin',
          is_active: true,
          remark: '',
        },
        {
          username: 'alice',
          email: 'alice@example.com',
          nickname: 'Alice',
          role: 'user',
          is_active: false,
          remark: '',
        },
      ],
    })
    queryClient.setQueryData(['admin-all-subscriptions'], [])

    const UsersPage = UsersRoute.options.component as
      | (NonNullable<typeof UsersRoute.options.component> & {
          preload?: () => Promise<void>
        })
      | undefined
    expect(UsersPage).toBeDefined()
    if (UsersPage?.preload) {
      await UsersPage.preload()
    }

    const rootRoute = createRootRoute({
      component: () => (UsersPage ? <UsersPage /> : null),
    })
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ['/'] }),
    })
    await router.load()

    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </QueryClientProvider>
    )

    expect(html).toContain('搜索用户名、昵称或邮箱...')
    expect(html).toContain('aria-label="搜索用户"')
    expect(html).toContain('aria-label="角色筛选"')
    expect(html).toContain('aria-label="状态筛选"')
    expect(html).toContain('管理员')
    expect(html).toContain('普通用户')
    expect(html).toContain('已启用')
    expect(html).toContain('已禁用')
    expect(html).toContain('admin@example.com')
    expect(html).toContain('alice@example.com')
  })
})
