import { arrayMove } from '@dnd-kit/sortable'
import { extractNodeEndpoint, parseNodeSingboxConfig } from './singbox-utils'
import { type TcpingResult, type TempNode } from './types'

export type SortField = 'name' | 'protocol' | 'server' | 'latency'
type SortDirection = 'asc' | 'desc'
export type SortState = {
  field: SortField
  direction: SortDirection
} | null

export type ResourceKindFilter = 'outbound' | 'endpoint'
export type LatencyStatusFilter = 'reachable' | 'timeout' | 'untested'
export type RelayStatusFilter = 'relay' | 'direct'
export type VisibilityFilter = 'visible_only' | 'include_hidden' | 'only_hidden'

export interface OperationalFacetCounts {
  kind: Record<ResourceKindFilter, number>
  status: Record<LatencyStatusFilter, number>
  relay: Record<RelayStatusFilter, number>
  hiddenCount: number
}

export function cycleSortState(
  current: SortState,
  field: SortField
): SortState {
  if (!current || current.field !== field) {
    return { field, direction: 'asc' }
  }
  if (current.direction === 'asc') {
    return { field, direction: 'desc' }
  }
  return null
}

export function getNodeLatencyStatus(
  node: TempNode,
  tcpingResults: Record<string, TcpingResult>
): LatencyStatusFilter {
  const key = node.isSaved ? String(node.dbId) : node.id
  const result = tcpingResults[key]
  if (result?.success && typeof result.latency === 'number') {
    return 'reachable'
  }
  if (result && result.success === false && !result.loading) {
    return 'timeout'
  }
  return 'untested'
}

export function isNodeRelayed(node: TempNode): boolean {
  if (node.dbNode?.chain_proxy_node_id || node.dbNode?.relay_group_name) {
    return true
  }
  const cfg = parseNodeSingboxConfig(node)
  return Boolean(typeof cfg?.detour === 'string' && cfg.detour.trim())
}

export function computeOperationalFacetCounts(
  nodes: TempNode[],
  tcpingResults: Record<string, TcpingResult>,
  hiddenCount: number
): OperationalFacetCounts {
  const counts: OperationalFacetCounts = {
    kind: { outbound: 0, endpoint: 0 },
    status: { reachable: 0, timeout: 0, untested: 0 },
    relay: { relay: 0, direct: 0 },
    hiddenCount,
  }

  for (const node of nodes) {
    const { resourceKind } = extractNodeEndpoint(node)
    counts.kind[resourceKind] += 1

    const latencyStatus = getNodeLatencyStatus(node, tcpingResults)
    counts.status[latencyStatus] += 1

    if (isNodeRelayed(node)) {
      counts.relay.relay += 1
    } else {
      counts.relay.direct += 1
    }
  }

  return counts
}

export function sortNodes(
  nodes: TempNode[],
  sortState: SortState,
  tcpingResults: Record<string, TcpingResult>
): TempNode[] {
  if (!sortState) return nodes
  const { field, direction } = sortState
  const factor = direction === 'asc' ? 1 : -1

  return [...nodes].sort((a, b) => {
    switch (field) {
      case 'name': {
        return a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) * factor
      }
      case 'protocol': {
        const pa = (a.parsed?.type || a.dbNode?.protocol || '').toLowerCase()
        const pb = (b.parsed?.type || b.dbNode?.protocol || '').toLowerCase()
        const cmp = pa.localeCompare(pb)
        if (cmp !== 0) return cmp * factor
        return a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
      }
      case 'server': {
        const ea = extractNodeEndpoint(a)
        const eb = extractNodeEndpoint(b)
        const sa = ea.server
          ? ea.port
            ? `${ea.server}:${ea.port}`
            : ea.server
          : ''
        const sb = eb.server
          ? eb.port
            ? `${eb.server}:${eb.port}`
            : eb.server
          : ''
        const cmp = sa.localeCompare(sb, undefined, { numeric: true })
        if (cmp !== 0) return cmp * factor
        return a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
      }
      case 'latency': {
        const statusRank: Record<LatencyStatusFilter, number> = {
          reachable: 0,
          timeout: 1,
          untested: 2,
        }
        const sa = getNodeLatencyStatus(a, tcpingResults)
        const sb = getNodeLatencyStatus(b, tcpingResults)
        if (statusRank[sa] !== statusRank[sb]) {
          // Reachable always comes first, then timed-out, then untested.
          return statusRank[sa] - statusRank[sb]
        }
        if (sa === 'reachable' && sb === 'reachable') {
          const ka = a.isSaved ? String(a.dbId) : a.id
          const kb = b.isSaved ? String(b.dbId) : b.id
          const la = tcpingResults[ka]?.latency ?? Number.MAX_SAFE_INTEGER
          const lb = tcpingResults[kb]?.latency ?? Number.MAX_SAFE_INTEGER
          if (la !== lb) return (la - lb) * factor
        }
        return a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
      }
    }
  })
}

/**
 * Reorders a complete list of saved node IDs when dragging `activeId` onto `overId`.
 * When `activeId` belongs to a multi-row `selectedIds` set, moves all selected IDs
 * together as a contiguous block while preserving their relative order.
 */
export function reorderNodeIds(
  currentOrder: number[],
  activeId: number,
  overId: number,
  selectedIds: Set<number>
): number[] {
  if (activeId === overId) return currentOrder
  const oldIdx = currentOrder.indexOf(activeId)
  const overIdx = currentOrder.indexOf(overId)
  if (oldIdx === -1 || overIdx === -1) return currentOrder

  if (selectedIds.has(activeId) && selectedIds.size > 1) {
    if (selectedIds.has(overId)) {
      return currentOrder
    }
    const moving = currentOrder.filter((id) => selectedIds.has(id))
    const rest = currentOrder.filter((id) => !selectedIds.has(id))
    const targetIdxInRest = rest.indexOf(overId)
    if (targetIdxInRest === -1) return currentOrder

    const insertIdx = oldIdx < overIdx ? targetIdxInRest + 1 : targetIdxInRest
    return [...rest.slice(0, insertIdx), ...moving, ...rest.slice(insertIdx)]
  }

  return arrayMove(currentOrder, oldIdx, overIdx)
}
