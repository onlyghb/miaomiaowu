// 导航菜单的**唯一**定义。
//
// 原先清单写在 topbar 里;做「排序 / 显示隐藏」时配置卡片也要拿同一份清单,
// 于是挪到这里,顶栏与设置卡片都从这里取。
import { BRAND_NAME } from '@/config/brand'
import {
  FileStack,
  Link as LinkIcon,
  Network,
  ScrollText,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { api } from '@/lib/api'

export type NavGroup = 'subscription' | 'system'

type RouteMetaGroup = NavGroup | 'account' | 'auth' | 'system-error'

interface RouteMetadata {
  path: string
  title: string
  pageTitle: string
  group: RouteMetaGroup
}

export const navGroupOrder: NavGroup[] = ['subscription', 'system']

export const navGroupLabels: Record<NavGroup, string> = {
  subscription: '订阅流程',
  system: '系统运维',
}

export interface NavLink {
  title: string
  to: string
  icon: LucideIcon
  group: NavGroup
}

export const ROUTE_METADATA: readonly RouteMetadata[] = [
  {
    path: '/subscription',
    title: '订阅中心',
    pageTitle: '订阅中心',
    group: 'subscription',
  },
  {
    path: '/nodes',
    title: '节点管理',
    pageTitle: '节点管理',
    group: 'subscription',
  },
  {
    path: '/templates',
    title: '模板管理',
    pageTitle: '模板管理',
    group: 'subscription',
  },
  {
    path: '/templates-v3',
    title: '模板管理',
    pageTitle: '模板管理',
    group: 'subscription',
  },
  {
    path: '/users',
    title: '用户管理',
    pageTitle: '用户管理',
    group: 'system',
  },
  {
    path: '/system-settings',
    title: '系统设置',
    pageTitle: '系统设置',
    group: 'system',
  },
  {
    path: '/logs',
    title: '日志管理',
    pageTitle: '日志管理',
    group: 'system',
  },
  {
    path: '/settings',
    title: '个人设置',
    pageTitle: '个人设置',
    group: 'account',
  },
  {
    path: '/change-password',
    title: '修改密码',
    pageTitle: '修改密码',
    group: 'account',
  },
  {
    path: '/login',
    title: '登录',
    pageTitle: '登录',
    group: 'auth',
  },
  {
    path: '/404',
    title: '页面不存在',
    pageTitle: '页面不存在',
    group: 'system-error',
  },
  {
    path: '/generator',
    title: '订阅中心',
    pageTitle: '订阅中心',
    group: 'subscription',
  },
  {
    path: '/subscribe-files',
    title: '订阅中心',
    pageTitle: '订阅中心',
    group: 'subscription',
  },
] as const

function normalizePathname(pathname: string): string {
  if (!pathname || pathname === '/') return '/'
  return pathname.replace(/\/+$/, '') || '/'
}

export function isRoutePathActive(pathname: string, to: string): boolean {
  const normalizedPath = normalizePathname(pathname)
  const normalizedTarget = normalizePathname(to)
  if (normalizedTarget === '/') return normalizedPath === '/'
  return (
    normalizedPath === normalizedTarget ||
    normalizedPath.startsWith(`${normalizedTarget}/`)
  )
}

export function getRouteMetadata(pathname: string): RouteMetadata | undefined {
  const normalized = normalizePathname(pathname)
  const exact = ROUTE_METADATA.find((entry) => entry.path === normalized)
  if (exact) return exact
  return ROUTE_METADATA.find(
    (entry) => entry.path !== '/' && normalized.startsWith(`${entry.path}/`)
  )
}

export function getDocumentTitle(pathname: string): string {
  const meta = getRouteMetadata(pathname)
  return meta ? `${meta.pageTitle} - ${BRAND_NAME}` : BRAND_NAME
}

export function getActiveSecondaryRouteTitle(
  pathname: string,
  secondaryLinks: Pick<NavLink, 'to' | 'title'>[]
): string | null {
  const activeLink = secondaryLinks.find((link) =>
    isRoutePathActive(pathname, link.to)
  )
  if (!activeLink) return null
  return getRouteMetadata(activeLink.to)?.title ?? activeLink.title
}

export const baseNavLinks: NavLink[] = [
  {
    title: '订阅中心',
    to: '/subscription',
    icon: LinkIcon,
    group: 'subscription',
  },
]

export const adminNavLinks: NavLink[] = [
  {
    title: '节点管理',
    to: '/nodes',
    icon: Network,
    group: 'subscription',
  },
  {
    title: '模板管理',
    to: '/templates',
    icon: FileStack,
    group: 'subscription',
  },
  {
    title: '用户管理',
    to: '/users',
    icon: Users,
    group: 'system',
  },
  {
    title: '系统设置',
    to: '/system-settings',
    icon: Settings,
    group: 'system',
  },
  {
    title: '日志管理',
    to: '/logs',
    icon: ScrollText,
    group: 'system',
  },
]

/** 管理员配的菜单顺序与隐藏项。 */
export interface NavMenuConfig {
  order: string[]
  hidden: string[]
}

const LEGACY_NAV_PATH_REMAPS: Record<string, string> = {
  '/templates-v3': '/templates',
}

function dedupeKnownPaths(
  paths: string[] | undefined,
  known: Set<string>
): string[] {
  if (!Array.isArray(paths) || paths.length === 0) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const rawPath of paths) {
    const path = LEGACY_NAV_PATH_REMAPS[rawPath] ?? rawPath
    if (!known.has(path) || seen.has(path)) continue
    seen.add(path)
    result.push(path)
  }
  return result
}

