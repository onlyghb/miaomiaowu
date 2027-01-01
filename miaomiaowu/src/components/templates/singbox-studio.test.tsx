import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  ExperimentalSection,
  InboundsSection,
  LogSection,
  ServicesSection,
} from './singbox-studio-extra-sections'
import {
  VALID_STUDIO_OUTBOUND_TYPES,
  addRouteRuleMatcherValue,
  collectTemplateTags,
  computeLineDiff,
  generateCloneFilename,
  getDeprecatedOutboundHint,
  getRouteRuleMatcherChips,
  isDeprecatedOutboundType,
  removeRouteRuleMatcherValue,
  reorderList,
} from './singbox-studio-helpers'
import { OutboundsSection } from './singbox-studio-sections'
import {
  type SingboxRouteRule,
  type SingboxTemplateDoc,
} from './singbox-template-types'

describe('Deprecated outbound handling', () => {
  it('only offers selector, urltest, and direct in the studio picker', () => {
    expect([...VALID_STUDIO_OUTBOUND_TYPES]).toEqual([
      'selector',
      'urltest',
      'direct',
    ])
    expect(VALID_STUDIO_OUTBOUND_TYPES).not.toContain('block')
    expect(VALID_STUDIO_OUTBOUND_TYPES).not.toContain('dns')
  })

  it('detects deprecated block and dns outbounds and provides migration hints', () => {
    expect(isDeprecatedOutboundType('block')).toBe(true)
    expect(isDeprecatedOutboundType('dns')).toBe(true)
    expect(isDeprecatedOutboundType('selector')).toBe(false)
    expect(isDeprecatedOutboundType('direct')).toBe(false)

    expect(getDeprecatedOutboundHint('block')).toContain('reject')
    expect(getDeprecatedOutboundHint('dns')).toContain('hijack-dns')
    expect(getDeprecatedOutboundHint('direct')).toBeNull()
  })

  it('renders warning badge and migration hint when an existing template has a deprecated outbound', () => {
    const legacyDoc: SingboxTemplateDoc = {
      outbounds: [
        { type: 'block', tag: 'legacy-block' },
        { type: 'direct', tag: '🎯 直连' },
      ],
    }
    const html = renderToStaticMarkup(
      <OutboundsSection
        doc={legacyDoc}
        onChange={() => {}}
        onNavigateSection={() => {}}
      />
    )
    expect(html).toContain('已弃用 (1.14)')
    expect(html).toContain('reject')
    expect(html).toContain('前往路由规则')
  })
})

describe('Rule reordering', () => {
  it('reorders items accurately without mutating the original array', () => {
    const rules = [
      { action: 'sniff' },
      { protocol: 'dns', action: 'hijack-dns' },
      { ip_is_private: true, outbound: '🎯 直连' },
    ]
    const movedDown = reorderList(rules, 0, 2)
    expect(movedDown.map((r) => r.action ?? 'route')).toEqual([
      'hijack-dns',
      'route',
      'sniff',
    ])
    expect(rules[0].action).toBe('sniff')

    const movedUp = reorderList(rules, 2, 1)
    expect(movedUp.map((r) => r.action ?? 'route')).toEqual([
      'sniff',
      'route',
      'hijack-dns',
    ])
  })
})

describe('Structured multi-matcher route rule editor', () => {
  it('preserves sibling matchers and unknown keys when adding domain_suffix, ip_cidr, and port', () => {
    const initial: SingboxRouteRule = {
      rule_set: ['geosite-cn'],
      protocol: 'dns',
      ip_is_private: true,
      outbound: '🎯 直连',
      clash_mode: 'rule',
    }

    const withDomain = addRouteRuleMatcherValue(
      initial,
      'domain_suffix',
      '.cn, .local'
    )
    const withCidr = addRouteRuleMatcherValue(
      withDomain,
      'ip_cidr',
      '10.0.0.0/8'
    )
    const withPort = addRouteRuleMatcherValue(withCidr, 'port', '53, 443')

    expect(withPort.rule_set).toEqual(['geosite-cn'])
    expect(withPort.protocol).toBe('dns')
    expect(withPort.ip_is_private).toBe(true)
    expect(withPort.domain_suffix).toEqual(['.cn', '.local'])
    expect(withPort.ip_cidr).toEqual(['10.0.0.0/8'])
    expect(withPort.port).toEqual([53, 443])
    expect(withPort.outbound).toBe('🎯 直连')
    expect(withPort.clash_mode).toBe('rule')

    const chips = getRouteRuleMatcherChips(withPort)
    expect(chips.map((c) => c.display)).toEqual([
      'rule_set: geosite-cn',
      'protocol: dns',
      'domain_suffix: .cn',
      'domain_suffix: .local',
      'ip_cidr: 10.0.0.0/8',
      'port: 53',
      'port: 443',
      'ip_is_private: true',
    ])

    const afterRemove = removeRouteRuleMatcherValue(
      withPort,
      'domain_suffix',
      '.local'
    )
    expect(afterRemove.domain_suffix).toEqual(['.cn'])
    expect(afterRemove.rule_set).toEqual(['geosite-cn'])
    expect(afterRemove.clash_mode).toBe('rule')
  })
})

