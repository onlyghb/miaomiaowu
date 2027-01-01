import { useCallback, useEffect, useMemo, useState } from 'react'
import { BRAND_SLUG } from '@/config/brand'
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  Copy,
  Link2,
  Loader2,
  Plus,
  QrCode,
  SlidersHorizontal,
  Trash2,
  Wand2,
  Zap,
} from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useGuardedDialogClose } from '@/hooks/use-guarded-dialog-close'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { UnsavedChangesAlertDialog } from '@/components/subscription/unsaved-changes-alert-dialog'
import { Twemoji } from '@/components/twemoji'
import { JsonCodeEditor } from './json-code-editor'
import {
  applyJsonTextDraft,
  applyResourceKindDraft,
  isInspectorDirty,
  parseCommaSeparatedList,
  parseWireGuardReserved,
  type InspectorDraft,
  type ResourceKind,
} from './node-inspector-state'
import { NodeProtocolBadge } from './node-protocol-badge'
import {
  createDefaultSingboxTemplate,
  inferResourceKind,
  parseNodeSingboxConfig,
  reorderSingboxConfig,
  validateSingboxJson,
  type SingboxNodeConfig,
  type WireGuardPeerConfig,
} from './singbox-utils'
import { type ParsedNode, type TcpingResult, type TempNode } from './types'

const SINGBOX_PROTOCOL_TYPES = [
  'vless',
  'vmess',
  'trojan',
  'shadowsocks',
  'hysteria2',
  'hysteria',
  'tuic',
  'anytls',
  'snell',
  'wireguard',
  'tailscale',
  'socks',
  'http',
]

const VMESS_SECURITIES = [
  { value: 'auto', label: 'auto' },
  { value: 'aes-128-gcm', label: 'aes-128-gcm' },
  { value: 'chacha20-poly1305', label: 'chacha20-poly1305' },
  { value: 'none', label: 'none' },
  { value: 'zero', label: 'zero' },
]

const HY2_OBFS_TYPES = [
  { value: 'none', label: '无 (none)' },
  { value: 'salamander', label: 'salamander' },
]

const TUIC_CONGESTION_CONTROLS = [
  { value: 'cubic', label: 'cubic' },
  { value: 'new_reno', label: 'new_reno' },
  { value: 'bbr', label: 'bbr' },
]

const TUIC_UDP_RELAY_MODES = [
  { value: 'native', label: 'native' },
  { value: 'quic', label: 'quic' },
]

const SNELL_OBFS_MODES = [
  { value: 'none', label: '无 (none)' },
  { value: 'http', label: 'HTTP (http)' },
  { value: 'tls', label: 'TLS (tls)' },
]

const UTLS_FINGERPRINTS = [
  { value: 'none', label: '不启用 uTLS' },
  { value: 'chrome', label: 'chrome' },
  { value: 'firefox', label: 'firefox' },
  { value: 'safari', label: 'safari' },
  { value: 'ios', label: 'ios' },
  { value: 'edge', label: 'edge' },
  { value: 'qq', label: 'qq' },
  { value: 'random', label: 'random' },
  { value: 'randomized', label: 'randomized' },
]

const TRANSPORT_TYPES = [
  { value: 'none', label: '无 (TCP / 原始)' },
  { value: 'ws', label: 'WebSocket (ws)' },
  { value: 'grpc', label: 'gRPC (grpc)' },
  { value: 'http', label: 'HTTP (http)' },
  { value: 'httpupgrade', label: 'HTTPUpgrade (httpupgrade)' },
]

const MLKEM_CURVE = 'X25519MLKEM768'

type BackendValidationState =
  | { status: 'idle' }
  | { status: 'validating' }
  | { status: 'valid' }
  | { status: 'invalid'; error: string }

export interface DetourOption {
  value: string
  label: string
  kind: 'node' | 'relay_group'
}

interface NodeInspectorSheetProps {
  mode: 'create' | 'edit'
  node: TempNode | null
  open: boolean
  onOpenChange: (open: boolean) => void
  isSaving: boolean
  tcpingResult?: TcpingResult
  detourOptions?: DetourOption[]
  onSave: (payload: {
    node: TempNode
    singboxConfig: string
    resourceKind: 'outbound' | 'endpoint'
  }) => void
  onCreate?: (payload: {
    nodeName: string
    protocol: string
    singboxConfig: string
    resourceKind: 'outbound' | 'endpoint'
  }) => void
  onTcping: (node: TempNode) => void
  onCopyUri: (dbNode: ParsedNode) => void
  onShowQrCode: (dbNode: ParsedNode) => void
  onOpenTempSub: (dbId: number) => void
}

function getInitialInspectorState(
  mode: 'create' | 'edit',
  node: TempNode | null
): {
  jsonText: string
  resourceKind: 'outbound' | 'endpoint'
} {
  if (mode === 'create') {
    const template = createDefaultSingboxTemplate('vless', '新节点')
    return {
      resourceKind: 'outbound',
      jsonText: JSON.stringify(template, null, 2),
    }
  }
  if (!node) return { jsonText: '', resourceKind: 'outbound' }
  const parsed = parseNodeSingboxConfig(node)
  if (parsed) {
    return {
      resourceKind: inferResourceKind(parsed, node.dbNode?.resource_kind),
      jsonText: JSON.stringify(reorderSingboxConfig(parsed), null, 2),
    }
  }
  return {
    resourceKind:
      node.dbNode?.resource_kind === 'endpoint' ? 'endpoint' : 'outbound',
    jsonText: '{}',
  }
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { name?: string; code?: string }
  return (
    e.name === 'CanceledError' ||
    e.name === 'AbortError' ||
    e.code === 'ERR_CANCELED'
  )
}

