import { describe, expect, it } from 'vitest'
import {
  computeOperationalFacetCounts,
  cycleSortState,
  getNodeLatencyStatus,
  isNodeRelayed,
  reorderNodeIds,
  sortNodes,
} from './node-list-utils'
import { type TcpingResult, type TempNode } from './types'

function makeNode(
  id: number,
  overrides: {
    name?: string
    type?: string
    server?: string
    port?: number
    singbox?: Record<string, unknown> | null
    chain_proxy_node_id?: number | null
    relay_group_name?: string
    isSaved?: boolean
  } = {}
): TempNode {
  const name = overrides.name ?? `Node-${id}`
  const type = overrides.type ?? 'vless'
  const server = overrides.server ?? `s${id}.example.com`
  const port = overrides.port ?? 443
  return {
    id: `node-${id}`,
    dbId: id,
    isSaved: overrides.isSaved ?? true,
    rawUrl: '',
    name,
    enabled: true,
    parsed: {
      name,
      type,
      server,
      port,
    },
    singbox: overrides.singbox ?? {
      tag: name,
      type,
      server,
      server_port: port,
    },
    dbNode: {
      id,
      raw_url: '',
      node_name: name,
      protocol: type,
      parsed_config: '',
      singbox_config: '',
      original_server: server,
      enabled: true,
      tag: '',
      tags: [],
      created_at: '',
      updated_at: '',
      chain_proxy_node_id: overrides.chain_proxy_node_id ?? null,
      relay_group_name: overrides.relay_group_name ?? '',
    },
  }
}

describe('cycleSortState', () => {
  it('cycles null -> asc -> desc -> null for the same field', () => {
    const s1 = cycleSortState(null, 'name')
    expect(s1).toEqual({ field: 'name', direction: 'asc' })

    const s2 = cycleSortState(s1, 'name')
    expect(s2).toEqual({ field: 'name', direction: 'desc' })

    const s3 = cycleSortState(s2, 'name')
    expect(s3).toBeNull()
  })

  it('resets to asc when switching to a different field', () => {
    const next = cycleSortState({ field: 'name', direction: 'desc' }, 'latency')
    expect(next).toEqual({ field: 'latency', direction: 'asc' })
  })
})

describe('sortNodes', () => {
  const n1 = makeNode(1, {
    name: 'US-02',
    type: 'vmess',
    server: 'b.example.com',
    port: 8443,
  })
  const n2 = makeNode(2, {
    name: 'HK-01',
    type: 'vless',
    server: 'a.example.com',
    port: 443,
  })
  const n3 = makeNode(3, {
    name: 'JP-03',
    type: 'trojan',
    server: 'c.example.com',
    port: 443,
  })
  const n4 = makeNode(4, {
    name: 'SG-04',
    type: 'hysteria2',
    server: 'd.example.com',
    port: 443,
  })

  const tcping: Record<string, TcpingResult> = {
    '1': { success: true, latency: 180 },
    '2': { success: true, latency: 35 },
    '3': { success: false, error: 'timeout' },
    // '4' is untested
  }

  it('returns input unchanged when sortState is null', () => {
    const list = [n1, n2, n3, n4]
    expect(sortNodes(list, null, tcping)).toBe(list)
  })

  it('sorts by name ascending and descending', () => {
    const asc = sortNodes(
      [n1, n2, n3, n4],
      { field: 'name', direction: 'asc' },
      tcping
    )
    expect(asc.map((n) => n.name)).toEqual(['HK-01', 'JP-03', 'SG-04', 'US-02'])

    const desc = sortNodes(
      [n1, n2, n3, n4],
      { field: 'name', direction: 'desc' },
      tcping
    )
    expect(desc.map((n) => n.name)).toEqual([
      'US-02',
      'SG-04',
      'JP-03',
      'HK-01',
    ])
  })

  it('sorts by protocol and server:port', () => {
    const byProto = sortNodes(
      [n1, n2, n3, n4],
      { field: 'protocol', direction: 'asc' },
      tcping
    )
    expect(byProto.map((n) => n.parsed?.type)).toEqual([
      'hysteria2',
      'trojan',
      'vless',
      'vmess',
    ])

    const byServer = sortNodes(
      [n1, n2, n3, n4],
      { field: 'server', direction: 'asc' },
      tcping
    )
    expect(byServer.map((n) => n.parsed?.server)).toEqual([
      'a.example.com',
      'b.example.com',
      'c.example.com',
      'd.example.com',
    ])
  })

  it('sorts latency with reachable numeric ms first, then timed-out, then untested in both asc and desc', () => {
    const asc = sortNodes(
      [n4, n3, n1, n2],
      { field: 'latency', direction: 'asc' },
      tcping
    )
    expect(asc.map((n) => n.dbId)).toEqual([2, 1, 3, 4])

    const desc = sortNodes(
      [n4, n3, n1, n2],
      { field: 'latency', direction: 'desc' },
      tcping
    )
    expect(desc.map((n) => n.dbId)).toEqual([1, 2, 3, 4])
  })
})