describe('Tag catalog extraction', () => {
  it('collects outbound, endpoint, dns server, http client, and rule_set tags live', () => {
    const doc: SingboxTemplateDoc = {
      outbounds: [
        { type: 'selector', tag: '🚀 节点选择' },
        { type: 'direct', tag: '🎯 直连' },
      ],
      endpoints: [{ type: 'wireguard', tag: 'wg-edge' }],
      dns: {
        servers: [
          { type: 'https', tag: 'dns-remote', server: '1.1.1.1' },
          { type: 'https', tag: 'dns-direct', server: '223.5.5.5' },
        ],
      },
      http_clients: [{ tag: 'default_http_client', detour: '🎯 直连' }],
      route: {
        rule_set: [{ type: 'remote', tag: 'geosite-cn' }],
      },
    }

    const catalog = collectTemplateTags(doc)
    expect(catalog.outboundTags).toEqual(['🚀 节点选择', '🎯 直连', 'wg-edge'])
    expect(catalog.dnsServerTags).toEqual(['dns-remote', 'dns-direct'])
    expect(catalog.httpClientTags).toEqual(['default_http_client'])
    expect(catalog.ruleSetTags).toEqual(['geosite-cn'])
  })
})

describe('Extra studio sections rendering', () => {
  const sampleDoc: SingboxTemplateDoc = {
    inbounds: [
      {
        type: 'tun',
        tag: 'tun-in',
        address: ['172.19.0.1/30'],
        auto_route: true,
      },
    ],
    log: { level: 'warn', timestamp: true },
    services: [
      { type: 'api', tag: 'api', listen: '127.0.0.1', listen_port: 9090 },
    ],
    experimental: {
      cache_file: { enabled: true, path: 'cache.db' },
      clash_api: { external_controller: '127.0.0.1:9090' },
    },
  }

  it('renders inbounds, log, services, and experimental sections', () => {
    expect(
      renderToStaticMarkup(
        <InboundsSection doc={sampleDoc} onChange={() => {}} />
      )
    ).toContain('tun-in')
    expect(
      renderToStaticMarkup(<LogSection doc={sampleDoc} onChange={() => {}} />)
    ).toContain('日志配置')
    expect(
      renderToStaticMarkup(
        <ServicesSection doc={sampleDoc} onChange={() => {}} />
      )
    ).toContain('9090')
    expect(
      renderToStaticMarkup(
        <ExperimentalSection doc={sampleDoc} onChange={() => {}} />
      )
    ).toContain('cache.db')
  })
})

describe('Template clone naming and side-by-side diff', () => {
  it('generates non-colliding clone filenames', () => {
    expect(generateCloneFilename('base.json', ['base.json'])).toBe(
      'base-copy.json'
    )
    expect(
      generateCloneFilename('base.json', ['base.json', 'base-copy.json'])
    ).toBe('base-copy-2.json')
  })

  it('computes line-by-line added and removed counts accurately', () => {
    const left = '{\n  "log": {\n    "level": "warn"\n  }\n}'
    const right =
      '{\n  "log": {\n    "level": "info",\n    "timestamp": true\n  }\n}'
    const diff = computeLineDiff(left, right)
    expect(diff.removedCount).toBe(1)
    expect(diff.addedCount).toBe(2)
    expect(diff.rows.some((r) => r.type === 'equal')).toBe(true)
  })
})