export function NodeInspectorSheet({
  mode,
  node,
  open,
  onOpenChange,
  isSaving,
  tcpingResult,
  detourOptions = [],
  onSave,
  onCreate,
  onTcping,
  onCopyUri,
  onShowQrCode,
  onOpenTempSub,
}: NodeInspectorSheetProps) {
  const [activeTab, setActiveTab] = useState<'form' | 'json'>('form')
  const initialState = useMemo(
    () => getInitialInspectorState(mode, node),
    [mode, node]
  )
  const [draft, setDraft] = useState<InspectorDraft | null>(null)
  const [rawFieldEdits, setRawFieldEdits] = useState<{
    node: TempNode | null
    values: Record<string, string>
  }>({ node: null, values: {} })
  const [backendValidationResult, setBackendValidationResult] = useState<{
    key: string
    status: 'valid' | 'invalid'
    error?: string
  } | null>(null)

  const activeDraft = draft && draft.node === node ? draft : null
  const jsonText = activeDraft ? activeDraft.jsonText : initialState.jsonText
  const resourceKind = activeDraft
    ? activeDraft.resourceKind
    : initialState.resourceKind
  const activeRawEdits = rawFieldEdits.node === node ? rawFieldEdits.values : {}

  const setRawFieldEdit = (field: string, value: string) => {
    setRawFieldEdits((prev) => ({
      node,
      values: {
        ...(prev.node === node ? prev.values : {}),
        [field]: value,
      },
    }))
  }

  const clearRawFieldEdit = (field: string) => {
    setRawFieldEdits((prev) => {
      if (prev.node !== node || !(field in prev.values)) return prev
      const nextValues = { ...prev.values }
      delete nextValues[field]
      return { node, values: nextValues }
    })
  }

  const setJsonText = (nextJsonText: string) => {
    setDraft((prev) =>
      applyJsonTextDraft(prev, node, initialState, nextJsonText)
    )
  }

  const setResourceKind = (nextResourceKind: ResourceKind) => {
    setDraft((prev) =>
      applyResourceKindDraft(prev, node, initialState, nextResourceKind)
    )
  }

  const isDirty = isInspectorDirty({ jsonText, resourceKind }, initialState)

  const handleConfirmedOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        setDraft(null)
        setRawFieldEdits({ node: null, values: {} })
        setBackendValidationResult(null)
      }
      onOpenChange(nextOpen)
    },
    [onOpenChange]
  )

  const {
    confirmDiscardOpen,
    requestClose,
    handleOpenChange,
    handleCancelDiscard,
    handleConfirmDiscard,
  } = useGuardedDialogClose({
    open,
    onOpenChange: handleConfirmedOpenChange,
    isDirty,
    isPending: isSaving,
  })

  const localValidation = useMemo(
    () => validateSingboxJson(jsonText),
    [jsonText]
  )
  const config: SingboxNodeConfig = localValidation.parsed ?? {}

  const validationKey = `${resourceKind}:${jsonText}`

  const backendValidation: BackendValidationState = useMemo(() => {
    if (!open) return { status: 'idle' }
    if (!localValidation.valid) {
      return {
        status: 'invalid',
        error: localValidation.error || 'sing-box JSON 格式错误',
      }
    }
    if (
      backendValidationResult &&
      backendValidationResult.key === validationKey
    ) {
      if (backendValidationResult.status === 'valid') {
        return { status: 'valid' }
      }
      return {
        status: 'invalid',
        error: backendValidationResult.error || 'sing-box 1.14 配置校验失败',
      }
    }
    return { status: 'validating' }
  }, [
    open,
    localValidation.valid,
    localValidation.error,
    backendValidationResult,
    validationKey,
  ])

  // Debounced live sing-box 1.14 backend validation with AbortController cancellation
  useEffect(() => {
    if (!open || !localValidation.valid) return

    const controller = new AbortController()
    const currentKey = validationKey

    const timer = setTimeout(() => {
      api
        .post(
          '/api/admin/nodes/validate',
          {
            singbox_config: jsonText,
            resource_kind: resourceKind,
          },
          { signal: controller.signal }
        )
        .then((res) => {
          const data = res.data as { valid?: boolean; error?: string }
          if (data.valid) {
            setBackendValidationResult({ key: currentKey, status: 'valid' })
          } else {
            setBackendValidationResult({
              key: currentKey,
              status: 'invalid',
              error: data.error || 'sing-box 1.14 配置校验失败',
            })
          }
        })
        .catch((err) => {
          if (isAbortError(err)) return
          setBackendValidationResult({
            key: currentKey,
            status: 'invalid',
            error: '无法连接后端校验服务，请稍后重试',
          })
        })
    }, 300)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [open, jsonText, resourceKind, localValidation.valid, validationKey])

  const updateConfig = (
    updater: (draft: SingboxNodeConfig) => SingboxNodeConfig
  ) => {
    const base: SingboxNodeConfig = localValidation.parsed
      ? structuredClone(localValidation.parsed)
      : {}
    const next = reorderSingboxConfig(updater(base))
    setJsonText(JSON.stringify(next, null, 2))
  }

  const handleFormatJson = () => {
    if (!localValidation.valid || !localValidation.parsed) return
    setJsonText(
      JSON.stringify(reorderSingboxConfig(localValidation.parsed), null, 2)
    )
  }

  const isValidationReady =
    localValidation.valid && backendValidation.status === 'valid'

  const handleSaveClick = () => {
    if (!isValidationReady || !localValidation.parsed) return
    const normalized = JSON.stringify(
      reorderSingboxConfig(localValidation.parsed)
    )
    if (mode === 'create') {
      if (!onCreate) return
      const tag = (localValidation.parsed.tag || '').trim()
      const proto = (localValidation.parsed.type || '').trim().toLowerCase()
      onCreate({
        nodeName: tag,
        protocol: proto,
        singboxConfig: normalized,
        resourceKind,
      })
      return
    }
    if (!node) return
    onSave({
      node,
      singboxConfig: normalized,
      resourceKind,
    })
  }

  if (mode === 'edit' && !node) return null

  const protocol = (config.type || node?.parsed?.type || 'vless').toLowerCase()
  const isWireguard = protocol === 'wireguard'
  const isTailscale = protocol === 'tailscale'
  const isSnell = protocol === 'snell'
  const isHysteria2 = protocol === 'hysteria2'
  const isHysteria = protocol === 'hysteria'
  const isTuic = protocol === 'tuic'
  const isAnytls = protocol === 'anytls'
  const isVmess = protocol === 'vmess'
  const isSocksOrHttp = protocol === 'socks' || protocol === 'http'

  const peers: WireGuardPeerConfig[] = Array.isArray(config.peers)
    ? config.peers
    : []
  const tlsEnabled = Boolean(config.tls?.enabled)
  const realityEnabled = Boolean(config.tls?.reality?.enabled)
  const mlkemEnabled = Array.isArray(config.tls?.curve_preferences)
    ? config.tls.curve_preferences.some(
        (c) => c.toLowerCase() === MLKEM_CURVE.toLowerCase()
      )
    : false
  const utlsFingerprint = config.tls?.utls?.enabled
    ? config.tls?.utls?.fingerprint || 'chrome'
    : 'none'
  const transportType = config.transport?.type || 'none'
  const supportsTransport = ['vless', 'vmess', 'trojan'].includes(protocol)
  const snellObfsMode = config.obfs_mode || 'none'

  const hy2ObfsObj =
    config.obfs && typeof config.obfs === 'object' ? config.obfs : undefined
  const hy2ObfsType = hy2ObfsObj?.type || 'none'

  // Detour selector options (excluding self tag)
  const currentTag = (config.tag || node?.name || '').trim()
  const filteredDetourOptions = detourOptions.filter(
    (opt) => opt.value !== currentTag
  )
  const currentDetour =
    typeof config.detour === 'string' ? config.detour.trim() : ''
  const hasCustomDetour =
    Boolean(currentDetour) &&
    !filteredDetourOptions.some((opt) => opt.value === currentDetour)

  // Transport headers entries
  const transportHeadersObj =
    config.transport?.headers && typeof config.transport.headers === 'object'
      ? config.transport.headers
      : {}
  const transportHeaderEntries = Object.entries(transportHeadersObj)

  const transportHostValue = Array.isArray(config.transport?.host)
    ? config.transport.host.join(', ')
    : typeof config.transport?.host === 'string'
      ? config.transport.host
      : ''

  const badgeNode: TempNode = node ?? {
    id: 'create-draft',
    rawUrl: '',
    name: config.tag || '新节点',
    parsed: {
      name: config.tag || '新节点',
      type: protocol,
      server: '',
      port: 0,
    },
    singbox: null,
    enabled: true,
  }

  const updatePeer = (
    index: number,
    updater: (peer: WireGuardPeerConfig) => WireGuardPeerConfig
  ) => {
    updateConfig((draft) => {
      const nextPeers = Array.isArray(draft.peers) ? [...draft.peers] : []
      nextPeers[index] = updater({ ...(nextPeers[index] ?? {}) })
      return { ...draft, peers: nextPeers }
    })
  }

  const handleAddPeer = () => {
    updateConfig((draft) => {
      const nextPeers = Array.isArray(draft.peers) ? [...draft.peers] : []
      nextPeers.push({
        address: '',
        port: 51820,
        public_key: '',
        allowed_ips: ['0.0.0.0/0', '::/0'],
      })
      return { ...draft, peers: nextPeers }
    })
  }

  const handleRemovePeer = (index: number) => {
    setRawFieldEdits({ node, values: {} })
    updateConfig((draft) => {
      const nextPeers = Array.isArray(draft.peers) ? [...draft.peers] : []
      nextPeers.splice(index, 1)
      return { ...draft, peers: nextPeers }
    })
  }

  const updateHeaderEntry = (
    oldKey: string,
    newKey: string,
    newValue: string
  ) => {
    updateConfig((draft) => {
      const nextTransport = {
        ...(draft.transport ?? { type: transportType }),
      }
      const nextHeaders: Record<string, string> = {}
      for (const [k, v] of Object.entries(nextTransport.headers ?? {})) {
        if (k === oldKey) {
          nextHeaders[newKey] = newValue
        } else {
          nextHeaders[k] = v
        }
      }
      if (Object.keys(nextHeaders).length > 0) {
        nextTransport.headers = nextHeaders
      } else {
        delete nextTransport.headers
      }
      return { ...draft, transport: nextTransport }
    })
  }

  const handleAddHeader = () => {
    updateConfig((draft) => {
      const nextTransport = {
        ...(draft.transport ?? { type: transportType }),
      }
      const existing = { ...(nextTransport.headers ?? {}) }
      let idx = 1
      let candidate = 'X-Header'
      while (candidate in existing) {
        idx += 1
        candidate = `X-Header-${idx}`
      }
      existing[candidate] = ''
      nextTransport.headers = existing
      return { ...draft, transport: nextTransport }
    })
  }

  const handleRemoveHeader = (keyToRemove: string) => {
    updateConfig((draft) => {
      const nextTransport = {
        ...(draft.transport ?? { type: transportType }),
      }
      const existing = { ...(nextTransport.headers ?? {}) }
      delete existing[keyToRemove]
      if (Object.keys(existing).length > 0) {
        nextTransport.headers = existing
      } else {
        delete nextTransport.headers
      }
      return { ...draft, transport: nextTransport }
    })
  }

  return (
    <>
      <Sheet open={open} onOpenChange={handleOpenChange}>
        <SheetContent
          side='right'
          className='flex w-full flex-col gap-0 p-0 sm:max-w-[640px]'
        >
          {/* Header */}
          <SheetHeader className='border-border border-b px-5 py-4 pr-12 text-left'>
            <div className='flex items-start justify-between gap-2'>
              <div className='min-w-0 space-y-1'>
                <SheetTitle className='flex items-center gap-2 text-base'>
                  <span className='truncate'>
                    {mode === 'create' ? (
                      config.tag ? (
                        <Twemoji>{config.tag}</Twemoji>
                      ) : (
                        '新建 sing-box 节点'
                      )
                    ) : (
                      <Twemoji>{node?.name || '未命名节点'}</Twemoji>
                    )}
                  </span>
                </SheetTitle>
                <div className='flex flex-wrap items-center gap-1.5'>
                  {mode === 'create' && (
                    <Badge
                      variant='secondary'
                      className='text-[10px] font-medium'
                    >
                      新建模式
                    </Badge>
                  )}
                  <NodeProtocolBadge
                    node={badgeNode}
                    protocolOverride={protocol || undefined}
                  />
                  <Badge
                    variant='outline'
                    className='font-mono text-[10px] uppercase'
                  >
                    {resourceKind}
                  </Badge>
                  {mode === 'edit' &&
                    (tcpingResult?.loading ? (
                      <Badge variant='secondary' className='gap-1 text-[10px]'>
                        <Loader2 className='size-3 animate-spin' />
                        测速中
                      </Badge>
                    ) : tcpingResult?.success && tcpingResult.latency ? (
                      <Badge
                        variant='secondary'
                        className='font-mono text-[10px] tabular-nums'
                      >
                        {tcpingResult.latency} ms
                      </Badge>
                    ) : null)}
                </div>
              </div>

              {/* Quick Icon Actions (edit mode only) */}
              {mode === 'edit' && node && (
                <div className='flex shrink-0 items-center gap-1'>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon'
                    className='h-8 w-8'
                    aria-label='测试节点 TCPing 延迟'
                    title='测试节点 TCPing 延迟'
                    disabled={tcpingResult?.loading}
                    onClick={() => onTcping(node)}
                  >
                    {tcpingResult?.loading ? (
                      <Loader2 className='size-4 animate-spin' />
                    ) : (
                      <Zap className='size-4' />
                    )}
                  </Button>
                  {node.isSaved && node.dbNode && (
                    <>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        className='h-8 w-8'
                        aria-label='复制节点 URI'
                        title='复制节点 URI'
                        onClick={() => node.dbNode && onCopyUri(node.dbNode)}
                      >
                        <Copy className='size-4' />
                      </Button>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        className='h-8 w-8'
                        aria-label='显示节点二维码'
                        title='显示节点二维码'
                        onClick={() => node.dbNode && onShowQrCode(node.dbNode)}
                      >
                        <QrCode className='size-4' />
                      </Button>
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        className='h-8 w-8'
                        aria-label='生成临时订阅'
                        title='生成临时订阅'
                        onClick={() => node.dbId && onOpenTempSub(node.dbId)}
                      >
                        <Link2 className='size-4' />
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>
            <SheetDescription className='sr-only'>
              {mode === 'create'
                ? '新建 sing-box 1.14 节点配置'
                : '编辑 sing-box 1.14 节点配置'}
            </SheetDescription>
          </SheetHeader>

          {/* Tabs */}
          <Tabs
            value={activeTab}
            onValueChange={(v) => {
              setRawFieldEdits({ node: null, values: {} })
              setActiveTab(v as 'form' | 'json')
            }}
            className='flex min-h-0 flex-1 flex-col'
          >
            <div className='border-border bg-muted/30 border-b px-5 py-2'>
              <TabsList className='grid w-full grid-cols-2'>
                <TabsTrigger value='form' className='gap-1.5 text-xs'>
                  <SlidersHorizontal className='size-3.5' />
                  <span>结构化表单</span>
                </TabsTrigger>
                <TabsTrigger value='json' className='gap-1.5 text-xs'>
                  <Code2 className='size-3.5' />
                  <span>JSON 配置</span>
                </TabsTrigger>
              </TabsList>
            </div>

            {/* Live sing-box 1.14 Validation Diagnostic Bar (shared across Form & JSON tabs) */}
            <div
              role='status'
              aria-live='polite'
              className={cn(
                'border-border flex items-center gap-2 border-b px-5 py-2 text-xs',
                backendValidation.status === 'valid' &&
                  'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
                backendValidation.status === 'invalid' &&
                  'bg-destructive/10 text-destructive',
                (backendValidation.status === 'validating' ||
                  backendValidation.status === 'idle') &&
                  'bg-muted/40 text-muted-foreground'
              )}
            >
              {backendValidation.status === 'validating' ? (
                <>
                  <Loader2 className='size-3.5 shrink-0 animate-spin' />
                  <span>正在校验 sing-box 1.14 Schema...</span>
                </>
              ) : backendValidation.status === 'valid' ? (
                <>
                  <CheckCircle2 className='size-3.5 shrink-0' />
                  <span className='font-medium'>sing-box 1.14 校验通过</span>
                </>
              ) : backendValidation.status === 'invalid' ? (
                <>
                  <AlertCircle className='size-3.5 shrink-0' />
                  <span className='min-w-0 flex-1 break-words'>
                    {backendValidation.error}
                  </span>
                </>
              ) : (
                <span>等待校验...</span>
              )}
            </div>

            {/* Structured sing-box 1.14 Form Tab */}
            <TabsContent
              value='form'
              className='m-0 flex-1 space-y-4 overflow-y-auto px-5 py-4'
            >
              {!localValidation.valid && (
                <div className='bg-destructive/10 text-destructive border-destructive/30 flex items-start gap-2 rounded-lg border p-3 text-xs'>
                  <AlertCircle className='mt-0.5 size-4 shrink-0' />
                  <span>
                    当前 JSON 存在语法错误，请切换到「JSON
                    配置」标签修复后再使用结构化表单。
                  </span>
                </div>
              )}

              <div className='space-y-1.5'>
                <Label htmlFor='sb-tag' className='text-xs'>
                  节点标签 (tag)
                </Label>
                <Input
                  id='sb-tag'
                  value={config.tag ?? ''}
                  onChange={(e) =>
                    updateConfig((draft) => ({ ...draft, tag: e.target.value }))
                  }
                  placeholder='例如：🇭🇰 HK-01-Reality'
                />
              </div>

              <div className='grid grid-cols-2 gap-3'>
                <div className='space-y-1.5'>
                  <Label htmlFor='sb-type' className='text-xs'>
                    协议类型 (type)
                  </Label>
                  <Select
                    value={protocol || 'vless'}
                    onValueChange={(value) => {
                      if (mode === 'create') {
                        const nextTemplate = createDefaultSingboxTemplate(
                          value,
                          config.tag || '新节点'
                        )
                        if (currentDetour) {
                          nextTemplate.detour = currentDetour
                        }
                        setRawFieldEdits({ node: null, values: {} })
                        setJsonText(JSON.stringify(nextTemplate, null, 2))
                      } else {
                        updateConfig((draft) => ({ ...draft, type: value }))
                      }
                      if (value === 'wireguard' || value === 'tailscale') {
                        setResourceKind('endpoint')
                      } else {
                        setResourceKind('outbound')
                      }
                    }}
                  >
                    <SelectTrigger id='sb-type' className='font-mono text-xs'>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SINGBOX_PROTOCOL_TYPES.map((t) => (
                        <SelectItem
                          key={t}
                          value={t}
                          className='font-mono text-xs'
                        >
                          {t}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className='space-y-1.5'>
                  <Label htmlFor='sb-resource-kind' className='text-xs'>
                    资源类型 (sing-box 1.14)
                  </Label>
                  <Select
                    value={resourceKind}
                    onValueChange={(value) =>
                      setResourceKind(value as 'outbound' | 'endpoint')
                    }
                  >
                    <SelectTrigger
                      id='sb-resource-kind'
                      className='font-mono text-xs'
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem
                        value='outbound'
                        className='font-mono text-xs'
                      >
                        outbound
                      </SelectItem>
                      <SelectItem
                        value='endpoint'
                        className='font-mono text-xs'
                      >
                        endpoint
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {/* Detour (chain proxy) selector */}
              <div className='space-y-1.5'>
                <Label htmlFor='sb-detour' className='text-xs'>
                  前置代理 (detour)
                </Label>
                <Select
                  value={currentDetour || '__none__'}
                  onValueChange={(value) =>
                    updateConfig((draft) => {
                      const next = { ...draft }
                      if (value === '__none__') {
                        delete next.detour
                      } else {
                        next.detour = value
                      }
                      return next
                    })
                  }
                >
                  <SelectTrigger id='sb-detour' className='text-xs'>
                    <SelectValue placeholder='无 (直连)' />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='__none__' className='text-xs'>
                      无 (直连)
                    </SelectItem>
                    {hasCustomDetour && (
                      <SelectItem
                        value={currentDetour}
                        className='font-mono text-xs'
                      >
                        {currentDetour} (自定义)
                      </SelectItem>
                    )}
                    {filteredDetourOptions.map((opt) => (
                      <SelectItem
                        key={`${opt.kind}-${opt.value}`}
                        value={opt.value}
                        className='text-xs'
                      >
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {isWireguard ? (
                <div className='bg-muted/30 border-border space-y-3 rounded-xl border p-3.5'>
                  <div className='text-xs font-semibold'>
                    WireGuard 端点参数
                  </div>
                  <div className='space-y-1.5'>
                    <Label htmlFor='wg-address' className='text-xs'>
                      本地地址 (address)
                    </Label>
                    <Input
                      id='wg-address'
                      className='font-mono text-xs'
                      placeholder='172.16.0.2/32, 2606:4700:110::2/128'
                      value={
                        activeRawEdits['wg-address'] ??
                        (Array.isArray(config.address)
                          ? config.address.join(', ')
                          : '')
                      }
                      onChange={(e) => {
                        const raw = e.target.value
                        setRawFieldEdit('wg-address', raw)
                        const items = parseCommaSeparatedList(raw)
                        updateConfig((draft) => {
                          const next = { ...draft }
                          if (items.length > 0) {
                            next.address = items
                          } else {
                            delete next.address
                          }
                          return next
                        })
                      }}
                      onBlur={() => clearRawFieldEdit('wg-address')}
                    />
                  </div>
                  <div className='space-y-1.5'>
                    <Label htmlFor='wg-private-key' className='text-xs'>
                      私钥 (private_key)
                    </Label>
                    <Input
                      id='wg-private-key'
                      className='font-mono text-xs'
                      value={config.private_key ?? ''}
                      onChange={(e) =>
                        updateConfig((draft) => ({
                          ...draft,
                          private_key: e.target.value,
                        }))
                      }
                    />
                  </div>
                  <div className='grid grid-cols-3 gap-3'>
                    <div className='space-y-1.5'>
                      <Label htmlFor='wg-mtu' className='text-xs'>
                        MTU (mtu)
                      </Label>
                      <Input
                        id='wg-mtu'
                        type='number'
                        className='font-mono text-xs tabular-nums'
                        placeholder='1408'
                        value={config.mtu ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            const num = Number(e.target.value)
                            if (e.target.value.trim() && num > 0) {
                              next.mtu = num
                            } else {
                              delete next.mtu
                            }
                            return next
                          })
                        }
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='wg-listen-port' className='text-xs'>
                        监听端口 (listen_port)
                      </Label>
                      <Input
                        id='wg-listen-port'
                        type='number'
                        className='font-mono text-xs tabular-nums'
                        placeholder='可选'
                        value={config.listen_port ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            const num = Number(e.target.value)
                            if (e.target.value.trim() && num > 0) {
                              next.listen_port = num
                            } else {
                              delete next.listen_port
                            }
                            return next
                          })
                        }
                      />
                    </div>
                    <div className='flex items-end justify-between rounded-lg border px-3 py-2'>
                      <Label
                        htmlFor='wg-system'
                        className='cursor-pointer text-xs'
                      >
                        系统接口 (system)
                      </Label>
                      <Switch
                        id='wg-system'
                        checked={Boolean(config.system)}
                        onCheckedChange={(checked) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            if (checked) {
                              next.system = true
                            } else {
                              delete next.system
                            }
                            return next
                          })
                        }
                      />
                    </div>
                  </div>

                  {/* Multi-Peer Cards */}
                  <div className='border-border/60 space-y-2.5 border-t pt-3'>
                    <div className='flex items-center justify-between'>
                      <span className='text-xs font-semibold'>
                        对端节点列表 (peers: {peers.length})
                      </span>
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        className='h-7 gap-1 px-2 text-xs'
                        onClick={handleAddPeer}
                      >
                        <Plus className='size-3.5' />
                        <span>添加对端</span>
                      </Button>
                    </div>

                    {peers.length === 0 ? (
                      <div className='text-muted-foreground rounded-lg border border-dashed p-3 text-center text-xs'>
                        暂无对端节点，点击「添加对端」添加 WireGuard Peer。
                      </div>
                    ) : (
                      peers.map((peer, idx) => {
                        const allowedKey = `wg-peer-${idx}-allowed`
                        const reservedKey = `wg-peer-${idx}-reserved`
                        return (
                          <div
                            key={idx}
                            className='bg-background/60 border-border space-y-2.5 rounded-lg border p-3'
                          >
                            <div className='flex items-center justify-between'>
                              <span className='font-mono text-xs font-medium'>
                                Peer #{idx + 1}
                              </span>
                              <Button
                                type='button'
                                variant='ghost'
                                size='sm'
                                className='text-destructive hover:text-destructive h-6 gap-1 px-2 text-xs'
                                aria-label={`删除 Peer ${idx + 1}`}
                                onClick={() => handleRemovePeer(idx)}
                              >
                                <Trash2 className='size-3' />
                                <span>删除</span>
                              </Button>
                            </div>

                            <div className='grid grid-cols-3 gap-2.5'>
                              <div className='col-span-2 space-y-1'>
                                <Label
                                  htmlFor={`wg-peer-${idx}-addr`}
                                  className='text-xs'
                                >
                                  对端地址 (address)
                                </Label>
                                <Input
                                  id={`wg-peer-${idx}-addr`}
                                  className='font-mono text-xs'
                                  value={peer.address ?? ''}
                                  onChange={(e) =>
                                    updatePeer(idx, (p) => ({
                                      ...p,
                                      address: e.target.value,
                                    }))
                                  }
                                />
                              </div>
                              <div className='space-y-1'>
                                <Label
                                  htmlFor={`wg-peer-${idx}-port`}
                                  className='text-xs'
                                >
                                  端口 (port)
                                </Label>
                                <Input
                                  id={`wg-peer-${idx}-port`}
                                  type='number'
                                  className='font-mono text-xs tabular-nums'
                                  value={peer.port ?? ''}
                                  onChange={(e) =>
                                    updatePeer(idx, (p) => ({
                                      ...p,
                                      port: Number(e.target.value) || 0,
                                    }))
                                  }
                                />
                              </div>
                            </div>

                            <div className='space-y-1'>
                              <Label
                                htmlFor={`wg-peer-${idx}-pubkey`}
                                className='text-xs'
                              >
                                对端公钥 (public_key)
                              </Label>
                              <Input
                                id={`wg-peer-${idx}-pubkey`}
                                className='font-mono text-xs'
                                value={peer.public_key ?? ''}
                                onChange={(e) =>
                                  updatePeer(idx, (p) => ({
                                    ...p,
                                    public_key: e.target.value,
                                  }))
                                }
                              />
                            </div>

                            <div className='space-y-1'>
                              <Label htmlFor={allowedKey} className='text-xs'>
                                允许网段 (allowed_ips)
                              </Label>
                              <Input
                                id={allowedKey}
                                className='font-mono text-xs'
                                placeholder='0.0.0.0/0, ::/0'
                                value={
                                  activeRawEdits[allowedKey] ??
                                  (Array.isArray(peer.allowed_ips)
                                    ? peer.allowed_ips.join(', ')
                                    : '')
                                }
                                onChange={(e) => {
                                  const raw = e.target.value
                                  setRawFieldEdit(allowedKey, raw)
                                  const items = parseCommaSeparatedList(raw)
                                  updatePeer(idx, (p) => {
                                    const nextPeer = { ...p }
                                    if (items.length > 0) {
                                      nextPeer.allowed_ips = items
                                    } else {
                                      delete nextPeer.allowed_ips
                                    }
                                    return nextPeer
                                  })
                                }}
                                onBlur={() => clearRawFieldEdit(allowedKey)}
                              />
                            </div>

                            <div className='grid grid-cols-2 gap-2.5'>
                              <div className='space-y-1'>
                                <Label
                                  htmlFor={`wg-peer-${idx}-psk`}
                                  className='text-xs'
                                >
                                  预共享密钥 (pre_shared_key)
                                </Label>
                                <Input
                                  id={`wg-peer-${idx}-psk`}
                                  className='font-mono text-xs'
                                  placeholder='可选'
                                  value={peer.pre_shared_key ?? ''}
                                  onChange={(e) =>
                                    updatePeer(idx, (p) => {
                                      const nextPeer = { ...p }
                                      if (e.target.value.trim()) {
                                        nextPeer.pre_shared_key =
                                          e.target.value.trim()
                                      } else {
                                        delete nextPeer.pre_shared_key
                                      }
                                      return nextPeer
                                    })
                                  }
                                />
                              </div>
                              <div className='space-y-1'>
                                <Label
                                  htmlFor={reservedKey}
                                  className='text-xs'
                                >
                                  保留字节 (reserved)
                                </Label>
                                <Input
                                  id={reservedKey}
                                  className='font-mono text-xs'
                                  placeholder='0, 0, 0'
                                  value={
                                    activeRawEdits[reservedKey] ??
                                    (Array.isArray(peer.reserved)
                                      ? peer.reserved.join(', ')
                                      : '')
                                  }
                                  onChange={(e) => {
                                    const raw = e.target.value
                                    setRawFieldEdit(reservedKey, raw)
                                    const bytes = parseWireGuardReserved(raw)
                                    updatePeer(idx, (p) => {
                                      const nextPeer = { ...p }
                                      if (bytes.length > 0) {
                                        nextPeer.reserved = bytes
                                      } else {
                                        delete nextPeer.reserved
                                      }
                                      return nextPeer
                                    })
                                  }}
                                  onBlur={() => clearRawFieldEdit(reservedKey)}
                                />
                              </div>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                </div>
              ) : isTailscale ? (
                <div className='bg-muted/30 border-border space-y-3 rounded-xl border p-3.5'>
                  <div className='text-xs font-semibold'>
                    Tailscale 端点参数
                  </div>
                  <div className='space-y-1.5'>
                    <Label htmlFor='ts-auth-key' className='text-xs'>
                      认证密钥 (auth_key)
                    </Label>
                    <Input
                      id='ts-auth-key'
                      className='font-mono text-xs'
                      placeholder='tskey-auth-...'
                      value={config.auth_key ?? ''}
                      onChange={(e) =>
                        updateConfig((draft) => {
                          const next = { ...draft }
                          if (e.target.value.trim()) {
                            next.auth_key = e.target.value.trim()
                          } else {
                            delete next.auth_key
                          }
                          return next
                        })
                      }
                    />
                  </div>
                  <div className='grid grid-cols-2 gap-3'>
                    <div className='space-y-1.5'>
                      <Label htmlFor='ts-hostname' className='text-xs'>
                        主机名 (hostname)
                      </Label>
                      <Input
                        id='ts-hostname'
                        className='font-mono text-xs'
                        placeholder={`${BRAND_SLUG}-node`}
                        value={config.hostname ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            if (e.target.value.trim()) {
                              next.hostname = e.target.value.trim()
                            } else {
                              delete next.hostname
                            }
                            return next
                          })
                        }
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='ts-exit-node' className='text-xs'>
                        出口节点 (exit_node)
                      </Label>
                      <Input
                        id='ts-exit-node'
                        className='font-mono text-xs'
                        placeholder='可选'
                        value={config.exit_node ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            if (e.target.value.trim()) {
                              next.exit_node = e.target.value.trim()
                            } else {
                              delete next.exit_node
                            }
                            return next
                          })
                        }
                      />
                    </div>
                  </div>
                  <div className='space-y-1.5'>
                    <Label htmlFor='ts-control-url' className='text-xs'>
                      控制服务器 (control_url)
                    </Label>
                    <Input
                      id='ts-control-url'
                      className='font-mono text-xs'
                      placeholder='https://controlplane.tailscale.com'
                      value={config.control_url ?? ''}
                      onChange={(e) =>
                        updateConfig((draft) => {
                          const next = { ...draft }
                          if (e.target.value.trim()) {
                            next.control_url = e.target.value.trim()
                          } else {
                            delete next.control_url
                          }
                          return next
                        })
                      }
                    />
                  </div>
                  <div className='space-y-1.5'>
                    <Label htmlFor='ts-state-directory' className='text-xs'>
                      状态目录 (state_directory)
                    </Label>
                    <Input
                      id='ts-state-directory'
                      className='font-mono text-xs'
                      placeholder='可选'
                      value={config.state_directory ?? ''}
                      onChange={(e) =>
                        updateConfig((draft) => {
                          const next = { ...draft }
                          if (e.target.value.trim()) {
                            next.state_directory = e.target.value.trim()
                          } else {
                            delete next.state_directory
                          }
                          return next
                        })
                      }
                    />
                  </div>
                  <div className='space-y-2'>
                    <div className='flex items-center justify-between gap-2 rounded-lg border px-3 py-2'>
                      <Label
                        htmlFor='ts-ephemeral'
                        className='cursor-pointer text-xs'
                      >
                        临时节点 (ephemeral)
                      </Label>
                      <Switch
                        id='ts-ephemeral'
                        className='shrink-0'
                        checked={Boolean(config.ephemeral)}
                        onCheckedChange={(checked) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            if (checked) {
                              next.ephemeral = true
                            } else {
                              delete next.ephemeral
                            }
                            return next
                          })
                        }
                      />
                    </div>
                    <div className='flex items-center justify-between gap-2 rounded-lg border px-3 py-2'>
                      <Label
                        htmlFor='ts-exit-lan'
                        className='cursor-pointer text-xs'
                      >
                        允许局域网访问 (exit_node_allow_lan_access)
                      </Label>
                      <Switch
                        id='ts-exit-lan'
                        className='shrink-0'
                        checked={Boolean(config.exit_node_allow_lan_access)}
                        onCheckedChange={(checked) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            if (checked) {
                              next.exit_node_allow_lan_access = true
                            } else {
                              delete next.exit_node_allow_lan_access
                            }
                            return next
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className='grid grid-cols-3 gap-3'>
                  <div className='col-span-2 space-y-1.5'>
                    <Label htmlFor='sb-server' className='text-xs'>
                      服务器地址 (server)
                    </Label>
                    <Input
                      id='sb-server'
                      className='font-mono text-xs'
                      value={config.server ?? ''}
                      onChange={(e) =>
                        updateConfig((draft) => ({
                          ...draft,
                          server: e.target.value,
                        }))
                      }
                      placeholder='example.com'
                    />
                  </div>
                  <div className='space-y-1.5'>
                    <Label htmlFor='sb-port' className='text-xs'>
                      端口 (server_port)
                    </Label>
                    <Input
                      id='sb-port'
                      type='number'
                      className='font-mono text-xs tabular-nums'
                      value={config.server_port ?? ''}
                      onChange={(e) =>
                        updateConfig((draft) => ({
                          ...draft,
                          server_port: Number(e.target.value) || 0,
                        }))
                      }
                      placeholder='443'
                    />
                  </div>
                </div>
              )}

              {/* Snell fields */}
              {isSnell && (
                <div className='bg-muted/30 border-border space-y-3 rounded-xl border p-3.5'>
                  <div className='text-xs font-semibold'>Snell 出站参数</div>
                  <div className='space-y-1.5'>
                    <Label htmlFor='snell-psk' className='text-xs'>
                      预共享密钥 (psk)
                    </Label>
                    <Input
                      id='snell-psk'
                      className='font-mono text-xs'
                      value={config.psk ?? ''}
                      onChange={(e) =>
                        updateConfig((draft) => ({
                          ...draft,
                          psk: e.target.value,
                        }))
                      }
                    />
                  </div>
                  <div className='grid grid-cols-2 gap-3'>
                    <div className='space-y-1.5'>
                      <Label htmlFor='snell-version' className='text-xs'>
                        协议版本 (version)
                      </Label>
                      <Input
                        id='snell-version'
                        type='number'
                        className='font-mono text-xs tabular-nums'
                        placeholder='4'
                        value={config.version ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            const parsedVersion = Number(e.target.value)
                            if (
                              e.target.value.trim() &&
                              Number.isInteger(parsedVersion) &&
                              parsedVersion > 0
                            ) {
                              next.version = parsedVersion
                            } else {
                              delete next.version
                            }
                            return next
                          })
                        }
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='snell-obfs-mode' className='text-xs'>
                        混淆模式 (obfs_mode)
                      </Label>
                      <Select
                        value={snellObfsMode}
                        onValueChange={(value) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            if (value === 'none') {
                              delete next.obfs_mode
                              delete next.obfs_host
                            } else {
                              next.obfs_mode = value
                            }
                            return next
                          })
                        }
                      >
                        <SelectTrigger
                          id='snell-obfs-mode'
                          className='font-mono text-xs'
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {SNELL_OBFS_MODES.map((m) => (
                            <SelectItem
                              key={m.value}
                              value={m.value}
                              className='font-mono text-xs'
                            >
                              {m.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className='space-y-1.5'>
                    <Label htmlFor='snell-obfs-host' className='text-xs'>
                      混淆主机 (obfs_host)
                    </Label>
                    <Input
                      id='snell-obfs-host'
                      className='font-mono text-xs'
                      placeholder='bing.com'
                      value={config.obfs_host ?? ''}
                      onChange={(e) =>
                        updateConfig((draft) => {
                          const next = { ...draft }
                          if (e.target.value.trim()) {
                            next.obfs_host = e.target.value.trim()
                          } else {
                            delete next.obfs_host
                          }
                          return next
                        })
                      }
                    />
                  </div>
                  <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
                    <Label
                      htmlFor='snell-reuse'
                      className='cursor-pointer text-xs'
                    >
                      连接复用 (reuse)
                    </Label>
                    <Switch
                      id='snell-reuse'
                      checked={Boolean(config.reuse)}
                      onCheckedChange={(checked) =>
                        updateConfig((draft) => {
                          const next = { ...draft }
                          if (checked) {
                            next.reuse = true
                          } else {
                            delete next.reuse
                          }
                          return next
                        })
                      }
                    />
                  </div>
                </div>
              )}

              {/* Protocol-specific credentials */}
              {(protocol === 'vless' || isVmess || isTuic) && (
                <div className='space-y-1.5'>
                  <Label htmlFor='sb-uuid' className='text-xs'>
                    UUID
                  </Label>
                  <Input
                    id='sb-uuid'
                    className='font-mono text-xs'
                    value={config.uuid ?? ''}
                    onChange={(e) =>
                      updateConfig((draft) => ({
                        ...draft,
                        uuid: e.target.value,
                      }))
                    }
                  />
                </div>
              )}

              {isVmess && (
                <div className='grid grid-cols-2 gap-3'>
                  <div className='space-y-1.5'>
                    <Label htmlFor='vmess-security' className='text-xs'>
                      加密方式 (security)
                    </Label>
                    <Select
                      value={config.security || 'auto'}
                      onValueChange={(value) =>
                        updateConfig((draft) => ({ ...draft, security: value }))
                      }
                    >
                      <SelectTrigger
                        id='vmess-security'
                        className='font-mono text-xs'
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {VMESS_SECURITIES.map((s) => (
                          <SelectItem
                            key={s.value}
                            value={s.value}
                            className='font-mono text-xs'
                          >
                            {s.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className='space-y-1.5'>
                    <Label htmlFor='vmess-alter-id' className='text-xs'>
                      Alter ID (alter_id)
                    </Label>
                    <Input
                      id='vmess-alter-id'
                      type='number'
                      min={0}
                      className='font-mono text-xs tabular-nums'
                      placeholder='0'
                      value={config.alter_id ?? 0}
                      onChange={(e) =>
                        updateConfig((draft) => ({
                          ...draft,
                          alter_id: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                    />
                  </div>
                </div>
              )}

              {protocol === 'vless' && (
                <div className='space-y-1.5'>
                  <Label htmlFor='sb-flow' className='text-xs'>
                    Flow 流控
                  </Label>
                  <Input
                    id='sb-flow'
                    className='font-mono text-xs'
                    value={config.flow ?? ''}
                    placeholder='xtls-rprx-vision'
                    onChange={(e) =>
                      updateConfig((draft) => {
                        const next = { ...draft }
                        if (e.target.value.trim()) {
                          next.flow = e.target.value.trim()
                        } else {
                          delete next.flow
                        }
                        return next
                      })
                    }
                  />
                </div>
              )}

              {protocol === 'shadowsocks' && (
                <div className='space-y-1.5'>
                  <Label htmlFor='sb-method' className='text-xs'>
                    加密方式 (method)
                  </Label>
                  <Input
                    id='sb-method'
                    className='font-mono text-xs'
                    value={config.method ?? ''}
                    placeholder='2022-blake3-aes-128-gcm'
                    onChange={(e) =>
                      updateConfig((draft) => ({
                        ...draft,
                        method: e.target.value,
                      }))
                    }
                  />
                </div>
              )}

              {isSocksOrHttp && (
                <div className='space-y-1.5'>
                  <Label htmlFor='sb-username' className='text-xs'>
                    用户名 (username)
                  </Label>
                  <Input
                    id='sb-username'
                    className='font-mono text-xs'
                    placeholder='可选'
                    value={config.username ?? ''}
                    onChange={(e) =>
                      updateConfig((draft) => {
                        const next = { ...draft }
                        if (e.target.value) {
                          next.username = e.target.value
                        } else {
                          delete next.username
                        }
                        return next
                      })
                    }
                  />
                </div>
              )}

              {(protocol === 'trojan' ||
                isHysteria2 ||
                isTuic ||
                isAnytls ||
                protocol === 'shadowsocks' ||
                isSocksOrHttp) && (
                <div className='space-y-1.5'>
                  <Label htmlFor='sb-password' className='text-xs'>
                    密码 (password)
                  </Label>
                  <Input
                    id='sb-password'
                    className='font-mono text-xs'
                    value={config.password ?? ''}
                    onChange={(e) =>
                      updateConfig((draft) => {
                        const next = { ...draft }
                        if (e.target.value || !isSocksOrHttp) {
                          next.password = e.target.value
                        } else {
                          delete next.password
                        }
                        return next
                      })
                    }
                  />
                </div>
              )}

              {/* Hysteria2 extra fields */}
              {isHysteria2 && (
                <div className='bg-muted/30 border-border space-y-3 rounded-xl border p-3.5'>
                  <div className='text-xs font-semibold'>
                    Hysteria2 带宽与混淆参数
                  </div>
                  <div className='grid grid-cols-2 gap-3'>
                    <div className='space-y-1.5'>
                      <Label htmlFor='hy2-up-mbps' className='text-xs'>
                        上行带宽 Mbps (up_mbps)
                      </Label>
                      <Input
                        id='hy2-up-mbps'
                        type='number'
                        min={0}
                        className='font-mono text-xs tabular-nums'
                        placeholder='可选'
                        value={config.up_mbps ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            const num = Number(e.target.value)
                            if (e.target.value.trim() && num > 0) {
                              next.up_mbps = num
                            } else {
                              delete next.up_mbps
                            }
                            return next
                          })
                        }
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='hy2-down-mbps' className='text-xs'>
                        下行带宽 Mbps (down_mbps)
                      </Label>
                      <Input
                        id='hy2-down-mbps'
                        type='number'
                        min={0}
                        className='font-mono text-xs tabular-nums'
                        placeholder='可选'
                        value={config.down_mbps ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            const num = Number(e.target.value)
                            if (e.target.value.trim() && num > 0) {
                              next.down_mbps = num
                            } else {
                              delete next.down_mbps
                            }
                            return next
                          })
                        }
                      />
                    </div>
                  </div>
                  <div className='grid grid-cols-2 gap-3'>
                    <div className='space-y-1.5'>
                      <Label htmlFor='hy2-obfs-type' className='text-xs'>
                        混淆类型 (obfs.type)
                      </Label>
                      <Select
                        value={hy2ObfsType}
                        onValueChange={(value) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            if (value === 'none') {
                              delete next.obfs
                            } else {
                              const prevObfs =
                                draft.obfs && typeof draft.obfs === 'object'
                                  ? draft.obfs
                                  : {}
                              next.obfs = { ...prevObfs, type: value }
                            }
                            return next
                          })
                        }
                      >
                        <SelectTrigger
                          id='hy2-obfs-type'
                          className='font-mono text-xs'
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {HY2_OBFS_TYPES.map((t) => (
                            <SelectItem
                              key={t.value}
                              value={t.value}
                              className='font-mono text-xs'
                            >
                              {t.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {hy2ObfsType !== 'none' && (
                      <div className='space-y-1.5'>
                        <Label htmlFor='hy2-obfs-password' className='text-xs'>
                          混淆密码 (obfs.password)
                        </Label>
                        <Input
                          id='hy2-obfs-password'
                          className='font-mono text-xs'
                          value={hy2ObfsObj?.password ?? ''}
                          onChange={(e) =>
                            updateConfig((draft) => {
                              const prevObfs =
                                draft.obfs && typeof draft.obfs === 'object'
                                  ? draft.obfs
                                  : { type: hy2ObfsType }
                              return {
                                ...draft,
                                obfs: {
                                  ...prevObfs,
                                  password: e.target.value,
                                },
                              }
                            })
                          }
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Hysteria v1 fields */}
              {isHysteria && (
                <div className='bg-muted/30 border-border space-y-3 rounded-xl border p-3.5'>
                  <div className='text-xs font-semibold'>Hysteria 出站参数</div>
                  <div className='grid grid-cols-2 gap-3'>
                    <div className='space-y-1.5'>
                      <Label htmlFor='hy1-up-mbps' className='text-xs'>
                        上行带宽 Mbps (up_mbps)
                      </Label>
                      <Input
                        id='hy1-up-mbps'
                        type='number'
                        min={0}
                        className='font-mono text-xs tabular-nums'
                        value={config.up_mbps ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            const num = Number(e.target.value)
                            if (e.target.value.trim() && num > 0) {
                              next.up_mbps = num
                            } else {
                              delete next.up_mbps
                            }
                            return next
                          })
                        }
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='hy1-down-mbps' className='text-xs'>
                        下行带宽 Mbps (down_mbps)
                      </Label>
                      <Input
                        id='hy1-down-mbps'
                        type='number'
                        min={0}
                        className='font-mono text-xs tabular-nums'
                        value={config.down_mbps ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            const num = Number(e.target.value)
                            if (e.target.value.trim() && num > 0) {
                              next.down_mbps = num
                            } else {
                              delete next.down_mbps
                            }
                            return next
                          })
                        }
                      />
                    </div>
                  </div>
                  <div className='grid grid-cols-2 gap-3'>
                    <div className='space-y-1.5'>
                      <Label htmlFor='hy1-auth-str' className='text-xs'>
                        认证密钥 (auth_str)
                      </Label>
                      <Input
                        id='hy1-auth-str'
                        className='font-mono text-xs'
                        value={config.auth_str ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            if (e.target.value) {
                              next.auth_str = e.target.value
                            } else {
                              delete next.auth_str
                            }
                            return next
                          })
                        }
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='hy1-obfs' className='text-xs'>
                        混淆密钥 (obfs)
                      </Label>
                      <Input
                        id='hy1-obfs'
                        className='font-mono text-xs'
                        placeholder='可选'
                        value={
                          typeof config.obfs === 'string' ? config.obfs : ''
                        }
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            if (e.target.value) {
                              next.obfs = e.target.value
                            } else {
                              delete next.obfs
                            }
                            return next
                          })
                        }
                      />
                    </div>
                  </div>
                  <div className='grid grid-cols-2 gap-3'>
                    <div className='space-y-1.5'>
                      <Label htmlFor='hy1-recv-window-conn' className='text-xs'>
                        单流接收窗口 (recv_window_conn)
                      </Label>
                      <Input
                        id='hy1-recv-window-conn'
                        type='number'
                        min={0}
                        className='font-mono text-xs tabular-nums'
                        placeholder='可选'
                        value={config.recv_window_conn ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            const num = Number(e.target.value)
                            if (e.target.value.trim() && num > 0) {
                              next.recv_window_conn = num
                            } else {
                              delete next.recv_window_conn
                            }
                            return next
                          })
                        }
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='hy1-recv-window' className='text-xs'>
                        连接接收窗口 (recv_window)
                      </Label>
                      <Input
                        id='hy1-recv-window'
                        type='number'
                        min={0}
                        className='font-mono text-xs tabular-nums'
                        placeholder='可选'
                        value={config.recv_window ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            const num = Number(e.target.value)
                            if (e.target.value.trim() && num > 0) {
                              next.recv_window = num
                            } else {
                              delete next.recv_window
                            }
                            return next
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* TUIC fields */}
              {isTuic && (
                <div className='bg-muted/30 border-border space-y-3 rounded-xl border p-3.5'>
                  <div className='text-xs font-semibold'>TUIC 出站参数</div>
                  <div className='grid grid-cols-2 gap-3'>
                    <div className='space-y-1.5'>
                      <Label htmlFor='tuic-cc' className='text-xs'>
                        拥塞控制 (congestion_control)
                      </Label>
                      <Select
                        value={config.congestion_control || 'cubic'}
                        onValueChange={(value) =>
                          updateConfig((draft) => ({
                            ...draft,
                            congestion_control: value,
                          }))
                        }
                      >
                        <SelectTrigger
                          id='tuic-cc'
                          className='font-mono text-xs'
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TUIC_CONGESTION_CONTROLS.map((c) => (
                            <SelectItem
                              key={c.value}
                              value={c.value}
                              className='font-mono text-xs'
                            >
                              {c.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='tuic-udp-relay' className='text-xs'>
                        UDP 中继模式 (udp_relay_mode)
                      </Label>
                      <Select
                        value={config.udp_relay_mode || 'native'}
                        onValueChange={(value) =>
                          updateConfig((draft) => ({
                            ...draft,
                            udp_relay_mode: value,
                          }))
                        }
                      >
                        <SelectTrigger
                          id='tuic-udp-relay'
                          className='font-mono text-xs'
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TUIC_UDP_RELAY_MODES.map((m) => (
                            <SelectItem
                              key={m.value}
                              value={m.value}
                              className='font-mono text-xs'
                            >
                              {m.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
                    <Label
                      htmlFor='tuic-zero-rtt'
                      className='cursor-pointer text-xs'
                    >
                      0-RTT 握手 (zero_rtt_handshake)
                    </Label>
                    <Switch
                      id='tuic-zero-rtt'
                      checked={Boolean(config.zero_rtt_handshake)}
                      onCheckedChange={(checked) =>
                        updateConfig((draft) => {
                          const next = { ...draft }
                          if (checked) {
                            next.zero_rtt_handshake = true
                          } else {
                            delete next.zero_rtt_handshake
                          }
                          return next
                        })
                      }
                    />
                  </div>
                </div>
              )}

              {/* AnyTLS idle session fields */}
              {isAnytls && (
                <div className='bg-muted/30 border-border space-y-3 rounded-xl border p-3.5'>
                  <div className='text-xs font-semibold'>
                    AnyTLS 空闲会话参数
                  </div>
                  <div className='grid grid-cols-3 gap-3'>
                    <div className='space-y-1.5'>
                      <Label
                        htmlFor='anytls-check-interval'
                        className='text-xs'
                      >
                        检查间隔 (idle_session_check_interval)
                      </Label>
                      <Input
                        id='anytls-check-interval'
                        className='font-mono text-xs'
                        placeholder='30s'
                        value={config.idle_session_check_interval ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            if (e.target.value.trim()) {
                              next.idle_session_check_interval =
                                e.target.value.trim()
                            } else {
                              delete next.idle_session_check_interval
                            }
                            return next
                          })
                        }
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='anytls-timeout' className='text-xs'>
                        会话超时 (idle_session_timeout)
                      </Label>
                      <Input
                        id='anytls-timeout'
                        className='font-mono text-xs'
                        placeholder='30s'
                        value={config.idle_session_timeout ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            if (e.target.value.trim()) {
                              next.idle_session_timeout = e.target.value.trim()
                            } else {
                              delete next.idle_session_timeout
                            }
                            return next
                          })
                        }
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='anytls-min-idle' className='text-xs'>
                        最小空闲数 (min_idle_session)
                      </Label>
                      <Input
                        id='anytls-min-idle'
                        type='number'
                        min={0}
                        className='font-mono text-xs tabular-nums'
                        placeholder='0'
                        value={config.min_idle_session ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const next = { ...draft }
                            const num = Number(e.target.value)
                            if (e.target.value.trim() && num >= 0) {
                              next.min_idle_session = num
                            } else {
                              delete next.min_idle_session
                            }
                            return next
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* TLS / REALITY Card */}
              {!isWireguard && !isTailscale && !isSnell && (
                <div className='bg-muted/30 border-border space-y-3 rounded-xl border p-3.5'>
                  <div className='flex items-center justify-between gap-2'>
                    <div>
                      <div className='text-xs font-semibold'>
                        TLS / REALITY 开关
                      </div>
                      <div className='text-muted-foreground text-[11px]'>
                        启用 TLS、uTLS 指纹与 REALITY 校验
                      </div>
                    </div>
                    <Switch
                      aria-label='启用 TLS'
                      checked={tlsEnabled}
                      onCheckedChange={(checked) =>
                        updateConfig((draft) => {
                          const next = { ...draft }
                          if (checked) {
                            next.tls = { ...(draft.tls ?? {}), enabled: true }
                          } else if (next.tls) {
                            next.tls = { ...next.tls, enabled: false }
                          }
                          return next
                        })
                      }
                    />
                  </div>

                  {tlsEnabled && (
                    <div className='space-y-3 pt-1'>
                      <div className='space-y-1.5'>
                        <Label htmlFor='sb-sni' className='text-xs'>
                          SNI (server_name)
                        </Label>
                        <Input
                          id='sb-sni'
                          className='font-mono text-xs'
                          value={config.tls?.server_name ?? ''}
                          placeholder='www.cloudflare.com'
                          onChange={(e) =>
                            updateConfig((draft) => ({
                              ...draft,
                              tls: {
                                ...(draft.tls ?? { enabled: true }),
                                server_name: e.target.value,
                              },
                            }))
                          }
                        />
                      </div>

                      <div className='grid grid-cols-2 gap-3'>
                        <div className='space-y-1.5'>
                          <Label htmlFor='sb-utls' className='text-xs'>
                            uTLS 指纹
                          </Label>
                          <Select
                            value={utlsFingerprint}
                            onValueChange={(value) =>
                              updateConfig((draft) => {
                                const nextTls = {
                                  ...(draft.tls ?? { enabled: true }),
                                }
                                if (value === 'none') {
                                  delete nextTls.utls
                                } else {
                                  nextTls.utls = {
                                    enabled: true,
                                    fingerprint: value,
                                  }
                                }
                                return { ...draft, tls: nextTls }
                              })
                            }
                          >
                            <SelectTrigger
                              id='sb-utls'
                              className='font-mono text-xs'
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {UTLS_FINGERPRINTS.map((fp) => (
                                <SelectItem
                                  key={fp.value}
                                  value={fp.value}
                                  className='font-mono text-xs'
                                >
                                  {fp.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className='flex items-end justify-between rounded-lg border px-3 py-2'>
                          <Label
                            htmlFor='sb-insecure'
                            className='cursor-pointer text-xs'
                          >
                            跳过证书验证
                          </Label>
                          <Switch
                            id='sb-insecure'
                            checked={Boolean(config.tls?.insecure)}
                            onCheckedChange={(checked) =>
                              updateConfig((draft) => ({
                                ...draft,
                                tls: {
                                  ...(draft.tls ?? { enabled: true }),
                                  insecure: checked,
                                },
                              }))
                            }
                          />
                        </div>
                      </div>

                      <div className='border-border/60 space-y-2.5 border-t pt-2.5'>
                        <div className='flex items-center justify-between'>
                          <Label
                            htmlFor='sb-reality-switch'
                            className='cursor-pointer text-xs font-medium'
                          >
                            REALITY 校验
                          </Label>
                          <Switch
                            id='sb-reality-switch'
                            checked={realityEnabled}
                            onCheckedChange={(checked) =>
                              updateConfig((draft) => {
                                const nextTls = {
                                  ...(draft.tls ?? { enabled: true }),
                                }
                                if (checked) {
                                  nextTls.reality = {
                                    ...(nextTls.reality ?? {}),
                                    enabled: true,
                                  }
                                } else {
                                  delete nextTls.reality
                                }
                                return { ...draft, tls: nextTls }
                              })
                            }
                          />
                        </div>

                        {realityEnabled && (
                          <div className='space-y-2.5'>
                            <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
                              <div className='space-y-1'>
                                <Label htmlFor='sb-pbk' className='text-xs'>
                                  Public Key
                                </Label>
                                <Input
                                  id='sb-pbk'
                                  className='font-mono text-xs'
                                  value={config.tls?.reality?.public_key ?? ''}
                                  onChange={(e) =>
                                    updateConfig((draft) => ({
                                      ...draft,
                                      tls: {
                                        ...(draft.tls ?? { enabled: true }),
                                        reality: {
                                          ...(draft.tls?.reality ?? {
                                            enabled: true,
                                          }),
                                          public_key: e.target.value,
                                        },
                                      },
                                    }))
                                  }
                                />
                              </div>
                              <div className='space-y-1'>
                                <Label htmlFor='sb-sid' className='text-xs'>
                                  Short ID
                                </Label>
                                <Input
                                  id='sb-sid'
                                  className='font-mono text-xs'
                                  value={config.tls?.reality?.short_id ?? ''}
                                  onChange={(e) =>
                                    updateConfig((draft) => ({
                                      ...draft,
                                      tls: {
                                        ...(draft.tls ?? { enabled: true }),
                                        reality: {
                                          ...(draft.tls?.reality ?? {
                                            enabled: true,
                                          }),
                                          short_id: e.target.value,
                                        },
                                      },
                                    }))
                                  }
                                />
                              </div>
                            </div>

                            {protocol === 'vless' && (
                              <div className='flex items-center justify-between gap-2 rounded-lg border px-3 py-2'>
                                <div>
                                  <Label
                                    htmlFor='sb-mlkem768'
                                    className='cursor-pointer text-xs font-medium'
                                  >
                                    启用 ML-KEM-768 抗量子协商
                                  </Label>
                                  <div className='text-muted-foreground text-[11px]'>
                                    在 tls.curve_preferences 中写入
                                    X25519MLKEM768
                                  </div>
                                </div>
                                <Switch
                                  id='sb-mlkem768'
                                  checked={mlkemEnabled}
                                  onCheckedChange={(checked) =>
                                    updateConfig((draft) => {
                                      const nextTls = {
                                        ...(draft.tls ?? { enabled: true }),
                                      }
                                      const existing = Array.isArray(
                                        nextTls.curve_preferences
                                      )
                                        ? nextTls.curve_preferences.filter(
                                            (c) =>
                                              c.toLowerCase() !==
                                              MLKEM_CURVE.toLowerCase()
                                          )
                                        : []
                                      if (checked) {
                                        nextTls.curve_preferences = [
                                          ...existing,
                                          MLKEM_CURVE,
                                        ]
                                      } else if (existing.length > 0) {
                                        nextTls.curve_preferences = existing
                                      } else {
                                        delete nextTls.curve_preferences
                                      }
                                      return { ...draft, tls: nextTls }
                                    })
                                  }
                                />
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Transport Section */}
              {supportsTransport && (
                <div className='bg-muted/30 border-border space-y-3 rounded-xl border p-3.5'>
                  <div className='text-xs font-semibold'>
                    传输层 (Transport)
                  </div>
                  <div className='space-y-1.5'>
                    <Label htmlFor='sb-transport-type' className='text-xs'>
                      传输协议
                    </Label>
                    <Select
                      value={transportType}
                      onValueChange={(value) =>
                        updateConfig((draft) => {
                          const next = { ...draft }
                          if (value === 'none') {
                            delete next.transport
                          } else {
                            next.transport = {
                              ...(draft.transport ?? {}),
                              type: value,
                            }
                          }
                          return next
                        })
                      }
                    >
                      <SelectTrigger
                        id='sb-transport-type'
                        className='font-mono text-xs'
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TRANSPORT_TYPES.map((t) => (
                          <SelectItem
                            key={t.value}
                            value={t.value}
                            className='text-xs'
                          >
                            {t.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  {transportType === 'grpc' && (
                    <div className='space-y-1.5'>
                      <Label htmlFor='sb-grpc-service' className='text-xs'>
                        Service Name
                      </Label>
                      <Input
                        id='sb-grpc-service'
                        className='font-mono text-xs'
                        value={config.transport?.service_name ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => ({
                            ...draft,
                            transport: {
                              ...(draft.transport ?? { type: 'grpc' }),
                              service_name: e.target.value,
                            },
                          }))
                        }
                      />
                    </div>
                  )}

                  {(transportType === 'ws' ||
                    transportType === 'http' ||
                    transportType === 'httpupgrade') && (
                    <>
                      <div className='grid grid-cols-2 gap-3'>
                        <div className='space-y-1.5'>
                          <Label
                            htmlFor='sb-transport-path'
                            className='text-xs'
                          >
                            路径 (path)
                          </Label>
                          <Input
                            id='sb-transport-path'
                            className='font-mono text-xs'
                            value={config.transport?.path ?? ''}
                            placeholder='/'
                            onChange={(e) =>
                              updateConfig((draft) => ({
                                ...draft,
                                transport: {
                                  ...(draft.transport ?? {
                                    type: transportType,
                                  }),
                                  path: e.target.value,
                                },
                              }))
                            }
                          />
                        </div>
                        <div className='space-y-1.5'>
                          <Label
                            htmlFor='sb-transport-host'
                            className='text-xs'
                          >
                            主机 (host)
                          </Label>
                          <Input
                            id='sb-transport-host'
                            className='font-mono text-xs'
                            placeholder={
                              transportType === 'http'
                                ? 'a.example.com, b.example.com'
                                : 'cdn.example.com'
                            }
                            value={
                              activeRawEdits['sb-transport-host'] ??
                              transportHostValue
                            }
                            onChange={(e) => {
                              const raw = e.target.value
                              setRawFieldEdit('sb-transport-host', raw)
                              updateConfig((draft) => {
                                const nextTransport = {
                                  ...(draft.transport ?? {
                                    type: transportType,
                                  }),
                                }
                                if (transportType === 'http') {
                                  const hosts = parseCommaSeparatedList(raw)
                                  if (hosts.length > 0) {
                                    nextTransport.host = hosts
                                  } else {
                                    delete nextTransport.host
                                  }
                                } else {
                                  if (raw.trim()) {
                                    nextTransport.host = raw.trim()
                                  } else {
                                    delete nextTransport.host
                                  }
                                }
                                return { ...draft, transport: nextTransport }
                              })
                            }}
                            onBlur={() =>
                              clearRawFieldEdit('sb-transport-host')
                            }
                          />
                        </div>
                      </div>

                      {/* Key-value headers */}
                      <div className='space-y-2'>
                        <div className='flex items-center justify-between'>
                          <Label className='text-xs'>请求头 (headers)</Label>
                          <Button
                            type='button'
                            variant='outline'
                            size='sm'
                            className='h-6 gap-1 px-2 text-xs'
                            onClick={handleAddHeader}
                          >
                            <Plus className='size-3' />
                            <span>添加 Header</span>
                          </Button>
                        </div>
                        {transportHeaderEntries.length > 0 && (
                          <div className='space-y-1.5'>
                            {transportHeaderEntries.map(([key, val], idx) => (
                              <div
                                key={`${idx}-${key}`}
                                className='flex items-center gap-1.5'
                              >
                                <Input
                                  aria-label={`Header 名称 ${idx + 1}`}
                                  className='h-8 font-mono text-xs'
                                  placeholder='Host'
                                  value={key}
                                  onChange={(e) =>
                                    updateHeaderEntry(key, e.target.value, val)
                                  }
                                />
                                <Input
                                  aria-label={`Header 值 ${idx + 1}`}
                                  className='h-8 font-mono text-xs'
                                  placeholder='cdn.example.com'
                                  value={val}
                                  onChange={(e) =>
                                    updateHeaderEntry(key, key, e.target.value)
                                  }
                                />
                                <Button
                                  type='button'
                                  variant='ghost'
                                  size='icon'
                                  className='text-destructive hover:text-destructive h-8 w-8 shrink-0'
                                  aria-label={`删除 Header ${key}`}
                                  onClick={() => handleRemoveHeader(key)}
                                >
                                  <Trash2 className='size-3.5' />
                                </Button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </TabsContent>

            {/* Single Line-Numbered, Syntax-Highlighted JSON Code Editor Tab */}
            <TabsContent
              value='json'
              className='m-0 flex min-h-0 flex-1 flex-col gap-3 overflow-hidden px-5 py-4'
            >
              <div className='flex items-center justify-between gap-2'>
                <Label htmlFor='sb-raw-json' className='text-xs font-medium'>
                  sing-box 1.14 原始 JSON 配置
                </Label>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={!localValidation.valid}
                  onClick={handleFormatJson}
                  className='h-7 gap-1 px-2 text-xs'
                >
                  <Wand2 className='size-3.5' />
                  <span>格式化</span>
                </Button>
              </div>

              <JsonCodeEditor
                id='sb-raw-json'
                value={jsonText}
                onChange={setJsonText}
                hasError={
                  !localValidation.valid ||
                  backendValidation.status === 'invalid'
                }
              />
            </TabsContent>
          </Tabs>

          {/* Sticky Footer */}
          <SheetFooter className='border-border bg-background flex-row items-center justify-end gap-2.5 border-t px-5 py-3.5'>
            {isDirty && (
              <span className='text-muted-foreground mr-auto text-xs'>
                有未保存更改
              </span>
            )}
            <Button type='button' variant='outline' onClick={requestClose}>
              取消
            </Button>
            <Button
              type='button'
              disabled={!isValidationReady || isSaving}
              onClick={handleSaveClick}
            >
              {isSaving ? (
                <>
                  <Loader2 className='mr-1.5 size-4 animate-spin' />
                  {mode === 'create' ? '创建中...' : '保存中...'}
                </>
              ) : mode === 'create' ? (
                '创建节点'
              ) : (
                '保存配置'
              )}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
      <UnsavedChangesAlertDialog
        open={confirmDiscardOpen}
        onCancel={handleCancelDiscard}
        onDiscard={handleConfirmDiscard}
      />
    </>
  )
}
