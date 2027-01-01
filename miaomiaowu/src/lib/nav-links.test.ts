import { describe, expect, it } from 'vitest'
import {
  ROUTE_METADATA,
  adminNavLinks,
  allNavLinksForConfig,
  applyNavMenuConfig,
  baseNavLinks,
  buildGroupedNavOrder,
  flattenGroupedNavOrder,
  getActiveSecondaryRouteTitle,
  getDocumentTitle,
  getRouteMetadata,
  groupNavLinks,
  isRoutePathActive,
  navGroupLabels,
  navGroupOrder,
  normalizeNavMenuConfig,
  resolveNavMenuLinks,
} from './nav-links'

describe('nav-links helpers', () => {
  const allLinks = allNavLinksForConfig()

  describe('normalizeNavMenuConfig', () => {
    it('filters unknown legacy routes and deduplicates paths', () => {
      expect(
        normalizeNavMenuConfig({
          order: [
            '/users',
            '/generator',
            '/nodes',
            '/users',
            '/subscribe-files',
          ],
          hidden: ['/logs', '/legacy', '/logs'],
        })
      ).toEqual({
        order: ['/users', '/nodes'],
        hidden: ['/logs'],
      })
    })

    it('remaps legacy /templates-v3 entries to /templates while preserving order and deduplicating', () => {
      expect(
        normalizeNavMenuConfig({
          order: ['/users', '/templates-v3', '/subscription', '/templates'],
          hidden: ['/templates-v3', '/logs', '/templates'],
        })
      ).toEqual({
        order: ['/users', '/templates', '/subscription'],
        hidden: ['/templates', '/logs'],
      })
    })

    it('handles null and undefined config gracefully', () => {
      expect(normalizeNavMenuConfig(null)).toEqual({ order: [], hidden: [] })
      expect(normalizeNavMenuConfig(undefined)).toEqual({
        order: [],
        hidden: [],
      })
    })
  })

  describe('buildGroupedNavOrder & flattenGroupedNavOrder', () => {
    it('returns default grouped order when config is empty or null', () => {
      const grouped = buildGroupedNavOrder(allLinks, null)
      expect(grouped).toEqual({
        subscription: ['/subscription', '/nodes', '/templates'],
        system: ['/users', '/system-settings', '/logs'],
      })
      expect(flattenGroupedNavOrder(grouped)).toEqual([
        '/subscription',
        '/nodes',
        '/templates',
        '/users',
        '/system-settings',
        '/logs',
      ])
    })

    it('normalizes legacy flat cross-group order arrays by preserving within-group relative order and appending unlisted routes', () => {
      const legacyConfig = {
        order: [
          '/users',
          '/templates-v3',
          '/removed-route',
          '/logs',
          '/subscription',
        ],
        hidden: ['/logs'],
      }
      const grouped = buildGroupedNavOrder(allLinks, legacyConfig)
      expect(grouped).toEqual({
        subscription: ['/templates', '/subscription', '/nodes'],
        system: ['/users', '/logs', '/system-settings'],
      })
      expect(flattenGroupedNavOrder(grouped)).toEqual([
        '/templates',
        '/subscription',
        '/nodes',
        '/users',
        '/logs',
        '/system-settings',
      ])
    })

    it('concatenates groups strictly in navGroupOrder', () => {
      const serialized = flattenGroupedNavOrder({
        system: ['/logs', '/users', '/system-settings'],
        subscription: ['/nodes', '/templates', '/subscription'],
      })
      expect(navGroupOrder).toEqual(['subscription', 'system'])
      expect(serialized).toEqual([
        '/nodes',
        '/templates',
        '/subscription',
        '/logs',
        '/users',
        '/system-settings',
      ])
    })
  })

  describe('applyNavMenuConfig', () => {
    it('removes hidden routes while keeping saved order for visible routes', () => {
      const result = applyNavMenuConfig(allLinks, {
        order: ['/templates', '/subscription', '/nodes', '/logs', '/users'],
        hidden: ['/logs'],
      })
      expect(result.map((l) => l.to)).toEqual([
        '/templates',
        '/subscription',
        '/nodes',
        '/users',
        '/system-settings',
      ])
    })

    it('preserves role-based filtering for non-admin users', () => {
      const result = applyNavMenuConfig(baseNavLinks, {
        order: ['/users', '/logs', '/subscription'],
        hidden: ['/logs'],
      })
      expect(result.map((l) => l.to)).toEqual(['/subscription'])
    })
  })

  describe('resolveNavMenuLinks', () => {
    it('retains hidden routes in sorted order and flags them with hidden: true for command palette indexing', () => {
      const result = resolveNavMenuLinks(allLinks, {
        order: [
          '/templates',
          '/subscription',
          '/nodes',
          '/logs',
          '/users',
          '/system-settings',
        ],
        hidden: ['/logs', '/nodes'],
      })
      expect(result.map((l) => ({ to: l.to, hidden: l.hidden }))).toEqual([
        { to: '/templates', hidden: false },
        { to: '/subscription', hidden: false },
        { to: '/nodes', hidden: true },
        { to: '/logs', hidden: true },
        { to: '/users', hidden: false },
        { to: '/system-settings', hidden: false },
      ])
    })

    it('preserves role-based filtering so non-admin users never see adminNavLinks even when referenced in config', () => {
      const result = resolveNavMenuLinks(baseNavLinks, {
        order: ['/users', '/logs', '/subscription'],
        hidden: ['/subscription', '/logs'],
      })
      expect(result.map((l) => ({ to: l.to, hidden: l.hidden }))).toEqual([
        { to: '/subscription', hidden: true },
      ])
      expect(
        result.some((l) => adminNavLinks.some((admin) => admin.to === l.to))
      ).toBe(false)
    })

    it('marks all links as hidden: false when config is absent', () => {
      const result = resolveNavMenuLinks(allLinks, null)
      expect(result.every((l) => l.hidden === false)).toBe(true)
      expect(result.map((l) => l.to)).toEqual(allLinks.map((l) => l.to))
    })
  })

  describe('groupNavLinks', () => {
    it('groups visible and command-palette links consistently even with legacy flat order arrays', () => {
      const legacyConfig = {
        order: ['/users', '/templates-v3', '/logs', '/subscription'],
        hidden: ['/logs'],
      }
      const visibleGroups = groupNavLinks(
        applyNavMenuConfig(allLinks, legacyConfig)
      )
      expect(
        visibleGroups.map((g) => ({
          group: g.group,
          label: g.label,
          paths: g.links.map((l) => l.to),
        }))
      ).toEqual([
        {
          group: 'subscription',
          label: navGroupLabels.subscription,
          paths: ['/templates', '/subscription', '/nodes'],
        },
        {
          group: 'system',
          label: navGroupLabels.system,
          paths: ['/users', '/system-settings'],
        },
      ])

      const paletteGroups = groupNavLinks(
        resolveNavMenuLinks(allLinks, legacyConfig)
      )
      expect(
        paletteGroups.map((g) => ({
          group: g.group,
          label: g.label,
          items: g.links.map((l) => ({ to: l.to, hidden: l.hidden })),
        }))
      ).toEqual([
        {
          group: 'subscription',
          label: navGroupLabels.subscription,
          items: [
            { to: '/templates', hidden: false },
            { to: '/subscription', hidden: false },
            { to: '/nodes', hidden: false },
          ],
        },
        {
          group: 'system',
          label: navGroupLabels.system,
          items: [
            { to: '/users', hidden: false },
            { to: '/logs', hidden: true },
            { to: '/system-settings', hidden: false },
          ],
        },
      ])
    })

    it('omits empty groups when all items in a group are hidden or unpermitted', () => {
      const nonAdminGroups = groupNavLinks(
        applyNavMenuConfig(baseNavLinks, null)
      )
      expect(nonAdminGroups.map((g) => g.group)).toEqual(['subscription'])

      const allSystemHidden = groupNavLinks(
        applyNavMenuConfig(allLinks, {
          order: [],
          hidden: ['/users', '/system-settings', '/logs'],
        })
      )
      expect(allSystemHidden.map((g) => g.group)).toEqual(['subscription'])

      const allSubscriptionHidden = groupNavLinks(
        applyNavMenuConfig(allLinks, {
          order: [],
          hidden: ['/subscription', '/nodes', '/templates'],
        })
      )
      expect(allSubscriptionHidden.map((g) => g.group)).toEqual(['system'])
    })
  })

  describe('route metadata & document title helpers', () => {
    it('defines metadata for every core, account, auth, and error route', () => {
      const paths = ROUTE_METADATA.map((entry) => entry.path)
      expect(paths).toEqual(
        expect.arrayContaining([
          '/subscription',
          '/nodes',
          '/templates',
          '/users',
          '/system-settings',
          '/logs',
          '/settings',
          '/login',
          '/404',
        ])
      )
    })

    it('resolves exact and nested route metadata and formats document titles', () => {
      expect(getRouteMetadata('/users')?.pageTitle).toBe('用户管理')
      expect(getRouteMetadata('/nodes/')).toMatchObject({
        path: '/nodes',
        title: '节点管理',
      })
      expect(getDocumentTitle('/system-settings')).toBe(
        "系统设置 - Panda's House"
      )
      expect(getDocumentTitle('/settings')).toBe("个人设置 - Panda's House")
      expect(getDocumentTitle('/unknown-path')).toBe("Panda's House")
    })

    it('resolves active secondary route title for the topbar 更多 trigger', () => {
      const secondary = adminNavLinks.filter((l) => l.group === 'system')
      expect(isRoutePathActive('/users', '/users')).toBe(true)
      expect(getActiveSecondaryRouteTitle('/users', secondary)).toBe('用户管理')
      expect(getActiveSecondaryRouteTitle('/system-settings', secondary)).toBe(
        '系统设置'
      )
      expect(getActiveSecondaryRouteTitle('/logs', secondary)).toBe('日志管理')
      expect(
        getActiveSecondaryRouteTitle('/subscription', secondary)
      ).toBeNull()
    })
  })
})
