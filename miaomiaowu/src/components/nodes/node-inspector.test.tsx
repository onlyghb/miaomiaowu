import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { resolveDialogCloseDecision } from '@/hooks/use-guarded-dialog-close'
import { JsonCodeEditor } from './json-code-editor'
import {
  applyJsonTextDraft,
  applyResourceKindDraft,
  isInspectorDirty,
  parseCommaSeparatedList,
  parseWireGuardReserved,
  type InspectorDraft,
  type InspectorSnapshot,
} from './node-inspector-state'
import { NodeProtocolBadge } from './node-protocol-badge'
import {
  createDefaultSingboxTemplate,
  inferResourceKind,
  reorderSingboxConfig,
  validateSingboxJson,
} from './singbox-utils'
import { PROTOCOL_COLORS, type TempNode } from './types'

function makeNode(type: string, name = 'Test Node'): TempNode {
  return {
    id: `node-${type}`,
    rawUrl: '',
    name,
    enabled: true,
    parsed: {
      name,
      type,
      server: 'example.com',
      port: 443,
    },
    singbox: null,
  }
}

describe('inferResourceKind', () => {
  it('classifies tailscale endpoints without peers array as endpoint', () => {
    expect(
      inferResourceKind({
        type: 'tailscale',
        tag: 'ts-ep',
        auth_key: 'tskey-123',
      })
    ).toBe('endpoint')
  })

  it('classifies wireguard as endpoint with or without peers array', () => {
    expect(inferResourceKind({ type: 'wireguard', tag: 'wg-ep' })).toBe(
      'endpoint'
    )
    expect(
      inferResourceKind({
        type: 'wireguard',
        tag: 'wg-ep',
        peers: [{ address: '1.2.3.4', port: 51820 }],
      })
    ).toBe('endpoint')
  })

  it('classifies outbound protocols such as snell and vless as outbound', () => {
    expect(
      inferResourceKind({
        type: 'snell',
        tag: 'snell-1',
        server: 'example.com',
        server_port: 6160,
        psk: 'secret',
        version: 4,
      })
    ).toBe('outbound')
    expect(inferResourceKind({ type: 'vless', tag: 'vless-1' })).toBe(
      'outbound'
    )
  })

  it('honors explicitKind and config.resource_kind when provided', () => {
    expect(inferResourceKind({ type: 'vless', tag: 'v1' }, 'endpoint')).toBe(
      'endpoint'
    )
    expect(
      inferResourceKind({
        type: 'vless',
        tag: 'v1',
        resource_kind: 'endpoint',
      })
    ).toBe('endpoint')
  })
})

describe('NodeInspectorSheet draft state transitions', () => {
  it('preserves both config.type and resourceKind across back-to-back updates when switching to wireguard or tailscale', () => {
    const node = makeNode('vless', 'HK-01')
    const initial: InspectorSnapshot = {
      jsonText: JSON.stringify(
        {
          tag: 'HK-01',
          type: 'vless',
          server: 'hk.example.com',
          server_port: 443,
          detour: 'relay-1',
        },
        null,
        2
      ),
      resourceKind: 'outbound',
    }

    // Switch vless -> wireguard (setJsonText followed immediately by setResourceKind)
    const wgJson = JSON.stringify(
      reorderSingboxConfig({
        ...JSON.parse(initial.jsonText),
        type: 'wireguard',
      }),
      null,
      2
    )
    let draft: InspectorDraft | null = null
    draft = applyJsonTextDraft(draft, node, initial, wgJson)
    draft = applyResourceKindDraft(draft, node, initial, 'endpoint')

    expect(draft.resourceKind).toBe('endpoint')
    const wgParsed = JSON.parse(draft.jsonText)
    expect(wgParsed.type).toBe('wireguard')
    expect(wgParsed.detour).toBe('relay-1')
    expect(isInspectorDirty(draft, initial)).toBe(true)

    // Switch wireguard -> tailscale
    const tsJson = JSON.stringify(
      reorderSingboxConfig({
        ...wgParsed,
        type: 'tailscale',
        auth_key: 'tskey-auth-123',
      }),
      null,
      2
    )
    draft = applyJsonTextDraft(draft, node, initial, tsJson)
    draft = applyResourceKindDraft(draft, node, initial, 'endpoint')

    expect(draft.resourceKind).toBe('endpoint')
    const tsParsed = JSON.parse(draft.jsonText)
    expect(tsParsed.type).toBe('tailscale')
    expect(tsParsed.auth_key).toBe('tskey-auth-123')
    expect(tsParsed.detour).toBe('relay-1')
  })

  it('detects dirty state and resolves close guard decisions accurately', () => {
    const initial: InspectorSnapshot = {
      jsonText: '{"tag":"n1","type":"vless"}',
      resourceKind: 'outbound',
    }

    expect(isInspectorDirty({ ...initial }, initial)).toBe(false)
    expect(
      resolveDialogCloseDecision({
        isDirty: isInspectorDirty({ ...initial }, initial),
        isPending: false,
      })
    ).toBe('close')

    const editedJson: InspectorSnapshot = {
      ...initial,
      jsonText: '{"tag":"n1-edited","type":"vless"}',
    }
    expect(isInspectorDirty(editedJson, initial)).toBe(true)
    expect(
      resolveDialogCloseDecision({
        isDirty: isInspectorDirty(editedJson, initial),
        isPending: false,
      })
    ).toBe('confirm')

    const editedKind: InspectorSnapshot = {
      ...initial,
      resourceKind: 'endpoint',
    }
    expect(isInspectorDirty(editedKind, initial)).toBe(true)
    expect(
      resolveDialogCloseDecision({
        isDirty: isInspectorDirty(editedKind, initial),
        isPending: true,
      })
    ).toBe('block')
  })
})