function sortLinksByOrder<T extends { to: string }>(
  links: T[],
  order: string[]
): T[] {
  if (order.length === 0) return links
  const rank = new Map(order.map((to, i) => [to, i]))
  return links
    .map((link, i) => ({ link, i }))
    .sort((a, b) => {
      const ra = rank.get(a.link.to)
      const rb = rank.get(b.link.to)
      if (ra === undefined && rb === undefined) return a.i - b.i
      if (ra === undefined) return 1
      if (rb === undefined) return -1
      return ra - rb
    })
    .map((x) => x.link)
}

/**
 * 规范化后端持久化的菜单配置：过滤已移除的旧顶层路由（如 /generator、/subscribe-files）并去重，
 * 避免旧配置在顶栏或设置卡片中产生残留项。
 */
export function normalizeNavMenuConfig(
  config?: NavMenuConfig | null,
  knownPaths?: Iterable<string>
): NavMenuConfig {
  const known = new Set(
    knownPaths ?? [...baseNavLinks, ...adminNavLinks].map((link) => link.to)
  )
  return {
    order: dedupeKnownPaths(config?.order, known),
    hidden: dedupeKnownPaths(config?.hidden, known),
  }
}

/**
 * 按分组归一化菜单顺序：每个分组保留其在历史扁平 order 中的相对顺序，
 * 并将未记录的新路由按默认顺序追加到所属分组末尾。
 */
export function buildGroupedNavOrder(
  links: Pick<NavLink, 'to' | 'group'>[],
  config?: NavMenuConfig | null
): Record<NavGroup, string[]> {
  const normalized = normalizeNavMenuConfig(
    config,
    links.map((link) => link.to)
  )
  const grouped = {} as Record<NavGroup, string[]>
  for (const group of navGroupOrder) {
    const groupPaths = links
      .filter((link) => link.group === group)
      .map((link) => link.to)
    const groupSet = new Set(groupPaths)
    const savedInGroup = normalized.order.filter((to) => groupSet.has(to))
    const savedSet = new Set(savedInGroup)
    const rest = groupPaths.filter((to) => !savedSet.has(to))
    grouped[group] = [...savedInGroup, ...rest]
  }
  return grouped
}

/** 按 navGroupOrder 拼接各分组顺序，序列化为后端兼容的扁平 order 数组。 */
export function flattenGroupedNavOrder(
  grouped: Record<NavGroup, string[]>
): string[] {
  return navGroupOrder.flatMap((group) => grouped[group] ?? [])
}

/**
 * 按管理员配置排序全部有权限访问的路由，但保留隐藏项并标记其是否已在顶栏隐藏。
 * 供命令面板 (⌘K) 等全局导航索引使用，确保隐藏页面仍可搜索跳转。
 */
export function resolveNavMenuLinks<T extends { to: string }>(
  links: T[],
  config?: NavMenuConfig | null
): (T & { hidden: boolean })[] {
  if (!config) {
    return links.map((link) => ({ ...link, hidden: false }))
  }
  const normalized = normalizeNavMenuConfig(
    config,
    links.map((link) => link.to)
  )
  const hidden = new Set(normalized.hidden)
  return sortLinksByOrder(links, normalized.order).map((link) => ({
    ...link,
    hidden: hidden.has(link.to),
  }))
}

/**
 * 把管理员配置套到算好的菜单上。
 *
 * 两条刻意的规矩:
 *  - 配置里没提到的菜单项**排在最后、保持原有相对顺序**,而不是消失。新版本加了
 *    菜单、而管理员的旧配置里没有它时,不该悄悄看不见。
 *  - 隐藏只影响导航,不影响路由 —— 知道地址照样进得去。它是整理界面用的,不是权限。
 */
export function applyNavMenuConfig<T extends { to: string }>(
  links: T[],
  config?: NavMenuConfig | null
): T[] {
  if (!config) return links
  const normalized = normalizeNavMenuConfig(
    config,
    links.map((link) => link.to)
  )
  const hidden = new Set(normalized.hidden)
  const visible = links.filter((l) => !hidden.has(l.to))
  return sortLinksByOrder(visible, normalized.order)
}

/** 按 navGroupOrder 分组导航项，并自动省略没有可见项的空分组。 */
export function groupNavLinks<T extends { group: NavGroup }>(
  links: T[]
): { group: NavGroup; label: string; links: T[] }[] {
  const groups: { group: NavGroup; label: string; links: T[] }[] = []
  for (const group of navGroupOrder) {
    const groupLinks = links.filter((link) => link.group === group)
    if (groupLinks.length > 0) {
      groups.push({
        group,
        label: navGroupLabels[group],
        links: groupLinks,
      })
    }
  }
  return groups
}

/** 读管理员配的菜单顺序/隐藏。所有登录用户都要拿(导航是每个人都渲染的)。 */
export const navMenuQueryFn = async (): Promise<NavMenuConfig> => {
  const res = await api.get('/api/user/nav-menu')
  return normalizeNavMenuConfig(
    (res.data?.config ?? { order: [], hidden: [] }) as NavMenuConfig
  )
}

/**
 * 配置界面要列出的全部菜单项。
 *
 * 与运行时不同:这里不按角色过滤 —— 管理员得能给**所有**可能出现的菜单项排序。
 */
export function allNavLinksForConfig(): NavLink[] {
  return [...baseNavLinks, ...adminNavLinks]
}
