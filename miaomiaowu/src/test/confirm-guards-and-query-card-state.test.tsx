import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { LogFilesPanel } from '@/components/log-files-panel'
import { QueryCardState } from '@/components/query-card-state'
import { AutoBackupCard } from '@/components/system-settings/auto-backup-card'
import { NavMenuCard } from '@/components/system-settings/nav-menu-card'
import { NotifyChannelsCard } from '@/components/system-settings/notify-channels-card'
import { PanelWallpaperCard } from '@/components/system-settings/panel-wallpaper-card'

function createErrorQueryClient(queryKey: unknown[]) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        enabled: false,
        refetchOnMount: false,
        retryOnMount: false,
      },
    },
  })
  queryClient.getQueryCache().build(
    queryClient,
    {
      queryKey,
      queryFn: async () => {
        throw new Error('500 Internal Server Error')
      },
    },
    {
      data: undefined,
      dataUpdateCount: 0,
      dataUpdatedAt: 0,
      error: new Error('500 Internal Server Error'),
      errorUpdateCount: 1,
      errorUpdatedAt: Date.now(),
      fetchFailureCount: 1,
      fetchFailureReason: new Error('500 Internal Server Error'),
      fetchMeta: null,
      isInvalidated: false,
      status: 'error',
      fetchStatus: 'idle',
    }
  )
  return queryClient
}

describe('QueryCardState', () => {
  it('renders loading indicator and hides children during initial load', () => {
    const html = renderToStaticMarkup(
      <QueryCardState
        isLoading
        isError={false}
        hasData={false}
        errorTitle='加载失败'
        onRetry={vi.fn()}
      >
        <button type='button'>保存</button>
      </QueryCardState>
    )

    expect(html).toContain('加载中…')
    expect(html).not.toContain('保存')
  })

  it('replaces children with QueryErrorAlert on initial error', () => {
    const html = renderToStaticMarkup(
      <QueryCardState
        isLoading={false}
        isError
        hasData={false}
        errorTitle='加载自动备份设置失败'
        onRetry={vi.fn()}
      >
        <button type='button'>保存</button>
      </QueryCardState>
    )

    expect(html).toContain('加载自动备份设置失败')
    expect(html).toContain('重试')
    expect(html).not.toContain('保存')
  })

  it('renders inline QueryErrorAlert above loaded content on background refetch error', () => {
    const html = renderToStaticMarkup(
      <QueryCardState
        isLoading={false}
        isError
        hasData
        errorTitle='加载自动备份设置失败'
        onRetry={vi.fn()}
      >
        <button type='button'>保存</button>
      </QueryCardState>
    )

    expect(html).toContain('加载自动备份设置失败')
    expect(html).toContain('刷新数据失败，当前显示上次加载的内容。')
    expect(html).toContain('保存')
  })

  it('renders children normally when loaded without errors', () => {
    const html = renderToStaticMarkup(
      <QueryCardState
        isLoading={false}
        isError={false}
        hasData
        errorTitle='加载失败'
        onRetry={vi.fn()}
      >
        <button type='button'>保存</button>
      </QueryCardState>
    )

    expect(html).toContain('保存')
    expect(html).not.toContain('加载失败')
    expect(html).not.toContain('加载中…')
  })
})

describe('Panels adopting QueryCardState on initial fetch error', () => {
  it('AutoBackupCard hides form controls and renders QueryErrorAlert on error', () => {
    const queryClient = createErrorQueryClient(['auto-backup-config'])
    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <AutoBackupCard />
      </QueryClientProvider>
    )

    expect(html).toContain('加载自动备份设置失败')
    expect(html).toContain('重试')
    expect(html).not.toContain('启用定时备份')
    expect(html).not.toContain('立即备份一次')
  })

  it('PanelWallpaperCard hides form controls and renders QueryErrorAlert on error', () => {
    const queryClient = createErrorQueryClient(['panel-wallpaper'])
    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <PanelWallpaperCard />
      </QueryClientProvider>
    )

    expect(html).toContain('加载面板壁纸设置失败')
    expect(html).toContain('重试')
    expect(html).not.toContain('内置极光色调')
    expect(html).not.toContain('降低透明度')
  })

  it('NavMenuCard hides menu rows and save/reset buttons on error', () => {
    const queryClient = createErrorQueryClient(['nav-menu'])
    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <NavMenuCard />
      </QueryClientProvider>
    )

    expect(html).toContain('加载菜单排序设置失败')
    expect(html).toContain('重试')
    expect(html).not.toContain('恢复默认')
  })

  it('NotifyChannelsCard disables header add button and renders QueryErrorAlert on error', () => {
    const queryClient = createErrorQueryClient(['notify-channels'])
    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <NotifyChannelsCard active notifyEnabled />
      </QueryClientProvider>
    )

    expect(html).toContain('加载推送渠道失败')
    expect(html).toContain('重试')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>.*添加渠道<\/button>/)
  })

  it('LogFilesPanel hides empty fallback text and disables clear-all on error', () => {
    const queryClient = createErrorQueryClient(['admin-log-files'])
    const html = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <LogFilesPanel />
      </QueryClientProvider>
    )

    expect(html).toContain('加载日志文件失败')
    expect(html).toContain('重试')
    expect(html).not.toContain('暂无日志文件')
    expect(html).not.toContain('共 0 个')
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>清空全部<\/button>/)
  })
})

describe('ConfirmDialog props compatibility', () => {
  it('supports closed rendering with and without confirmKeyword props', () => {
    const basicHtml = renderToStaticMarkup(
      <ConfirmDialog
        open={false}
        onOpenChange={vi.fn()}
        title='确认删除'
        desc='此操作不可撤销'
        cancelBtnText='取消'
        confirmText='确认'
        destructive
        handleConfirm={vi.fn()}
      />
    )
    const keywordHtml = renderToStaticMarkup(
      <ConfirmDialog
        open={false}
        onOpenChange={vi.fn()}
        title='确认恢复数据备份？'
        desc='将覆盖当前所有数据'
        confirmKeyword='确认恢复'
        confirmKeywordLabel='请输入 确认恢复 以解锁恢复操作'
        confirmKeywordPlaceholder='确认恢复'
        cancelBtnText='取消'
        confirmText='确认恢复'
        destructive
        handleConfirm={vi.fn()}
      />
    )

    expect(basicHtml).toBe('')
    expect(keywordHtml).toBe('')
  })
})
