import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, useNavigate, useSearch } from '@tanstack/react-router'
import { type DragEndEvent, type DragStartEvent } from '@dnd-kit/core'
import { Gauge } from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { api } from '@/lib/api'
import {
  countryCodeToFlag,
  getGeoIPInfo,
  hasRegionEmoji,
} from '@/lib/country-flag'
import { getApiErrorMessage } from '@/lib/handle-server-error'
import { useProfileQuery } from '@/lib/profile'
import { type ProxyNode, type SingboxProxy } from '@/lib/proxy-types'
import { requireAuth } from '@/lib/route-guards'
import { stripSearchParam, useOneShotUrlAction } from '@/lib/url-actions'
import { useExternalSyncSelection } from '@/hooks/use-external-sync-selection'
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { ExternalSyncNodeDialog } from '@/components/external-sync-node-dialog'
import { HideNodesDialog } from '@/components/hide-nodes-dialog'
import { NodeProbeDialog } from '@/components/node-probe-dialog'
import { NodeQrCodeDialog } from '@/components/node-qr-code-dialog'
import { NodeBulkActionBar } from '@/components/nodes/node-bulk-action-bar'
import {
  NodeInspectorSheet,
  type DetourOption,
} from '@/components/nodes/node-inspector-sheet'
import {
  computeOperationalFacetCounts,
  cycleSortState,
  getNodeLatencyStatus,
  isNodeRelayed,
  reorderNodeIds,
  sortNodes,
  type LatencyStatusFilter,
  type RelayStatusFilter,
  type ResourceKindFilter,
  type SortField,
  type SortState,
  type VisibilityFilter,
} from '@/components/nodes/node-list-utils'
import { NodeSecondaryDialogs } from '@/components/nodes/node-secondary-dialogs'
import { NodeTable } from '@/components/nodes/node-table'
import { NodeWorkbenchToolbar } from '@/components/nodes/node-workbench-toolbar'
import { SingboxImportDialog } from '@/components/nodes/singbox-import-dialog'
import {
  extractNodeEndpoint,
  inferResourceKind,
  reorderSingboxConfig,
} from '@/components/nodes/singbox-utils'
import {
  isIpAddress,
  type EditingNodeState,
  type IpMenuState,
  type ParsedNode,
  type TcpingResult,
  type TempNode,
} from '@/components/nodes/types'
import { QueryErrorAlert } from '@/components/query-error-alert'
import { SpeedTestDialog } from '@/components/speedtest-dialog'

export const Route = createFileRoute('/nodes/')({
  validateSearch: (
    search: Record<string, unknown>
  ): { action?: string; inspect?: string } => ({
    action: typeof search.action === 'string' ? search.action : undefined,
    inspect: typeof search.inspect === 'string' ? search.inspect : undefined,
  }),
  beforeLoad: () => {
    requireAuth()
  },
  component: NodesPage,
})

async function exportNodeUri(node: ParsedNode): Promise<string> {
  const response = await api.post('/api/admin/nodes/export-uri', {
    singbox_config: node.singbox_config,
    node_name: node.node_name,
  })
  const uri = (response.data as { uri?: string })?.uri
  if (!uri) {
    throw new Error('后端未返回有效的分享 URI')
  }
  return uri
}

function updateSingboxConfigTag(
  config: string | null | undefined,
  tag: string
): string {
  if (!config) return ''
  try {
    const parsed = JSON.parse(config) as Record<string, unknown>
    if (parsed && typeof parsed === 'object') {
      parsed.tag = tag
    }
    return JSON.stringify(parsed)
  } catch {
    return config
  }
}

type NodeUpdatePayload = {
  raw_url: string
  node_name: string
  protocol: string
  parsed_config: string
  singbox_config: string
  resource_kind?: string
  enabled: boolean
  tag: string
  tags: string[]
  chain_proxy_node_id: number | null
}

function buildNodeUpdatePayload(
  node: ParsedNode,
  overrides: Partial<NodeUpdatePayload> = {}
): NodeUpdatePayload {
  return {
    raw_url: node.raw_url,
    node_name: node.node_name,
    protocol: node.protocol,
    parsed_config: node.parsed_config,
    singbox_config: node.singbox_config,
    resource_kind: node.resource_kind,
    enabled: node.enabled,
    tag: node.tag,
    tags: node.tags || [node.tag],
    chain_proxy_node_id: node.chain_proxy_node_id ?? null,
    ...overrides,
  }
}

type ResolveNodeRegionFlagResult =
  | { status: 'ok'; flag: string }
  | { status: 'no-ip' }
  | { status: 'no-region' }

async function resolveNodeRegionFlag(
  server: string,
  options?: { ignoreDnsError?: boolean }
): Promise<ResolveNodeRegionFlagResult> {
  let ip = server
  if (!isIpAddress(server)) {
    try {
      const dnsRes = await api.get(
        `/api/dns/resolve?hostname=${encodeURIComponent(server)}`
      )
      ip = dnsRes.data?.ips?.[0] || ''
    } catch (error) {
      if (options?.ignoreDnsError) {
        return { status: 'no-ip' }
      }
      throw error
    }
  }
  if (!ip) {
    return { status: 'no-ip' }
  }
  const geo = await getGeoIPInfo(ip)
  const flag = geo?.country_code ? countryCodeToFlag(geo.country_code) : ''
  if (!flag) {
    return { status: 'no-region' }
  }
  return { status: 'ok', flag }
}

function toggleSetItem<T>(prev: Set<T>, item: T): Set<T> {
  const next = new Set(prev)
  if (next.has(item)) next.delete(item)
  else next.add(item)
  return next
}

function buildTempNodeFromSaved(node: ParsedNode): TempNode {
  let parsedCfg: SingboxProxy | null = null
  try {
    const raw = node.singbox_config || node.parsed_config
    if (raw) {
      parsedCfg = JSON.parse(raw) as SingboxProxy
    }
  } catch {
    parsedCfg = null
  }

  const peer = Array.isArray(parsedCfg?.peers)
    ? (parsedCfg?.peers[0] as Record<string, unknown> | undefined)
    : undefined
  const server =
    (typeof parsedCfg?.server === 'string' && parsedCfg.server) ||
    (typeof peer?.address === 'string' && peer.address) ||
    ''
  const port =
    typeof parsedCfg?.server_port === 'number'
      ? parsedCfg.server_port
      : typeof peer?.port === 'number'
        ? peer.port
        : typeof parsedCfg?.port === 'number'
          ? parsedCfg.port
          : 0

  const proxyNode: ProxyNode | null = parsedCfg
    ? {
        ...parsedCfg,
        name: node.node_name,
        type: (typeof parsedCfg.type === 'string'
          ? parsedCfg.type
          : node.protocol
        ).toLowerCase(),
        server,
        port,
      }
    : {
        name: node.node_name,
        type: node.protocol.toLowerCase(),
        server,
        port,
      }

  return {
    id: `saved-${node.id}`,
    rawUrl: node.raw_url,
    name: node.node_name,
    parsed: proxyNode,
    singbox: parsedCfg ?? proxyNode,
    enabled: node.enabled,
    originalServer: node.original_server,
    tag: node.tag,
    isSaved: true,
    dbId: node.id,
    dbNode: node,
  }
}

