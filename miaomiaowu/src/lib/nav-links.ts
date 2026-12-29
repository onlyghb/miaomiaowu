// 导航菜单的**唯一**定义。
//
// 原先清单写在 topbar 里;做「排序 / 显示隐藏」时配置卡片也要拿同一份清单,
// 于是挪到这里,顶栏与设置卡片都从这里取。
import {
  Activity,
  FileCode,
  FileStack,
  Link as LinkIcon,
  ListChecks,
  Network,
  Radar,
  ScrollText,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { api } from '@/lib/api'

export type NavGroup = 'subscription' | 'rules' | 'system'

export const navGroupOrder: NavGroup[] = ['subscription', 'rules', 'system']

export const navGroupLabels: Record<NavGroup, string> = {
  subscription: '订阅流程',
  rules: '规则与节点',
  system: '系统运维',
}

export interface NavLink {
  title: string
  to: string
  icon: LucideIcon
  group: NavGroup
}

export const baseNavLinks: NavLink[] = [
  {
    title: '流量信息',
    to: '/',
    icon: Activity,
    group: 'subscription',
  },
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
    to: '/templates-v3',
    icon: FileStack,
    group: 'subscription',
  },
  {
    title: '覆写管理',
    to: '/custom-rules',
    icon: FileCode,
    group: 'rules',
  },
  {
    title: '规则集',
    to: '/rule-providers',
    icon: ListChecks,
    group: 'rules',
  },
  {
    title: '探针管理',
    to: '/probe',
    icon: Radar,
    group: 'system',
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
interface NavMenuConfig {
  order: string[]
  hidden: string[]
}

function dedupeKnownPaths(
  paths: string[] | undefined,
  known: Set<string>
): string[] {
  if (!Array.isArray(paths) || paths.length === 0) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const path of paths) {
    if (!known.has(path) || seen.has(path)) continue
    seen.add(path)
    result.push(path)
  }
  return result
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
  const order = normalized.order
  if (order.length === 0) return visible
  const rank = new Map(order.map((to, i) => [to, i]))
  return visible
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
