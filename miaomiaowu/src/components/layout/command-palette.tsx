import { Fragment, useEffect, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import {
  Download,
  FileStack,
  Link2,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  Server,
  Settings2,
  Sun,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { useCommandPaletteStore } from '@/stores/command-palette-store'
import { api } from '@/lib/api'
import { getApiErrorMessage } from '@/lib/handle-server-error'
import {
  adminNavLinks,
  baseNavLinks,
  groupNavLinks,
  navMenuQueryFn,
  resolveNavMenuLinks,
} from '@/lib/nav-links'
import { profileQueryFn } from '@/lib/profile'
import { THEME_STYLE_OPTIONS, useThemeStyleStore } from '@/lib/theme-style'
import { useTheme } from '@/context/theme-provider'
import { Badge } from '@/components/ui/badge'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command'
import { type ParsedNode } from '@/components/nodes/types'
import { getSubscriptionStatus } from '@/components/subscription/subscription-discovery'

type CommandPaletteSubscription = {
  id: number
  name: string
  description?: string
  filename?: string
  expire_at?: string | null
}

function extractHostPort(node: ParsedNode): string {
  try {
    const raw = node.singbox_config || node.parsed_config
    if (!raw) return ''
    const cfg = JSON.parse(raw) as Record<string, unknown>
    const server =
      typeof cfg.server === 'string'
        ? cfg.server
        : Array.isArray(cfg.peers) &&
            cfg.peers[0] &&
            typeof (cfg.peers[0] as Record<string, unknown>).address ===
              'string'
          ? ((cfg.peers[0] as Record<string, unknown>).address as string)
          : ''
    const port =
      typeof cfg.server_port === 'number'
        ? cfg.server_port
        : typeof cfg.port === 'number'
          ? cfg.port
          : Array.isArray(cfg.peers) &&
              cfg.peers[0] &&
              typeof (cfg.peers[0] as Record<string, unknown>).port === 'number'
            ? ((cfg.peers[0] as Record<string, unknown>).port as number)
            : ''
    if (server && port) return `${server}:${port}`
    return server
  } catch {
    return ''
  }
}

export function CommandPalette() {
  const { open, setOpen, toggle } = useCommandPaletteStore()
  const { auth } = useAuthStore()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { resolvedTheme, setTheme } = useTheme()
  const { themeStyle, setThemeStyle } = useThemeStyleStore()

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        toggle()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [toggle])

  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: profileQueryFn,
    enabled: Boolean(auth.accessToken),
    staleTime: 5 * 60 * 1000,
  })

  const isAdmin = Boolean(profile?.is_admin)

  const { data: navMenu } = useQuery({
    queryKey: ['nav-menu'],
    queryFn: navMenuQueryFn,
    enabled: Boolean(auth.accessToken),
    staleTime: 5 * 60 * 1000,
  })

  const { data: nodesData } = useQuery({
    queryKey: ['nodes'],
    queryFn: async () => {
      const response = await api.get('/api/admin/nodes')
      return response.data as { nodes: ParsedNode[] }
    },
    enabled: Boolean(auth.accessToken && isAdmin && open),
    staleTime: 30 * 1000,
  })

  const { data: subscriptionsData } = useQuery({
    queryKey: ['user-subscriptions'],
    queryFn: async () => {
      const response = await api.get('/api/subscriptions')
      return response.data as {
        subscriptions: CommandPaletteSubscription[]
        user_short_code?: string
      }
    },
    enabled: Boolean(auth.accessToken && open),
    staleTime: 60 * 1000,
  })

  const navLinks = useMemo(
    () =>
      resolveNavMenuLinks(
        isAdmin ? [...baseNavLinks, ...adminNavLinks] : baseNavLinks,
        navMenu
      ),
    [isAdmin, navMenu]
  )

  const groupedNavLinks = useMemo(() => groupNavLinks(navLinks), [navLinks])

  const quickNodes = useMemo(
    () => (nodesData?.nodes ?? []).slice(0, 80),
    [nodesData?.nodes]
  )

  const quickSubscriptions = useMemo(
    () => (subscriptionsData?.subscriptions ?? []).slice(0, 50),
    [subscriptionsData?.subscriptions]
  )

  const runCommand = (action: () => void) => {
    setOpen(false)
    action()
  }

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title='全局命令面板'
      description='快速跳转页面、搜索订阅、sing-box 节点或执行常用操作'
    >
      <CommandInput placeholder='输入页面名称、订阅名称、节点名称或命令...' />
      <CommandList>
        <CommandEmpty>未找到匹配的页面、订阅、节点或命令</CommandEmpty>

        {groupedNavLinks.map(({ group, label, links }, groupIndex) => (
          <Fragment key={group}>
            {groupIndex > 0 && <CommandSeparator />}
            <CommandGroup heading={label}>
              {links.map(({ title, to, icon: Icon, hidden }) => (
                <CommandItem
                  key={to}
                  value={`页面导航 导航 ${label} ${title} ${to}${hidden ? ' 已隐藏' : ''}`}
                  onSelect={() => runCommand(() => void navigate({ to }))}
                >
                  <Icon className='size-4' />
                  <span>{title}</span>
                  {hidden && (
                    <Badge
                      variant='secondary'
                      className='text-muted-foreground rounded-full px-1.5 py-0 text-[10px] font-medium'
                    >
                      已隐藏
                    </Badge>
                  )}
                  <CommandShortcut>{to}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          </Fragment>
        ))}

        {groupedNavLinks.length > 0 && <CommandSeparator />}
        <CommandGroup>
          <CommandItem
            value='页面导航 导航 个人设置 /settings'
            onSelect={() =>
              runCommand(() => void navigate({ to: '/settings' }))
            }
          >
            <Settings2 className='size-4' />
            <span>个人设置</span>
            <CommandShortcut>/settings</CommandShortcut>
          </CommandItem>
        </CommandGroup>

        {quickSubscriptions.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup
              heading={`订阅快速定位 (${quickSubscriptions.length})`}
            >
              {quickSubscriptions.map((sub) => {
                const status = getSubscriptionStatus(sub.expire_at)
                return (
                  <CommandItem
                    key={sub.id}
                    value={`订阅 subscription ${sub.name} ${sub.description ?? ''} ${sub.filename ?? ''}`}
                    onSelect={() =>
                      runCommand(
                        () =>
                          void navigate({
                            to: '/subscription',
                            search: { focus: String(sub.id) },
                          })
                      )
                    }
                  >
                    <Link2 className='size-4 shrink-0' />
                    <span className='truncate font-medium'>{sub.name}</span>
                    {status === 'expired' ? (
                      <Badge
                        variant='destructive'
                        className='ml-1 shrink-0 px-1.5 py-0 text-[10px]'
                      >
                        已过期
                      </Badge>
                    ) : status === 'expiring' ? (
                      <Badge
                        variant='outline'
                        className='ml-1 shrink-0 border-amber-500/40 bg-amber-500/10 px-1.5 py-0 text-[10px] text-amber-700 dark:text-amber-400'
                      >
                        即将到期
                      </Badge>
                    ) : null}
                    {sub.description ? (
                      <span className='text-muted-foreground ml-auto max-w-[40%] truncate text-xs'>
                        {sub.description}
                      </span>
                    ) : null}
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </>
        )}

        {isAdmin && (
          <>
            <CommandSeparator />
            <CommandGroup heading='订阅快捷操作'>
              <CommandItem
                value='新建订阅 创建订阅 create subscription'
                onSelect={() =>
                  runCommand(
                    () =>
                      void navigate({
                        to: '/subscription',
                        search: { action: 'create' },
                      })
                  )
                }
              >
                <Plus className='size-4' />
                <span>新建订阅</span>
              </CommandItem>
              <CommandItem
                value='sing-box 模板管理 模板 templates /templates-v3'
                onSelect={() =>
                  runCommand(() => void navigate({ to: '/templates-v3' }))
                }
              >
                <FileStack className='size-4' />
                <span>管理 sing-box 模板</span>
                <CommandShortcut>/templates-v3</CommandShortcut>
              </CommandItem>
            </CommandGroup>
          </>
        )}

        {isAdmin && (
          <>
            <CommandSeparator />
            <CommandGroup heading='节点快捷操作'>
              <CommandItem
                value='导入 sing-box 节点 import json uri'
                onSelect={() =>
                  runCommand(
                    () =>
                      void navigate({
                        to: '/nodes',
                        search: { action: 'import' },
                      })
                  )
                }
              >
                <Download className='size-4' />
                <span>导入 sing-box 节点 (JSON / URI)</span>
              </CommandItem>
              <CommandItem
                value='同步外部订阅 sync external subscriptions'
                onSelect={() =>
                  runCommand(() => {
                    toast.promise(
                      api.post('/api/admin/sync-external-subscriptions'),
                      {
                        loading: '正在同步外部订阅...',
                        success: (res) => {
                          queryClient.invalidateQueries({ queryKey: ['nodes'] })
                          return res.data?.message || '外部订阅同步成功'
                        },
                        error: (error) => getApiErrorMessage(error, '同步失败'),
                      }
                    )
                  })
                }
              >
                <RefreshCw className='size-4' />
                <span>同步外部订阅</span>
              </CommandItem>
            </CommandGroup>
          </>
        )}

        {isAdmin && quickNodes.length > 0 && (
          <>
            <CommandSeparator />
            <CommandGroup heading={`节点快速定位 (${quickNodes.length})`}>
              {quickNodes.map((node) => {
                const hostPort = extractHostPort(node)
                const tags = (node.tags?.length ? node.tags : [node.tag])
                  .filter(Boolean)
                  .join(' ')
                return (
                  <CommandItem
                    key={node.id}
                    value={`节点 ${node.node_name} ${node.protocol} ${hostPort} ${tags}`}
                    onSelect={() =>
                      runCommand(
                        () =>
                          void navigate({
                            to: '/nodes',
                            search: { inspect: String(node.id) },
                          })
                      )
                    }
                  >
                    <Server className='size-4 shrink-0' />
                    <span className='truncate font-medium'>
                      {node.node_name}
                    </span>
                    <Badge
                      variant='outline'
                      className='ml-1 shrink-0 font-mono text-[10px] uppercase'
                    >
                      {node.protocol}
                    </Badge>
                    {hostPort && (
                      <span className='text-muted-foreground ml-auto truncate font-mono text-xs'>
                        {hostPort}
                      </span>
                    )}
                  </CommandItem>
                )
              })}
            </CommandGroup>
          </>
        )}

        <CommandSeparator />
        <CommandGroup heading='外观与主题（无刷新即时切换）'>
          <CommandItem
            value='切换明暗模式 light dark theme'
            onSelect={() =>
              runCommand(() =>
                setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')
              )
            }
          >
            {resolvedTheme === 'dark' ? (
              <Sun className='size-4' />
            ) : (
              <Moon className='size-4' />
            )}
            <span>
              切换到{resolvedTheme === 'dark' ? '浅色模式' : '深色模式'}
            </span>
          </CommandItem>
          {THEME_STYLE_OPTIONS.map((opt) => (
            <CommandItem
              key={opt.value}
              value={`主题风格 ${opt.label} ${opt.value}`}
              onSelect={() =>
                runCommand(() => {
                  setThemeStyle(opt.value)
                  toast.success(`已切换至「${opt.label}」主题`)
                })
              }
            >
              <Palette className='size-4' />
              <span>主题风格：{opt.label}</span>
              {themeStyle === opt.value && (
                <CommandShortcut>当前</CommandShortcut>
              )}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  )
}