describe('WireGuard and sing-box 1.14 field helpers', () => {
  it('parses comma-separated CIDR lists and 3-byte reserved arrays', () => {
    expect(
      parseCommaSeparatedList('172.16.0.2/32, 2606:4700:110::2/128')
    ).toEqual(['172.16.0.2/32', '2606:4700:110::2/128'])
    expect(parseCommaSeparatedList('0.0.0.0/0，::/0')).toEqual([
      '0.0.0.0/0',
      '::/0',
    ])
    expect(parseCommaSeparatedList('  ,  ')).toEqual([])

    expect(parseWireGuardReserved('0, 0, 0')).toEqual([0, 0, 0])
    expect(parseWireGuardReserved('12, 34, 56, 78')).toEqual([12, 34, 56])
    expect(parseWireGuardReserved('abc, -1, 256, 42')).toEqual([42])
    expect(parseWireGuardReserved('')).toEqual([])
  })

  it('validates Tailscale and Snell sing-box JSON while preserving unknown fields', () => {
    const tailscaleValidation = validateSingboxJson(
      JSON.stringify({
        tag: 'ts-node',
        type: 'tailscale',
        auth_key: 'tskey-auth-123',
        hostname: 'pandas-house-node',
        ephemeral: true,
        exit_node_allow_lan_access: true,
        advertise_tags: ['tag:exit'],
      })
    )
    expect(tailscaleValidation.valid).toBe(true)
    expect(tailscaleValidation.parsed?.advertise_tags).toEqual(['tag:exit'])

    const snellValidation = validateSingboxJson(
      JSON.stringify({
        tag: 'snell-node',
        type: 'snell',
        server: 'snell.example.com',
        server_port: 6160,
        psk: 'secret-psk',
        version: 4,
        obfs_mode: 'http',
        obfs_host: 'bing.com',
        reuse: true,
        detour: 'relay',
      })
    )
    expect(snellValidation.valid).toBe(true)
    expect(snellValidation.parsed?.detour).toBe('relay')
  })
})

describe('PROTOCOL_COLORS and NodeProtocolBadge', () => {
  it('defines distinct non-gray colors for canonical sing-box 1.14 keys and legacy keys', () => {
    for (const key of [
      'shadowsocks',
      'socks',
      'tailscale',
      'http',
      'ss',
      'socks5',
      'wireguard',
      'snell',
    ]) {
      expect(PROTOCOL_COLORS[key]).toBeDefined()
      expect(PROTOCOL_COLORS[key]).not.toContain('bg-gray-500/10')
    }
  })

  it('renders NodeProtocolBadge with distinct non-gray classes for shadowsocks, socks, tailscale, and http', () => {
    for (const protocol of ['shadowsocks', 'socks', 'tailscale', 'http']) {
      const html = renderToStaticMarkup(
        <NodeProtocolBadge node={makeNode(protocol)} />
      )
      expect(html).toContain(protocol.toUpperCase())
      expect(html).not.toContain('bg-gray-500/10')
    }

    const overridden = renderToStaticMarkup(
      <NodeProtocolBadge
        node={makeNode('vless')}
        protocolOverride='wireguard'
      />
    )
    expect(overridden).toContain('WIREGUARD')
    expect(overridden).toContain('text-orange-700')
  })
})

describe('createDefaultSingboxTemplate', () => {
  it('generates valid sing-box 1.14 templates for all 13 supported protocols', () => {
    const protocols = [
      'vless',
      'vmess',
      'trojan',
      'shadowsocks',
      'hysteria2',
      'hysteria',
      'tuic',
      'anytls',
      'socks',
      'http',
      'snell',
      'wireguard',
      'tailscale',
    ]

    for (const protocol of protocols) {
      const tpl = createDefaultSingboxTemplate(protocol, `node-${protocol}`)
      expect(tpl.type).toBe(protocol)
      expect(tpl.tag).toBe(`node-${protocol}`)
      const validation = validateSingboxJson(JSON.stringify(tpl))
      expect(validation.valid).toBe(true)
    }

    const wg = createDefaultSingboxTemplate('wireguard', 'wg-1')
    expect(inferResourceKind(wg)).toBe('endpoint')
    expect(Array.isArray(wg.peers)).toBe(true)

    const ts = createDefaultSingboxTemplate('tailscale', 'ts-1')
    expect(inferResourceKind(ts)).toBe('endpoint')
  })
})

describe('JsonCodeEditor', () => {
  it('renders a single editable textarea with line numbers and syntax highlighting', () => {
    const sample = JSON.stringify(
      { tag: 'HK-01', type: 'vless', server_port: 443, enabled: true },
      null,
      2
    )
    const html = renderToStaticMarkup(
      <JsonCodeEditor value={sample} onChange={() => {}} />
    )
    expect(html).toContain('<textarea')
    expect(html).toContain('HK-01')
    expect(html).toContain('443')
    // 6 lines of formatted JSON should render line numbers 1..6
    expect(html).toContain('>1<')
    expect(html).toContain('>6<')
  })
})