describe('operational facets and relay detection', () => {
  it('detects latency status and relay status accurately', () => {
    const directNode = makeNode(1)
    const chainNode = makeNode(2, { chain_proxy_node_id: 9 })
    const relayGroupNode = makeNode(3, { relay_group_name: 'IEPL-Relay' })
    const detourNode = makeNode(4, {
      singbox: {
        tag: 'Node-4',
        type: 'vless',
        server: 's4.example.com',
        server_port: 443,
        detour: 'relay-outbound',
      },
    })
    const wgEndpoint = makeNode(5, {
      type: 'wireguard',
      singbox: {
        tag: 'wg-1',
        type: 'wireguard',
        peers: [{ address: '1.2.3.4', port: 51820 }],
      },
    })

    expect(isNodeRelayed(directNode)).toBe(false)
    expect(isNodeRelayed(chainNode)).toBe(true)
    expect(isNodeRelayed(relayGroupNode)).toBe(true)
    expect(isNodeRelayed(detourNode)).toBe(true)

    const tcping: Record<string, TcpingResult> = {
      '1': { success: true, latency: 42 },
      '2': { success: false, error: 'timeout' },
      '3': { success: false, loading: true },
    }
    expect(getNodeLatencyStatus(directNode, tcping)).toBe('reachable')
    expect(getNodeLatencyStatus(chainNode, tcping)).toBe('timeout')
    expect(getNodeLatencyStatus(relayGroupNode, tcping)).toBe('untested')

    const counts = computeOperationalFacetCounts(
      [directNode, chainNode, relayGroupNode, detourNode, wgEndpoint],
      tcping,
      2
    )
    expect(counts).toEqual({
      kind: { outbound: 4, endpoint: 1 },
      status: { reachable: 1, timeout: 1, untested: 3 },
      relay: { relay: 3, direct: 2 },
      hiddenCount: 2,
    })
  })
})

describe('reorderNodeIds', () => {
  it('moves a single node when not dragging a multi-selection', () => {
    expect(reorderNodeIds([1, 2, 3, 4, 5], 2, 4, new Set())).toEqual([
      1, 3, 4, 2, 5,
    ])
    expect(reorderNodeIds([1, 2, 3, 4, 5], 4, 2, new Set([4]))).toEqual([
      1, 4, 2, 3, 5,
    ])
  })

  it('moves all selected nodes as a contiguous block downward preserving relative order', () => {
    const selected = new Set([1, 3])
    expect(reorderNodeIds([1, 2, 3, 4, 5], 1, 4, selected)).toEqual([
      2, 4, 1, 3, 5,
    ])
  })

  it('moves all selected nodes as a contiguous block upward preserving relative order', () => {
    const selected = new Set([3, 5])
    expect(reorderNodeIds([1, 2, 3, 4, 5], 5, 2, selected)).toEqual([
      1, 3, 5, 2, 4,
    ])
  })

  it('is a no-op when dropping a selected node onto another selected node', () => {
    const order = [1, 2, 3, 4, 5]
    const selected = new Set([1, 3])
    expect(reorderNodeIds(order, 1, 3, selected)).toBe(order)
  })
})
