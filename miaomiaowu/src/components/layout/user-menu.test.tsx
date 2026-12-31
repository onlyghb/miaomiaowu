import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { UserMenu } from './user-menu'

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    children,
    className,
  }: {
    to: string
    children: ReactNode
    className?: string
  }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}))

vi.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuContent: ({ children }: { children: ReactNode }) => (
    <div data-testid='user-menu-content'>{children}</div>
  ),
  DropdownMenuItem: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DropdownMenuSeparator: () => <hr />,
}))

vi.mock('@/hooks/use-version-check', () => ({
  formatVersionDisplay: (version: string) => version,
  useVersionCheck: () => ({
    currentVersion: '0.10.1',
    currentCommit: 'abcdef0',
    hasUpdate: false,
    releaseUrl: 'https://github.com/onlyghb/miaomiaowu/releases',
  }),
}))

vi.mock('@/components/backup-dialog', () => ({
  BackupDialog: () => null,
}))

vi.mock('@/components/sign-out-dialog', () => ({
  SignOutDialog: () => null,
}))

vi.mock('@/components/update-dialog', () => ({
  UpdateDialog: () => null,
}))

function renderUserMenu(profile: {
  username: string
  nickname: string
  email: string
  role: string
  is_admin: boolean
}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  queryClient.setQueryData(['profile'], profile)
  queryClient.setQueryData(['debug-status'], { enabled: false })

  return renderToStaticMarkup(
    <QueryClientProvider client={queryClient}>
      <UserMenu />
    </QueryClientProvider>
  )
}

describe('UserMenu', () => {
  it('omits the upstream help link for admin users while keeping core menu items', () => {
    const html = renderUserMenu({
      username: 'admin',
      nickname: '管理员',
      email: 'admin@example.com',
      role: 'admin',
      is_admin: true,
    })

    expect(html).not.toContain('docs.miaomiaowu.net')
    expect(html).not.toContain('使用帮助')
    expect(html).toContain('个人设置')
    expect(html).toContain('Debug 日志')
    expect(html).toContain('备份数据')
    expect(html).toContain('检查更新')
    expect(html).toContain('退出登录')
  })

  it('omits the upstream help link for non-admin users', () => {
    const html = renderUserMenu({
      username: 'member',
      nickname: '普通用户',
      email: 'member@example.com',
      role: 'user',
      is_admin: false,
    })

    expect(html).not.toContain('docs.miaomiaowu.net')
    expect(html).not.toContain('使用帮助')
    expect(html).toContain('个人设置')
    expect(html).not.toContain('Debug 日志')
    expect(html).not.toContain('备份数据')
    expect(html).not.toContain('检查更新')
    expect(html).toContain('退出登录')
  })
})