function NodesPage() {
  const queryClient = useQueryClient()
  const { auth } = useAuthStore()
  const navigate = useNavigate({ from: '/nodes/' })
  const searchParams = useSearch({ from: '/nodes/' })
  const externalSyncSelection = useExternalSyncSelection()

  // Search, multi-facet filter & sort state
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedProtocols, setSelectedProtocols] = useState<Set<string>>(
    () => new Set()
  )
  const [selectedTags, setSelectedTags] = useState<Set<string>>(() => new Set())
  const [selectedKinds, setSelectedKinds] = useState<Set<ResourceKindFilter>>(
    () => new Set()
  )
  const [selectedStatuses, setSelectedStatuses] = useState<
    Set<LatencyStatusFilter>
  >(() => new Set())
  const [selectedRelays, setSelectedRelays] = useState<Set<RelayStatusFilter>>(
    () => new Set()
  )
  const [visibilityFilter, setVisibilityFilter] =
    useState<VisibilityFilter>('visible_only')
  const [sortState, setSortState] = useState<SortState>(null)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(50)

  // Selection & inspector state
  const [selectedNodeIds, setSelectedNodeIds] = useState<Set<number>>(
    () => new Set()
  )
  const [inspectNodeId, setInspectNodeId] = useState<string | null>(null)
  const [createInspectorOpen, setCreateInspectorOpen] = useState(false)
  const [editingNode, setEditingNode] = useState<EditingNodeState | null>(null)
  const [activeDragId, setActiveDragId] = useState<string | null>(null)
  const uriExportInFlightRef = useRef<Set<number>>(new Set())

  // Dialog states
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const [speedDialogOpen, setSpeedDialogOpen] = useState(false)
  const [speedDialogMin, setSpeedDialogMin] = useState(false)
  const [nodeProbeOpen, setNodeProbeOpen] = useState(false)
  const [hideDialogOpen, setHideDialogOpen] = useState(false)
  const [clearAllOpen, setClearAllOpen] = useState(false)
  const showHiddenNodes = visibilityFilter !== 'visible_only'

  const [qrNode, setQrNode] = useState<{ name: string; uri: string } | null>(
    null
  )
  const [uriDialogText, setUriDialogText] = useState<string | null>(null)
  const [tagManageNodeId, setTagManageNodeId] = useState<number | null>(null)
  const [batchTagOpen, setBatchTagOpen] = useState(false)
  const [batchRenameOpen, setBatchRenameOpen] = useState(false)
  const [batchRenameInitialText, setBatchRenameInitialText] = useState('')
  const [realityOpen, setRealityOpen] = useState(false)
  const [exchangeSourceNode, setExchangeSourceNode] =
    useState<ParsedNode | null>(null)
  const [ipMenuState, setIpMenuState] = useState<IpMenuState | null>(null)
  const [tempSubOpen, setTempSubOpen] = useState(false)
  const [tempSubSingleNodeId, setTempSubSingleNodeId] = useState<number | null>(
    null
  )
  const [tempSubUrl, setTempSubUrl] = useState('')
  const [tempSubGenerating, setTempSubGenerating] = useState(false)

  // Transient latency & async row flags
  const [tcpingResults, setTcpingResults] = useState<
    Record<string, TcpingResult>
  >({})
  const [batchTcpingLoading, setBatchTcpingLoading] = useState(false)
  const [resolvingIpFor, setResolvingIpFor] = useState<string | null>(null)
  const [addingRegionEmoji, setAddingRegionEmoji] = useState(false)
  const [addingRegionEmojiFor, setAddingRegionEmojiFor] = useState<
    string | null
  >(null)

  // Order state synced with /api/user/config
  const [nodeOrder, setNodeOrder] = useState<number[]>([])
  const nodeOrderSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  )

  const { data: userConfig } = useQuery({
    queryKey: ['user-config'],
    queryFn: async () => {
      const response = await api.get('/api/user/config')
      return response.data as { node_order?: number[] }
    },
    enabled: Boolean(auth.accessToken),
  })

  useEffect(() => {
    if (Array.isArray(userConfig?.node_order)) {
      setNodeOrder(userConfig.node_order)
    }
  }, [userConfig?.node_order])

  useEffect(() => {
    return () => {
      if (nodeOrderSaveTimerRef.current) {
        clearTimeout(nodeOrderSaveTimerRef.current)
      }
    }
  }, [])

  const updateNodeOrderMutation = useMutation({
    mutationFn: async (order: number[]) => {
      await api.put('/api/user/config', { node_order: order })
    },
    onError: () => {
      toast.error('保存节点排序失败')
    },
  })

  const { mutate: updateNodeOrderMutate } = updateNodeOrderMutation

  const debouncedSaveNodeOrder = useCallback(
    (order: number[]) => {
      setNodeOrder(order)
      if (nodeOrderSaveTimerRef.current) {
        clearTimeout(nodeOrderSaveTimerRef.current)
      }
      nodeOrderSaveTimerRef.current = setTimeout(() => {
        updateNodeOrderMutate(order)
      }, 400)
    },
    [updateNodeOrderMutate]
  )

  const {
    data: profile,
    isLoading: profileLoading,
    isError: profileError,
  } = useProfileQuery()
  const isAdmin = Boolean(profile?.is_admin)

  // Fetch saved nodes
  const {
    data: nodesData,
    isPending: isNodesPending,
    isError: isNodesError,
    isFetching: isNodesFetching,
    refetch: refetchNodes,
  } = useQuery({
    queryKey: ['nodes'],
    queryFn: async () => {
      const response = await api.get('/api/admin/nodes')
      return response.data as { nodes: ParsedNode[] }
    },
    enabled: Boolean(isAdmin && auth.accessToken),
  })

  const savedNodes = useMemo(() => nodesData?.nodes ?? [], [nodesData?.nodes])

  // Fetch hidden nodes
  const hiddenNodesQ = useQuery({
    queryKey: ['nodes-hidden'],
    queryFn: async () =>
      (await api.get('/api/admin/nodes/hidden')).data as { ids: number[] },
    enabled: Boolean(isAdmin && auth.accessToken),
  })
  const hiddenNodeIds = useMemo(
    () => new Set<number>(hiddenNodesQ.data?.ids ?? []),
    [hiddenNodesQ.data]
  )

  const clearNodeSearchParam = useCallback(
    (key: 'action' | 'inspect') => {
      void navigate({
        search: (prev) => stripSearchParam(prev, key),
        replace: true,
      })
    },
    [navigate]
  )

  // Handle one-shot URL search params from Command Palette (?action=import or ?inspect=<id>)
  useOneShotUrlAction({
    value: searchParams.action === 'import' ? 'import' : undefined,
    onConsume: () => {
      setImportDialogOpen(true)
    },
    onClear: () => clearNodeSearchParam('action'),
  })

  const inspectTargetId = searchParams.inspect
    ? `saved-${searchParams.inspect}`
    : undefined
  const hasInspectTarget = Boolean(
    inspectTargetId &&
      savedNodes.some((n) => `saved-${n.id}` === inspectTargetId)
  )

  useOneShotUrlAction({
    value: inspectTargetId,
    ready: hasInspectTarget,
    onConsume: (targetId) => {
      setInspectNodeId(targetId)
    },
    onClear: () => clearNodeSearchParam('inspect'),
  })

  // Prune stale selected IDs when nodes change
  useEffect(() => {
    if (!nodesData) return
    const validIds = new Set(savedNodes.map((n) => n.id))
    setSelectedNodeIds((prev) => {
      const next = new Set(Array.from(prev).filter((id) => validIds.has(id)))
      return next.size === prev.size ? prev : next
    })
  }, [nodesData, savedNodes])

  const nodeIdToName = useMemo(() => {
    const map = new Map<number, string>()
    for (const n of savedNodes) map.set(n.id, n.node_name)
    return map
  }, [savedNodes])

  // Ordered display nodes
  const displayNodes = useMemo(() => {
    const mapped = savedNodes.map(buildTempNodeFromSaved)
    if (nodeOrder.length === 0) return mapped
    const rank = new Map(nodeOrder.map((id, idx) => [id, idx]))
    return [...mapped].sort((a, b) => {
      const ra = a.dbId !== undefined ? rank.get(a.dbId) : undefined
      const rb = b.dbId !== undefined ? rank.get(b.dbId) : undefined
      if (ra === undefined && rb === undefined) return 0
      if (ra === undefined) return 1
      if (rb === undefined) return -1
      return ra - rb
    })
  }, [savedNodes, nodeOrder])

  const visibleListNodes = useMemo(() => {
    if (visibilityFilter === 'only_hidden') {
      return displayNodes.filter((n) =>
        Boolean(n.isSaved && n.dbId && hiddenNodeIds.has(n.dbId))
      )
    }
    if (visibilityFilter === 'include_hidden' || hiddenNodeIds.size === 0) {
      return displayNodes
    }
    return displayNodes.filter(
      (n) => !(n.isSaved && n.dbId && hiddenNodeIds.has(n.dbId))
    )
  }, [displayNodes, hiddenNodeIds, visibilityFilter])

  const hiddenCount = useMemo(
    () => savedNodes.filter((n) => hiddenNodeIds.has(n.id)).length,
    [savedNodes, hiddenNodeIds]
  )

  const facetCounts = useMemo(
    () =>
      computeOperationalFacetCounts(
        visibleListNodes,
        tcpingResults,
        hiddenCount
      ),
    [visibleListNodes, tcpingResults, hiddenCount]
  )

  const detourOptions = useMemo<DetourOption[]>(() => {
    const options: DetourOption[] = []
    const seen = new Set<string>()
    for (const n of savedNodes) {
      if (n.relay_group_name && !seen.has(n.relay_group_name)) {
        seen.add(n.relay_group_name)
        options.push({
          value: n.relay_group_name,
          label: `[中转组] ${n.relay_group_name}`,
          kind: 'relay_group',
        })
      }
    }
    for (const n of savedNodes) {
      if (n.node_name && !seen.has(n.node_name)) {
        seen.add(n.node_name)
        options.push({
          value: n.node_name,
          label: n.node_name,
          kind: 'node',
        })
      }
    }
    return options
  }, [savedNodes])

  // Available protocols & tags for multi-facet chips
  const availableProtocols = useMemo(() => {
    const counts = new Map<string, number>()
    for (const n of visibleListNodes) {
      const proto = (n.parsed?.type || n.dbNode?.protocol || '').toLowerCase()
      if (!proto) continue
      counts.set(proto, (counts.get(proto) ?? 0) + 1)
    }
    return Array.from(counts.entries())
      .map(([protocol, count]) => ({ protocol, count }))
      .sort((a, b) => b.count - a.count)
  }, [visibleListNodes])

  const availableTags = useMemo(() => {
    const counts = new Map<string, number>()
    for (const n of visibleListNodes) {
      const tags = n.dbNode?.tags?.length ? n.dbNode.tags : n.tag ? [n.tag] : []
      for (const t of tags) {
        if (!t) continue
        counts.set(t, (counts.get(t) ?? 0) + 1)
      }
    }
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
  }, [visibleListNodes])

  const allUniqueTags = useMemo(
    () => availableTags.map((t) => t.tag),
    [availableTags]
  )

  // Instant search + multi-select protocol + multi-select tag filter
  const deferredSearch = useDeferredValue(searchQuery.trim().toLowerCase())

  const filteredNodes = useMemo(() => {
    return visibleListNodes.filter((node) => {
      if (selectedKinds.size > 0) {
        const { resourceKind } = extractNodeEndpoint(node)
        if (!selectedKinds.has(resourceKind)) return false
      }

      if (selectedStatuses.size > 0) {
        const status = getNodeLatencyStatus(node, tcpingResults)
        if (!selectedStatuses.has(status)) return false
      }

      if (selectedRelays.size > 0) {
        const relayStatus: RelayStatusFilter = isNodeRelayed(node)
          ? 'relay'
          : 'direct'
        if (!selectedRelays.has(relayStatus)) return false
      }

      if (selectedProtocols.size > 0) {
        const proto = (
          node.parsed?.type ||
          node.dbNode?.protocol ||
          ''
        ).toLowerCase()
        if (!selectedProtocols.has(proto)) return false
      }

      if (selectedTags.size > 0) {
        const nodeTags = node.dbNode?.tags?.length
          ? node.dbNode.tags
          : node.tag
            ? [node.tag]
            : []
        if (!nodeTags.some((t) => selectedTags.has(t))) return false
      }

      if (deferredSearch) {
        const { server, port } = extractNodeEndpoint(node)
        const tags = node.dbNode?.tags?.length
          ? node.dbNode.tags.join(' ')
          : node.tag || ''
        const haystack =
          `${node.name} ${node.parsed?.type ?? ''} ${server} ${port || ''} ${tags}`.toLowerCase()
        if (!haystack.includes(deferredSearch)) return false
      }

      return true
    })
  }, [
    visibleListNodes,
    selectedKinds,
    selectedStatuses,
    selectedRelays,
    selectedProtocols,
    selectedTags,
    deferredSearch,
    tcpingResults,
  ])

  const sortedNodes = useMemo(
    () => sortNodes(filteredNodes, sortState, tcpingResults),
    [filteredNodes, sortState, tcpingResults]
  )

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    selectedProtocols.size > 0 ||
    selectedTags.size > 0 ||
    selectedKinds.size > 0 ||
    selectedStatuses.size > 0 ||
    selectedRelays.size > 0 ||
    visibilityFilter !== 'visible_only'

  const isDragDisabled = hasActiveFilters || sortState !== null

  useEffect(() => {
    setPage(1)
  }, [
    deferredSearch,
    selectedProtocols,
    selectedTags,
    selectedKinds,
    selectedStatuses,
    selectedRelays,
    visibilityFilter,
    sortState,
  ])

  const totalPages = Math.max(1, Math.ceil(sortedNodes.length / pageSize))
  useEffect(() => {
    if (page > totalPages) setPage(totalPages)
  }, [page, totalPages])

  const paginatedNodes = useMemo(() => {
    const start = (page - 1) * pageSize
    return sortedNodes.slice(start, start + pageSize)
  }, [sortedNodes, page, pageSize])

  const inspectedNode = useMemo(
    () => displayNodes.find((n) => n.id === inspectNodeId) ?? null,
    [displayNodes, inspectNodeId]
  )

  const tagManageNode = useMemo(
    () => savedNodes.find((n) => n.id === tagManageNodeId) ?? null,
    [savedNodes, tagManageNodeId]
  )

  const realityCandidates = useMemo(
    () =>
      savedNodes.filter((n) => {
        if (!selectedNodeIds.has(n.id)) return false
        try {
          const cfg = JSON.parse(n.singbox_config) as Record<string, unknown>
          const tls = cfg.tls as Record<string, unknown> | undefined
          const reality = tls?.reality as Record<string, unknown> | undefined
          return (
            typeof cfg.type === 'string' &&
            cfg.type.toLowerCase() === 'vless' &&
            Boolean(reality?.enabled)
          )
        } catch {
          return false
        }
      }),
    [savedNodes, selectedNodeIds]
  )

  // Mutations
  const createNodeMutation = useMutation({
    mutationFn: async (payload: {
      nodeName: string
      protocol: string
      singboxConfig: string
      resourceKind: 'outbound' | 'endpoint'
    }) => {
      const response = await api.post('/api/admin/nodes', {
        raw_url: '',
        node_name: payload.nodeName,
        protocol: payload.protocol,
        parsed_config: payload.singboxConfig,
        singbox_config: payload.singboxConfig,
        resource_kind: payload.resourceKind,
        enabled: true,
        tag: '手动创建',
        tags: ['手动创建'],
      })
      return response.data as { node?: ParsedNode }
    },
    onSuccess: (data) => {
      if (data.node?.id) {
        debouncedSaveNodeOrder([data.node.id, ...nodeOrder])
      }
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      toast.success('节点创建成功')
      setCreateInspectorOpen(false)
    },
    onError: (error: unknown) => {
      toast.error(getApiErrorMessage(error, '节点创建失败'))
    },
  })

  const updateConfigMutation = useMutation({
    mutationFn: async (payload: {
      nodeId: number
      singboxConfig: string
      resourceKind: 'outbound' | 'endpoint'
    }) => {
      const response = await api.put(
        `/api/admin/nodes/${payload.nodeId}/config`,
        {
          singbox_config: payload.singboxConfig,
          resource_kind: payload.resourceKind,
        }
      )
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      toast.success('节点 sing-box 配置已更新')
      setInspectNodeId(null)
    },
    onError: (error: unknown) => {
      toast.error(getApiErrorMessage(error, '节点配置更新失败'))
    },
  })

  const updateNodeNameMutation = useMutation({
    mutationFn: async ({ id, name }: { id: number; name: string }) => {
      const target = savedNodes.find((n) => n.id === id)
      if (!target) throw new Error('未找到节点')
      const updatedSingbox = updateSingboxConfigTag(target.singbox_config, name)
      const response = await api.put(
        `/api/admin/nodes/${id}`,
        buildNodeUpdatePayload(target, {
          node_name: name,
          parsed_config: updatedSingbox || target.parsed_config,
          singbox_config: updatedSingbox,
        })
      )
      return response.data
    },
    onSuccess: () => {
      toast.success('节点名称已更新')
      setEditingNode(null)
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
    },
    onError: (error: unknown) => {
      toast.error(getApiErrorMessage(error, '节点名称更新失败'))
    },
  })

  const batchCreateMutation = useMutation({
    mutationFn: async ({ nodes, tag }: { nodes: TempNode[]; tag: string }) => {
      const payload = nodes.map((n) => {
        const rawCfg = (n.singbox ?? n.parsed ?? {}) as Record<string, unknown>
        const kind = inferResourceKind(rawCfg)
        const ordered = reorderSingboxConfig({ ...rawCfg, tag: n.name })
        const json = JSON.stringify(ordered)
        return {
          raw_url: n.rawUrl,
          node_name: n.name || '未知节点',
          protocol: n.parsed?.type || 'unknown',
          parsed_config: json,
          singbox_config: json,
          resource_kind: kind,
          enabled: n.enabled,
          tag,
          tags: [tag],
        }
      })
      const response = await api.post('/api/admin/nodes/batch', {
        nodes: payload,
      })
      return response.data as { nodes?: ParsedNode[] }
    },
    onSuccess: (data) => {
      const newNodes = data.nodes ?? []
      const newIds = newNodes.map((n) => n.id)
      if (newIds.length > 0) {
        debouncedSaveNodeOrder([...newIds, ...nodeOrder])
      }
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      toast.success(`成功导入 ${newNodes.length} 个节点`)
      setImportDialogOpen(false)
    },
    onError: (error: unknown) => {
      toast.error(getApiErrorMessage(error, '节点导入失败'))
    },
  })

  const fetchSubscriptionMutation = useMutation({
    mutationFn: async (params: {
      url: string
      userAgent: string
      tag: string
      namePrefix: string
      fetchSkipCertVerify: boolean
      forceNodeSkipCert: boolean
      autoUpdate: boolean
      updateIntervalMinutes: number
    }) => {
      const response = await api.post('/api/admin/nodes/fetch-subscription', {
        url: params.url,
        user_agent: params.userAgent,
        fetch_skip_cert_verify: params.fetchSkipCertVerify,
        force_node_skip_cert: params.forceNodeSkipCert,
      })
      return {
        data: response.data as {
          proxies?: Record<string, unknown>[]
          suggested_tag?: string
        },
        params,
      }
    },
    onSuccess: async ({ data, params }) => {
      let defaultTag = data.suggested_tag || ''
      if (!defaultTag) {
        try {
          defaultTag = new URL(params.url).hostname || '外部订阅'
        } catch {
          defaultTag = '外部订阅'
        }
      }
      const finalTag = params.tag || defaultTag
      const proxies = data.proxies ?? []
      if (proxies.length === 0) {
        toast.error('订阅中未解析到任何节点')
        return
      }

      const tempNodes: TempNode[] = proxies.map((raw) => {
        const baseName =
          (typeof raw.tag === 'string' && raw.tag) ||
          (typeof raw.name === 'string' && raw.name) ||
          '未知节点'
        const name = params.namePrefix
          ? `${params.namePrefix}${baseName}`
          : baseName
        const protocol =
          typeof raw.type === 'string' ? raw.type.toLowerCase() : 'unknown'
        const server = typeof raw.server === 'string' ? raw.server : ''
        const port =
          typeof raw.server_port === 'number'
            ? raw.server_port
            : typeof raw.port === 'number'
              ? raw.port
              : 0
        const ordered = reorderSingboxConfig({ ...raw, tag: name })
        return {
          id: Math.random().toString(36).slice(2, 10),
          rawUrl: params.url,
          name,
          parsed: {
            ...(ordered as Record<string, unknown>),
            name,
            type: protocol,
            server,
            port,
          },
          singbox: {
            ...ordered,
            resource_kind: inferResourceKind(raw),
          },
          enabled: true,
          tag: finalTag,
        }
      })

      // Save external subscription record (best-effort)
      try {
        await api.post('/api/user/external-subscriptions', {
          name: finalTag,
          url: params.url,
          user_agent: params.userAgent,
          auto_update: params.autoUpdate,
          update_interval_minutes: params.updateIntervalMinutes,
          name_prefix: params.namePrefix,
        })
        queryClient.invalidateQueries({ queryKey: ['external-subscriptions'] })
      } catch {
        // Ignore if subscription already exists
      }

      batchCreateMutation.mutate({ nodes: tempNodes, tag: finalTag })
    },
    onError: (error: unknown) => {
      toast.error(getApiErrorMessage(error, '拉取订阅失败'))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/api/admin/nodes/${id}`)
    },
    onSuccess: (_data, id) => {
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      if (inspectNodeId === `saved-${id}`) setInspectNodeId(null)
      toast.success('节点已删除')
    },
    onError: (error: unknown) => {
      toast.error(getApiErrorMessage(error, '删除失败'))
    },
  })

  const clearAllMutation = useMutation({
    mutationFn: async () => {
      await api.post('/api/admin/nodes/clear')
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      setSelectedNodeIds(new Set())
      setInspectNodeId(null)
      setClearAllOpen(false)
      toast.success('所有节点已清空')
    },
    onError: (error: unknown) => {
      toast.error(getApiErrorMessage(error, '清空失败'))
    },
  })

  const updateNodeTagsMutation = useMutation({
    mutationFn: async ({
      nodeId,
      tags,
    }: {
      nodeId: number
      tags: string[]
    }) => {
      const node = savedNodes.find((n) => n.id === nodeId)
      if (!node) throw new Error('节点未找到')
      return api.put(
        `/api/admin/nodes/${nodeId}`,
        buildNodeUpdatePayload(node, {
          tag: tags[0] || '',
          tags,
        })
      )
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      setTagManageNodeId(null)
      toast.success('节点标签已更新')
    },
    onError: () => toast.error('更新节点标签失败'),
  })

  const batchUpdateTagMutation = useMutation({
    mutationFn: async ({
      tag,
      mode,
    }: {
      tag: string
      mode: 'add' | 'replace' | 'remove'
    }) => {
      const ids = Array.from(selectedNodeIds)
      await Promise.all(
        ids.map((id) => {
          const node = savedNodes.find((n) => n.id === id)
          if (!node) return Promise.resolve()
          const currentTags = node.tags?.length
            ? [...node.tags]
            : node.tag
              ? [node.tag]
              : []
          let nextTags: string[]
          if (mode === 'replace') {
            nextTags = [tag]
          } else if (mode === 'remove') {
            nextTags = currentTags.filter((t) => t !== tag)
          } else {
            nextTags = currentTags.includes(tag)
              ? currentTags
              : [...currentTags, tag]
          }
          return api.put(
            `/api/admin/nodes/${id}`,
            buildNodeUpdatePayload(node, {
              tag: nextTags[0] || '',
              tags: nextTags,
            })
          )
        })
      )
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      setBatchTagOpen(false)
      toast.success('批量标签更新成功')
    },
    onError: () => toast.error('批量更新标签失败'),
  })

  const batchRenameMutation = useMutation({
    mutationFn: async (
      updates: Array<{ node_id: number; new_name: string }>
    ) => {
      const response = await api.post('/api/admin/nodes/batch-rename', {
        updates,
      })
      return response.data as { success: number }
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      toast.success(`成功修改 ${data.success} 个节点名称`)
      setBatchRenameOpen(false)
      setSelectedNodeIds(new Set())
    },
    onError: (error: unknown) => {
      toast.error(getApiErrorMessage(error, '批量修改名称失败'))
    },
  })

  const batchDisableSkipCertMutation = useMutation({
    mutationFn: async (nodeIds: number[]) => {
      const response = await api.post(
        '/api/admin/nodes/batch-disable-skip-cert',
        { node_ids: nodeIds }
      )
      return response.data as { success: number; skipped: number }
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      toast.success(
        `已关闭 ${data.success} 个节点的证书跳过，跳过 ${data.skipped} 个不适用节点`
      )
      setSelectedNodeIds(new Set())
    },
    onError: (error: unknown) => {
      toast.error(getApiErrorMessage(error, '批量关闭证书验证失败'))
    },
  })

  const updateRealityOptionsMutation = useMutation({
    mutationFn: async (mlkemEnabled: boolean) => {
      const response = await api.post(
        '/api/admin/nodes/batch-reality-options',
        {
          node_ids: realityCandidates.map((n) => n.id),
          support_x25519mlkem768: mlkemEnabled,
        }
      )
      return response.data as { success: number; skipped: number }
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      toast.success(
        `已更新 ${data.success} 个 VLESS REALITY 节点，跳过 ${data.skipped} 个`
      )
      setRealityOpen(false)
    },
    onError: (error: unknown) => {
      toast.error(getApiErrorMessage(error, 'REALITY 参数修改失败'))
    },
  })

  const updateNodeServerMutation = useMutation({
    mutationFn: async (payload: { nodeId: number; server: string }) => {
      const response = await api.put(
        `/api/admin/nodes/${payload.nodeId}/server`,
        { server: payload.server }
      )
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      toast.success('服务器地址已更新')
      setResolvingIpFor(null)
      setIpMenuState(null)
    },
    onError: (error: unknown) => {
      toast.error(getApiErrorMessage(error, '服务器地址更新失败'))
      setResolvingIpFor(null)
    },
  })

  const restoreNodeServerMutation = useMutation({
    mutationFn: async (nodeId: number) => {
      const response = await api.put(
        `/api/admin/nodes/${nodeId}/restore-server`
      )
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      toast.success('已恢复原始域名')
    },
    onError: (error: unknown) => {
      toast.error(getApiErrorMessage(error, '恢复原始域名失败'))
    },
  })

  const createRelayNodeMutation = useMutation({
    mutationFn: async ({
      sourceNode,
      targetNode,
    }: {
      sourceNode: ParsedNode
      targetNode: ParsedNode
    }) => {
      const sourceCfg = JSON.parse(sourceNode.singbox_config) as Record<
        string,
        unknown
      >
      const newNodeName = `${sourceNode.node_name} | ${targetNode.node_name}`
      const newCfg = { ...sourceCfg, tag: newNodeName }
      const response = await api.post('/api/admin/nodes', {
        raw_url: sourceNode.raw_url,
        node_name: newNodeName,
        protocol: `${sourceNode.protocol}⇋${targetNode.protocol}`,
        parsed_config: JSON.stringify(newCfg),
        singbox_config: JSON.stringify(newCfg),
        resource_kind: sourceNode.resource_kind,
        enabled: true,
        tag: '链式代理',
        tags: ['链式代理'],
        original_server: sourceNode.original_server,
        chain_proxy_node_id: targetNode.id,
      })
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      toast.success('链式代理节点创建成功')
      setExchangeSourceNode(null)
    },
    onError: (error: unknown) => {
      toast.error(getApiErrorMessage(error, '创建链式代理节点失败'))
    },
  })

  const unbindRelayGroupMutation = useMutation({
    mutationFn: async (nodeId: number) => {
      await api.put(`/api/admin/nodes/${nodeId}/relay-group`, {
        relay_group_name: '',
        relay_group_node_ids: [],
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      toast.success('已解除中转组')
    },
    onError: () => toast.error('解除中转组失败'),
  })

  // Handlers
  const handleToggleProtocol = useCallback((protocol: string) => {
    setSelectedProtocols((prev) => toggleSetItem(prev, protocol))
  }, [])

  const handleToggleTag = useCallback((tag: string) => {
    setSelectedTags((prev) => toggleSetItem(prev, tag))
  }, [])

  const handleToggleKind = useCallback((kind: ResourceKindFilter) => {
    setSelectedKinds((prev) => toggleSetItem(prev, kind))
  }, [])

  const handleToggleStatus = useCallback((status: LatencyStatusFilter) => {
    setSelectedStatuses((prev) => toggleSetItem(prev, status))
  }, [])

  const handleToggleRelay = useCallback((relay: RelayStatusFilter) => {
    setSelectedRelays((prev) => toggleSetItem(prev, relay))
  }, [])

  const handleToggleVisibility = useCallback(
    (target: 'include_hidden' | 'only_hidden') => {
      setVisibilityFilter((prev) => (prev === target ? 'visible_only' : target))
    },
    []
  )

  const handleToggleSort = useCallback((field: SortField) => {
    setSortState((prev) => cycleSortState(prev, field))
  }, [])

  const handleClearFilters = useCallback(() => {
    setSearchQuery('')
    setSelectedProtocols(new Set())
    setSelectedTags(new Set())
    setSelectedKinds(new Set())
    setSelectedStatuses(new Set())
    setSelectedRelays(new Set())
    setVisibilityFilter('visible_only')
  }, [])

  const handleCopyUri = useCallback(async (node: ParsedNode) => {
    if (uriExportInFlightRef.current.has(node.id)) return
    uriExportInFlightRef.current.add(node.id)
    try {
      const uri = await exportNodeUri(node)
      try {
        await navigator.clipboard.writeText(uri)
        toast.success('已复制节点分享 URI')
      } catch {
        setUriDialogText(uri)
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, '生成 URI 失败'))
    } finally {
      uriExportInFlightRef.current.delete(node.id)
    }
  }, [])

  const handleShowQrCode = useCallback(async (node: ParsedNode) => {
    if (uriExportInFlightRef.current.has(node.id)) return
    uriExportInFlightRef.current.add(node.id)
    try {
      const uri = await exportNodeUri(node)
      setQrNode({ name: node.node_name, uri })
    } catch (err) {
      toast.error(getApiErrorMessage(err, '生成二维码失败'))
    } finally {
      uriExportInFlightRef.current.delete(node.id)
    }
  }, [])

  const handleTcping = useCallback(async (node: TempNode) => {
    const { server, port } = extractNodeEndpoint(node)
    if (!server || !port) {
      toast.error('该节点缺少服务器地址或端口')
      return
    }
    const nodeKey = node.isSaved ? String(node.dbId) : node.id
    setTcpingResults((prev) => ({
      ...prev,
      [nodeKey]: { success: false, latency: 0, loading: true },
    }))
    try {
      const result = await api.post('/api/admin/tcping', {
        host: server,
        port,
        timeout: 5000,
      })
      setTcpingResults((prev) => ({
        ...prev,
        [nodeKey]: {
          success: result.data.success,
          latency: result.data.latency,
          error: result.data.error,
          loading: false,
        },
      }))
    } catch (err) {
      setTcpingResults((prev) => ({
        ...prev,
        [nodeKey]: {
          success: false,
          latency: 0,
          error: err instanceof Error ? err.message : '测试失败',
          loading: false,
        },
      }))
    }
  }, [])

  const handleBatchTcping = useCallback(async () => {
    const targets =
      selectedNodeIds.size > 0
        ? filteredNodes.filter(
            (n) => n.isSaved && n.dbId && selectedNodeIds.has(n.dbId)
          )
        : filteredNodes.filter((n) => n.isSaved && n.dbId)
    const testable = targets
      .map((node) => ({ node, ...extractNodeEndpoint(node) }))
      .filter((item) => item.server && item.port)

    if (testable.length === 0) {
      toast.error('没有可测试的节点')
      return
    }

    setBatchTcpingLoading(true)
    const loadingMap: Record<string, TcpingResult> = {}
    for (const item of testable) {
      loadingMap[String(item.node.dbId)] = { loading: true }
    }
    setTcpingResults((prev) => ({ ...prev, ...loadingMap }))

    try {
      const requests = testable.map((item) => ({
        host: item.server,
        port: item.port,
        timeout: 5000,
      }))
      const result = await api.post('/api/admin/tcping/batch', requests)
      const nextMap: Record<string, TcpingResult> = {}
      let successCount = 0
      testable.forEach((item, index) => {
        const res = result.data[index]
        if (res?.success) successCount += 1
        nextMap[String(item.node.dbId)] = {
          success: Boolean(res?.success),
          latency: res?.latency ?? 0,
          error: res?.error,
          loading: false,
        }
      })
      setTcpingResults((prev) => ({ ...prev, ...nextMap }))
      toast.success(`测试完成: ${successCount}/${testable.length} 个节点连通`)
    } catch {
      toast.error('批量 TCPing 失败')
    } finally {
      setBatchTcpingLoading(false)
    }
  }, [filteredNodes, selectedNodeIds])

  const { mutate: updateNodeServerMutate } = updateNodeServerMutation

  const handleResolveIp = useCallback(
    async (node: TempNode) => {
      const { server } = extractNodeEndpoint(node)
      if (!server || isIpAddress(server) || !node.dbId) return
      const nodeKey = String(node.dbId)
      setResolvingIpFor(nodeKey)
      try {
        const response = await api.get(
          `/api/dns/resolve?hostname=${encodeURIComponent(server)}`
        )
        const ips = (response.data?.ips ?? []) as string[]
        if (ips.length === 0) {
          toast.error('未解析到 IP 地址')
          setResolvingIpFor(null)
          return
        }
        if (ips.length === 1) {
          updateNodeServerMutate({
            nodeId: node.dbId,
            server: ips[0],
          })
        } else {
          setIpMenuState({ nodeId: nodeKey, ips })
          setResolvingIpFor(null)
        }
      } catch {
        toast.error('DNS 解析失败')
        setResolvingIpFor(null)
      }
    },
    [updateNodeServerMutate]
  )

  const { mutateAsync: updateNodeNameMutateAsync } = updateNodeNameMutation

  const handleAddSingleRegionEmoji = useCallback(
    async (node: TempNode) => {
      if (!node.dbId || !node.dbNode) return
      if (hasRegionEmoji(node.name)) {
        toast.info('该节点名称已包含地区旗帜')
        return
      }
      const { server } = extractNodeEndpoint(node)
      if (!server) return
      const nodeKey = String(node.dbId)
      setAddingRegionEmojiFor(nodeKey)
      try {
        const result = await resolveNodeRegionFlag(server)
        if (result.status === 'no-ip') {
          toast.error('无法解析节点 IP')
          return
        }
        if (result.status === 'no-region') {
          toast.error('未能识别节点所属地区')
          return
        }
        const nextName = `${result.flag} ${node.name}`
        await updateNodeNameMutateAsync({
          id: node.dbId,
          name: nextName,
        })
      } catch {
        toast.error('添加地区旗帜失败')
      } finally {
        setAddingRegionEmojiFor(null)
      }
    },
    [updateNodeNameMutateAsync]
  )

  const handleBatchAddRegionEmoji = useCallback(async () => {
    const ids = Array.from(selectedNodeIds)
    if (ids.length === 0) return
    setAddingRegionEmoji(true)
    let updated = 0
    try {
      for (const id of ids) {
        const node = displayNodes.find((n) => n.dbId === id)
        if (!node || !node.dbNode || hasRegionEmoji(node.name)) continue
        const { server } = extractNodeEndpoint(node)
        if (!server) continue
        const result = await resolveNodeRegionFlag(server, {
          ignoreDnsError: true,
        })
        if (result.status !== 'ok') continue
        const newName = `${result.flag} ${node.name}`
        const updatedSingbox = updateSingboxConfigTag(
          node.dbNode.singbox_config,
          newName
        )
        await api.put(
          `/api/admin/nodes/${id}`,
          buildNodeUpdatePayload(node.dbNode, {
            node_name: newName,
            parsed_config: updatedSingbox || node.dbNode.parsed_config,
            singbox_config: updatedSingbox,
          })
        )
        updated += 1
      }
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      toast.success(`已为 ${updated} 个节点添加地区旗帜`)
    } finally {
      setAddingRegionEmoji(false)
    }
  }, [selectedNodeIds, displayNodes, queryClient])

  const handleBatchDelete = useCallback(() => {
    const ids = Array.from(selectedNodeIds)
    if (ids.length === 0) return
    api
      .post('/api/admin/nodes/batch-delete', { node_ids: ids })
      .then((response) => {
        queryClient.invalidateQueries({ queryKey: ['nodes'] })
        setSelectedNodeIds(new Set())
        const { deleted, total } = response.data
        toast.success(
          deleted === total
            ? `成功删除 ${deleted} 个节点`
            : `成功删除 ${deleted}/${total} 个节点`
        )
      })
      .catch((err) => {
        toast.error(getApiErrorMessage(err, '批量删除失败'))
      })
  }, [selectedNodeIds, queryClient])

  const handleCreateTempSub = useCallback(
    async (expireSeconds: number, maxAccess: number) => {
      const targetIds =
        tempSubSingleNodeId !== null
          ? [tempSubSingleNodeId]
          : Array.from(selectedNodeIds)
      if (targetIds.length === 0) return
      setTempSubGenerating(true)
      try {
        const proxies = targetIds
          .map((id) => savedNodes.find((n) => n.id === id))
          .filter((n): n is ParsedNode => Boolean(n))
          .map((n) => {
            try {
              return JSON.parse(n.singbox_config)
            } catch {
              return null
            }
          })
          .filter(Boolean)

        const response = await api.post('/api/admin/temp-subscription', {
          proxies,
          max_access: maxAccess,
          expire_seconds: expireSeconds,
        })
        setTempSubUrl(`${window.location.origin}${response.data.url}`)
        toast.success('临时订阅链接已生成')
      } catch (err: unknown) {
        toast.error(getApiErrorMessage(err, '生成临时订阅失败'))
      } finally {
        setTempSubGenerating(false)
      }
    },
    [tempSubSingleNodeId, selectedNodeIds, savedNodes]
  )

  const handleMoveSelected = useCallback(
    (direction: 'top' | 'up' | 'down' | 'bottom') => {
      if (selectedNodeIds.size === 0) return
      const currentOrder =
        nodeOrder.length > 0
          ? [
              ...nodeOrder.filter((id) => savedNodes.some((n) => n.id === id)),
              ...savedNodes
                .map((n) => n.id)
                .filter((id) => !nodeOrder.includes(id)),
            ]
          : savedNodes.map((n) => n.id)

      const moving = currentOrder.filter((id) => selectedNodeIds.has(id))
      const rest = currentOrder.filter((id) => !selectedNodeIds.has(id))
      if (moving.length === 0) return

      let nextOrder: number[] = currentOrder
      if (direction === 'top') {
        nextOrder = [...moving, ...rest]
      } else if (direction === 'bottom') {
        nextOrder = [...rest, ...moving]
      } else if (direction === 'up') {
        const firstIdx = currentOrder.findIndex((id) => selectedNodeIds.has(id))
        if (firstIdx <= 0) return
        const insertBefore = currentOrder[firstIdx - 1]
        const idx = rest.indexOf(insertBefore)
        nextOrder = [...rest.slice(0, idx), ...moving, ...rest.slice(idx)]
      } else {
        const revIdx = [...currentOrder]
          .reverse()
          .findIndex((id) => selectedNodeIds.has(id))
        const lastIdx = currentOrder.length - 1 - revIdx
        if (lastIdx >= currentOrder.length - 1) return
        const insertAfter = currentOrder[lastIdx + 1]
        const idx = rest.indexOf(insertAfter)
        nextOrder = [
          ...rest.slice(0, idx + 1),
          ...moving,
          ...rest.slice(idx + 1),
        ]
      }

      debouncedSaveNodeOrder(nextOrder)
    },
    [selectedNodeIds, nodeOrder, savedNodes, debouncedSaveNodeOrder]
  )

  // Drag and drop handlers
  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveDragId(String(event.active.id))
  }, [])

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setActiveDragId(null)
      if (isDragDisabled) return
      const { active, over } = event
      if (!over || active.id === over.id) return

      const currentOrder = displayNodes
        .filter((n) => n.isSaved && n.dbId !== undefined)
        .map((n) => n.dbId!)

      const activeNode = displayNodes.find((n) => n.id === active.id)
      const overNode = displayNodes.find((n) => n.id === over.id)
      if (!activeNode?.dbId || !overNode?.dbId) return

      const nextOrder = reorderNodeIds(
        currentOrder,
        activeNode.dbId,
        overNode.dbId,
        selectedNodeIds
      )
      if (nextOrder === currentOrder) return
      debouncedSaveNodeOrder(nextOrder)
    },
    [displayNodes, selectedNodeIds, isDragDisabled, debouncedSaveNodeOrder]
  )

  const dragOverlayNodes = useMemo(() => {
    if (!activeDragId) return []
    const active = displayNodes.find((n) => n.id === activeDragId)
    if (!active) return []
    if (
      active.dbId &&
      selectedNodeIds.has(active.dbId) &&
      selectedNodeIds.size > 1
    ) {
      return displayNodes.filter((n) => n.dbId && selectedNodeIds.has(n.dbId))
    }
    return [active]
  }, [activeDragId, displayNodes, selectedNodeIds])

  const saveHiddenNodes = async (next: Set<number>) => {
    const toHide = [...next].filter((id) => !hiddenNodeIds.has(id))
    const toShow = [...hiddenNodeIds].filter((id) => !next.has(id))
    try {
      if (toHide.length) {
        await api.post('/api/admin/nodes/hidden', { ids: toHide, hidden: true })
      }
      if (toShow.length) {
        await api.post('/api/admin/nodes/hidden', {
          ids: toShow,
          hidden: false,
        })
      }
      toast.success(`已隐藏 ${toHide.length} 个，取消隐藏 ${toShow.length} 个`)
    } finally {
      queryClient.invalidateQueries({ queryKey: ['nodes-hidden'] })
    }
  }

  if (!profileLoading && (!isAdmin || profileError)) {
    return (
      <div className='bg-background min-h-svh'>
        <main className='mx-auto flex w-full max-w-3xl flex-col items-center justify-center gap-4 px-4 py-20 pt-24 text-center sm:px-6'>
          <Card className='w-full border-dashed shadow-none'>
            <CardHeader>
              <CardTitle>权限不足</CardTitle>
              <CardDescription>
                只有管理员可以访问节点管理页面。
              </CardDescription>
            </CardHeader>
          </Card>
        </main>
      </div>
    )
  }

  return (
    <div className='bg-background min-h-svh'>
      <main className='mx-auto w-full max-w-7xl space-y-4 px-4 py-8 pt-24 pb-24 sm:px-6'>
        <NodeWorkbenchToolbar
          totalNodes={visibleListNodes.length}
          filteredNodesCount={sortedNodes.length}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          availableProtocols={availableProtocols}
          selectedProtocols={selectedProtocols}
          onToggleProtocol={handleToggleProtocol}
          availableTags={availableTags}
          selectedTags={selectedTags}
          onToggleTag={handleToggleTag}
          selectedKinds={selectedKinds}
          onToggleKind={handleToggleKind}
          selectedStatuses={selectedStatuses}
          onToggleStatus={handleToggleStatus}
          selectedRelays={selectedRelays}
          onToggleRelay={handleToggleRelay}
          visibilityFilter={visibilityFilter}
          onToggleVisibility={handleToggleVisibility}
          facetCounts={facetCounts}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={handleClearFilters}
          hiddenCount={hiddenCount}
          showHiddenNodes={showHiddenNodes}
          onToggleShowHidden={() =>
            setVisibilityFilter((prev) =>
              prev === 'visible_only' ? 'include_hidden' : 'visible_only'
            )
          }
          onOpenHideDialog={() => setHideDialogOpen(true)}
          onOpenSpeedTest={() => {
            setSpeedDialogOpen(true)
            setSpeedDialogMin(false)
          }}
          onOpenNodeProbe={() => setNodeProbeOpen(true)}
          onSyncExternal={() => {
            toast.promise(api.post('/api/admin/sync-external-subscriptions'), {
              loading: '正在同步外部订阅...',
              success: (response) => {
                queryClient.invalidateQueries({ queryKey: ['nodes'] })
                return externalSyncSelection.present(response.data)
                  ? '已有节点已更新，请选择新增节点'
                  : response.data.message || '外部订阅同步成功'
              },
              error: (error) => getApiErrorMessage(error, '同步失败'),
            })
          }}
          onOpenCreate={() => {
            setInspectNodeId(null)
            setCreateInspectorOpen(true)
          }}
          onOpenImport={() => setImportDialogOpen(true)}
          onCreateSubscriptionFromTags={() => {
            const tags = Array.from(selectedTags)
            if (tags.length === 0) return
            void navigate({
              to: '/subscription',
              search: {
                action: 'create',
                tags: tags.join(','),
              },
            })
          }}
          onOpenClearAll={() => setClearAllOpen(true)}
          canClearAll={savedNodes.length > 0}
        />

        {profileLoading || isNodesPending ? (
          <div className='bg-card border-border space-y-3 rounded-xl border p-4 shadow-xs'>
            <Skeleton className='h-9 w-full' />
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className='h-12 w-full' />
            ))}
          </div>
        ) : isNodesError ? (
          <QueryErrorAlert
            title='加载节点列表失败'
            description='无法获取节点列表，请检查网络连接后重试。'
            isRetrying={isNodesFetching}
            onRetry={() => void refetchNodes()}
          />
        ) : (
          <NodeTable
            nodes={paginatedNodes}
            totalFilteredNodes={sortedNodes.length}
            selectedNodeIds={selectedNodeIds}
            activeInspectNodeId={inspectNodeId}
            hiddenNodeIds={hiddenNodeIds}
            showHiddenNodes={showHiddenNodes}
            nodeIdToName={nodeIdToName}
            tcpingResults={tcpingResults}
            resolvingIpFor={resolvingIpFor}
            addingRegionEmojiFor={addingRegionEmojiFor}
            editingNode={editingNode}
            isUpdatingNodeName={updateNodeNameMutation.isPending}
            isDeletingNode={deleteMutation.isPending}
            activeDragId={activeDragId}
            dragOverlayNodes={dragOverlayNodes}
            sortState={sortState}
            isDragDisabled={isDragDisabled}
            onToggleSort={handleToggleSort}
            onSetSortState={setSortState}
            onResetSort={() => setSortState(null)}
            page={page}
            pageSize={pageSize}
            totalPages={totalPages}
            onPageChange={setPage}
            onPageSizeChange={(size) => {
              setPageSize(size)
              setPage(1)
            }}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
            onDragCancel={() => setActiveDragId(null)}
            onToggleSelect={(dbId, checked) => {
              setSelectedNodeIds((prev) => {
                const next = new Set(prev)
                if (checked) next.add(dbId)
                else next.delete(dbId)
                return next
              })
            }}
            onToggleSelectAllPage={(checked) => {
              setSelectedNodeIds((prev) => {
                const next = new Set(prev)
                for (const n of paginatedNodes) {
                  if (!n.isSaved || n.dbId === undefined) continue
                  if (checked) next.add(n.dbId)
                  else next.delete(n.dbId)
                }
                return next
              })
            }}
            onInspectNode={(node) => {
              setCreateInspectorOpen(false)
              setInspectNodeId(node.id)
            }}
            onTcping={(node) => void handleTcping(node)}
            onCopyUri={(dbNode) => void handleCopyUri(dbNode)}
            onShowQrCode={(dbNode) => void handleShowQrCode(dbNode)}
            onOpenTempSub={(dbId) => {
              setTempSubSingleNodeId(dbId)
              setTempSubUrl('')
              setTempSubOpen(true)
            }}
            onOpenTagManage={(dbId) => setTagManageNodeId(dbId)}
            onOpenExchange={(dbNode) => setExchangeSourceNode(dbNode)}
            onUnbindRelayGroup={(nodeId) =>
              unbindRelayGroupMutation.mutate(nodeId)
            }
            onResolveIp={(node) => void handleResolveIp(node)}
            onRestoreServer={(node) => {
              if (node.dbId) restoreNodeServerMutation.mutate(node.dbId)
            }}
            onAddSingleRegionEmoji={(node) =>
              void handleAddSingleRegionEmoji(node)
            }
            onNameEditStart={(node) =>
              setEditingNode({ id: node.id, value: node.name })
            }
            onNameEditChange={(value) =>
              setEditingNode((prev) => (prev ? { ...prev, value } : prev))
            }
            onNameEditSubmit={(node) => {
              if (!editingNode) return
              const trimmed = editingNode.value.trim()
              if (!trimmed) {
                toast.error('节点名称不能为空')
                return
              }
              if (trimmed === node.name) {
                setEditingNode(null)
                return
              }
              if (node.dbId !== undefined) {
                updateNodeNameMutation.mutate({ id: node.dbId, name: trimmed })
              }
            }}
            onNameEditCancel={() => setEditingNode(null)}
            onDelete={(dbId) => {
              if (dbId !== undefined) deleteMutation.mutate(dbId)
            }}
            onDeleteTemp={() => {}}
          />
        )}
      </main>

      {/* Floating Contextual Bulk Action Bar */}
      <NodeBulkActionBar
        selectedCount={selectedNodeIds.size}
        realityCandidateCount={realityCandidates.length}
        batchTcpingLoading={batchTcpingLoading}
        addingRegionEmoji={addingRegionEmoji}
        disablingSkipCert={batchDisableSkipCertMutation.isPending}
        onClearSelection={() => setSelectedNodeIds(new Set())}
        onBatchTcping={() => void handleBatchTcping()}
        onOpenBatchTags={() => setBatchTagOpen(true)}
        onAddRegionEmoji={() => void handleBatchAddRegionEmoji()}
        onOpenBatchRename={() => {
          const selected = displayNodes.filter(
            (n) => n.dbId && selectedNodeIds.has(n.dbId)
          )
          setBatchRenameInitialText(selected.map((n) => n.name).join('\n'))
          setBatchRenameOpen(true)
        }}
        onOpenBatchTempSub={() => {
          setTempSubSingleNodeId(null)
          setTempSubUrl('')
          setTempSubOpen(true)
        }}
        onCreateSubscription={() => {
          const ids = Array.from(selectedNodeIds)
          if (ids.length === 0) return
          void navigate({
            to: '/subscription',
            search: {
              action: 'create',
              nodeIds: ids.join(','),
            },
          })
        }}
        onBatchDisableSkipCert={() =>
          batchDisableSkipCertMutation.mutate(Array.from(selectedNodeIds))
        }
        onOpenRealityOptions={() => {
          if (realityCandidates.length === 0) {
            toast.info('选中的节点里没有 VLESS REALITY 节点')
            return
          }
          setRealityOpen(true)
        }}
        onMoveSelected={handleMoveSelected}
        onBatchDelete={handleBatchDelete}
      />

      {/* Right Slide-Over sing-box 1.14 Sheet Inspector (Create & Edit) */}
      <NodeInspectorSheet
        mode={createInspectorOpen ? 'create' : 'edit'}
        node={createInspectorOpen ? null : inspectedNode}
        open={createInspectorOpen || Boolean(inspectedNode)}
        onOpenChange={(open) => {
          if (!open) {
            setCreateInspectorOpen(false)
            setInspectNodeId(null)
            if (searchParams.inspect) {
              clearNodeSearchParam('inspect')
            }
          }
        }}
        isSaving={
          createInspectorOpen
            ? createNodeMutation.isPending
            : updateConfigMutation.isPending
        }
        tcpingResult={
          !createInspectorOpen && inspectedNode?.dbId
            ? tcpingResults[String(inspectedNode.dbId)]
            : undefined
        }
        detourOptions={detourOptions}
        onCreate={(payload) => createNodeMutation.mutate(payload)}
        onSave={({ node, singboxConfig, resourceKind }) => {
          if (!node.dbId) return
          updateConfigMutation.mutate({
            nodeId: node.dbId,
            singboxConfig,
            resourceKind,
          })
        }}
        onTcping={(node) => void handleTcping(node)}
        onCopyUri={(dbNode) => void handleCopyUri(dbNode)}
        onShowQrCode={(dbNode) => void handleShowQrCode(dbNode)}
        onOpenTempSub={(dbId) => {
          setTempSubSingleNodeId(dbId)
          setTempSubUrl('')
          setTempSubOpen(true)
        }}
      />

      {/* sing-box JSON / URI / Subscription Import Modal */}
      <SingboxImportDialog
        open={importDialogOpen}
        onOpenChange={(open) => {
          setImportDialogOpen(open)
          if (!open && searchParams.action === 'import') {
            clearNodeSearchParam('action')
          }
        }}
        existingTags={allUniqueTags}
        isSaving={batchCreateMutation.isPending}
        isFetchingSubscription={fetchSubscriptionMutation.isPending}
        onImportNodes={(nodes, tag) =>
          batchCreateMutation.mutate({ nodes, tag })
        }
        onFetchSubscription={(params) =>
          fetchSubscriptionMutation.mutate(params)
        }
      />

      {/* Secondary Dialogs */}
      <NodeSecondaryDialogs
        tagManageNode={tagManageNode}
        allUniqueTags={allUniqueTags}
        isUpdatingTags={updateNodeTagsMutation.isPending}
        onCloseTagManage={() => setTagManageNodeId(null)}
        onSaveSingleNodeTags={(nodeId, tags) =>
          updateNodeTagsMutation.mutate({ nodeId, tags })
        }
        batchTagOpen={batchTagOpen}
        selectedCount={selectedNodeIds.size}
        isBatchUpdatingTags={batchUpdateTagMutation.isPending}
        onBatchTagOpenChange={setBatchTagOpen}
        onSaveBatchTags={(tag, mode) =>
          batchUpdateTagMutation.mutate({ tag, mode })
        }
        batchRenameOpen={batchRenameOpen}
        batchRenameInitialText={batchRenameInitialText}
        isBatchRenaming={batchRenameMutation.isPending}
        onBatchRenameOpenChange={setBatchRenameOpen}
        onSubmitBatchRename={(names) => {
          const selected = displayNodes.filter(
            (n) => n.dbId && selectedNodeIds.has(n.dbId)
          )
          if (names.length !== selected.length) {
            toast.error(
              `名称行数 (${names.length}) 与选中节点数 (${selected.length}) 不一致`
            )
            return
          }
          batchRenameMutation.mutate(
            selected.map((n, i) => ({ node_id: n.dbId!, new_name: names[i] }))
          )
        }}
        realityOpen={realityOpen}
        realityCandidateCount={realityCandidates.length}
        isUpdatingReality={updateRealityOptionsMutation.isPending}
        onRealityOpenChange={setRealityOpen}
        onSubmitRealityOptions={(mlkemEnabled) =>
          updateRealityOptionsMutation.mutate(mlkemEnabled)
        }
        tempSubOpen={tempSubOpen}
        tempSubNodeCount={
          tempSubSingleNodeId !== null ? 1 : selectedNodeIds.size
        }
        tempSubUrl={tempSubUrl}
        isCreatingTempSub={tempSubGenerating}
        onTempSubOpenChange={setTempSubOpen}
        onCreateTempSub={(expireSeconds, maxAccess) =>
          void handleCreateTempSub(expireSeconds, maxAccess)
        }
        exchangeSourceNode={exchangeSourceNode}
        savedNodes={savedNodes}
        isCreatingRelay={createRelayNodeMutation.isPending}
        onCloseExchange={() => setExchangeSourceNode(null)}
        onCreateRelayNode={(sourceNode, targetId) => {
          const targetNode = savedNodes.find((n) => n.id === targetId)
          if (!targetNode) return
          createRelayNodeMutation.mutate({ sourceNode, targetNode })
        }}
        ipMenuState={ipMenuState}
        onCloseIpMenu={() => setIpMenuState(null)}
        onSelectIp={(nodeId, ip) => {
          const numericId = Number(nodeId)
          if (Number.isFinite(numericId)) {
            updateNodeServerMutation.mutate({ nodeId: numericId, server: ip })
          }
        }}
        uriDialogText={uriDialogText}
        onCloseUriDialog={() => setUriDialogText(null)}
        clearAllOpen={clearAllOpen}
        totalSavedCount={savedNodes.length}
        isClearingAll={clearAllMutation.isPending}
        onClearAllOpenChange={setClearAllOpen}
        onConfirmClearAll={() => clearAllMutation.mutate()}
      />

      {/* Existing Feature Dialogs */}
      <NodeQrCodeDialog node={qrNode} onClose={() => setQrNode(null)} />
      <NodeProbeDialog open={nodeProbeOpen} onOpenChange={setNodeProbeOpen} />
      <HideNodesDialog
        open={hideDialogOpen}
        onOpenChange={setHideDialogOpen}
        hiddenIds={hiddenNodeIds}
        onSave={saveHiddenNodes}
        nodes={displayNodes
          .filter((n) => n.isSaved && n.dbId)
          .map((n) => ({
            id: n.dbId!,
            name: n.name || '',
            protocol: n.parsed?.type || n.dbNode?.protocol || '',
            group: (n.dbNode?.tags?.length ? n.dbNode.tags[0] : n.tag) || '',
            server: extractNodeEndpoint(n).server,
          }))}
      />
      <SpeedTestDialog
        open={speedDialogOpen && !speedDialogMin}
        onMinimize={() => setSpeedDialogMin(true)}
        onClose={() => {
          setSpeedDialogOpen(false)
          setSpeedDialogMin(false)
        }}
        nodes={savedNodes}
      />
      <ExternalSyncNodeDialog
        selection={externalSyncSelection.selection}
        saving={externalSyncSelection.confirming}
        onSelectionChange={externalSyncSelection.setSelectedIds}
        onCancel={externalSyncSelection.cancel}
        onConfirm={externalSyncSelection.confirm}
      />
      {speedDialogMin && (
        <button
          type='button'
          aria-label='恢复节点测速窗口'
          className='bg-primary text-primary-foreground fixed right-6 bottom-6 z-50 flex items-center gap-1.5 rounded-full px-4 py-2 text-sm shadow-lg transition-opacity hover:opacity-90'
          onClick={() => setSpeedDialogMin(false)}
        >
          <Gauge className='size-4' />
          <span>测速中</span>
        </button>
      )}
    </div>
  )
}
