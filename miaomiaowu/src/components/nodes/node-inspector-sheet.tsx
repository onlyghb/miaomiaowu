import { useCallback, useMemo, useState } from 'react'
import { BRAND_SLUG } from '@/config/brand'
import {
  AlertCircle,
  CheckCircle2,
  Code2,
  Copy,
  Link2,
  Loader2,
  QrCode,
  SlidersHorizontal,
  Wand2,
  Zap,
} from 'lucide-react'
import { tokenizeJson, type JsonTokenType } from '@/lib/json-highlight'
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
import { Textarea } from '@/components/ui/textarea'
import { UnsavedChangesAlertDialog } from '@/components/subscription/unsaved-changes-alert-dialog'
import { Twemoji } from '@/components/twemoji'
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
  inferResourceKind,
  parseNodeSingboxConfig,
  reorderSingboxConfig,
  validateSingboxJson,
  type SingboxNodeConfig,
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

interface NodeInspectorSheetProps {
  node: TempNode | null
  open: boolean
  onOpenChange: (open: boolean) => void
  isSaving: boolean
  tcpingResult?: TcpingResult
  onSave: (payload: {
    node: TempNode
    singboxConfig: string
    resourceKind: 'outbound' | 'endpoint'
  }) => void
  onTcping: (node: TempNode) => void
  onCopyUri: (dbNode: ParsedNode) => void
  onShowQrCode: (dbNode: ParsedNode) => void
  onOpenTempSub: (dbId: number) => void
}

function getTokenColorClass(type: JsonTokenType): string {
  switch (type) {
    case 'key':
      return 'text-sky-600 dark:text-sky-400'
    case 'string':
      return 'text-emerald-600 dark:text-emerald-400'
    case 'number':
      return 'text-amber-600 dark:text-amber-400'
    case 'boolean':
      return 'text-purple-600 dark:text-purple-400'
    case 'null':
      return 'text-rose-500 dark:text-rose-400'
    default:
      return 'text-muted-foreground'
  }
}

function getInitialInspectorState(node: TempNode | null): {
  jsonText: string
  resourceKind: 'outbound' | 'endpoint'
} {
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

export function NodeInspectorSheet({
  node,
  open,
  onOpenChange,
  isSaving,
  tcpingResult,
  onSave,
  onTcping,
  onCopyUri,
  onShowQrCode,
  onOpenTempSub,
}: NodeInspectorSheetProps) {
  const [activeTab, setActiveTab] = useState<'form' | 'json'>('form')
  const initialState = useMemo(() => getInitialInspectorState(node), [node])
  const [draft, setDraft] = useState<InspectorDraft | null>(null)
  const [rawFieldEdits, setRawFieldEdits] = useState<{
    node: TempNode | null
    values: Record<string, string>
  }>({ node: null, values: {} })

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

  const validation = useMemo(() => validateSingboxJson(jsonText), [jsonText])
  const config: SingboxNodeConfig = validation.parsed ?? {}

  const updateConfig = (
    updater: (draft: SingboxNodeConfig) => SingboxNodeConfig
  ) => {
    const base: SingboxNodeConfig = validation.parsed
      ? structuredClone(validation.parsed)
      : {}
    const next = reorderSingboxConfig(updater(base))
    setJsonText(JSON.stringify(next, null, 2))
  }

  const handleFormatJson = () => {
    if (!validation.valid || !validation.parsed) return
    setJsonText(
      JSON.stringify(reorderSingboxConfig(validation.parsed), null, 2)
    )
  }

  const handleSaveClick = () => {
    if (!node || !validation.valid || !validation.parsed) return
    const normalized = JSON.stringify(reorderSingboxConfig(validation.parsed))
    onSave({
      node,
      singboxConfig: normalized,
      resourceKind,
    })
  }

  const highlightedTokens = useMemo(() => tokenizeJson(jsonText), [jsonText])

  if (!node) return null

  const protocol = (config.type || node.parsed?.type || '').toLowerCase()
  const isWireguard = protocol === 'wireguard'
  const isTailscale = protocol === 'tailscale'
  const isSnell = protocol === 'snell'
  const firstPeer = Array.isArray(config.peers) ? config.peers[0] : undefined
  const tlsEnabled = Boolean(config.tls?.enabled)
  const realityEnabled = Boolean(config.tls?.reality?.enabled)
  const utlsFingerprint = config.tls?.utls?.enabled
    ? config.tls?.utls?.fingerprint || 'chrome'
    : 'none'
  const transportType = config.transport?.type || 'none'
  const supportsTransport = ['vless', 'vmess', 'trojan'].includes(protocol)
  const snellObfsMode = config.obfs_mode || 'none'

  return (
    <>
      <Sheet open={open} onOpenChange={handleOpenChange}>
        <SheetContent
          side='right'
          className='flex w-full flex-col gap-0 p-0 sm:max-w-[480px]'
        >
          {/* Header */}
          <SheetHeader className='border-border border-b px-5 py-4 pr-12 text-left'>
            <div className='flex items-start justify-between gap-2'>
              <div className='min-w-0 space-y-1'>
                <SheetTitle className='flex items-center gap-2 text-base'>
                  <span className='truncate'>
                    <Twemoji>{node.name || '未命名节点'}</Twemoji>
                  </span>
                </SheetTitle>
                <div className='flex flex-wrap items-center gap-1.5'>
                  <NodeProtocolBadge
                    node={node}
                    protocolOverride={protocol || undefined}
                  />
                  <Badge
                    variant='outline'
                    className='font-mono text-[10px] uppercase'
                  >
                    {resourceKind}
                  </Badge>
                  {tcpingResult?.loading ? (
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
                  ) : null}
                </div>
              </div>

              {/* Quick Icon Actions with full aria-label & title */}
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
            </div>
            <SheetDescription className='sr-only'>
              编辑 sing-box 1.14 节点配置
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

            {/* Structured sing-box 1.14 Form Tab */}
            <TabsContent
              value='form'
              className='m-0 flex-1 space-y-4 overflow-y-auto px-5 py-4'
            >
              {!validation.valid && (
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
                      updateConfig((draft) => ({ ...draft, type: value }))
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
                  <div className='grid grid-cols-3 gap-3'>
                    <div className='col-span-2 space-y-1.5'>
                      <Label htmlFor='wg-peer-addr' className='text-xs'>
                        对端服务器 (peer.address)
                      </Label>
                      <Input
                        id='wg-peer-addr'
                        className='font-mono text-xs'
                        value={firstPeer?.address ?? config.server ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const peers = Array.isArray(draft.peers)
                              ? [...draft.peers]
                              : [{}]
                            peers[0] = { ...peers[0], address: e.target.value }
                            return { ...draft, peers }
                          })
                        }
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='wg-peer-port' className='text-xs'>
                        端口
                      </Label>
                      <Input
                        id='wg-peer-port'
                        type='number'
                        className='font-mono text-xs tabular-nums'
                        value={firstPeer?.port ?? config.server_port ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const peers = Array.isArray(draft.peers)
                              ? [...draft.peers]
                              : [{}]
                            peers[0] = {
                              ...peers[0],
                              port: Number(e.target.value) || 0,
                            }
                            return { ...draft, peers }
                          })
                        }
                      />
                    </div>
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
                  <div className='space-y-1.5'>
                    <Label htmlFor='wg-peer-pubkey' className='text-xs'>
                      对端公钥 (peer.public_key)
                    </Label>
                    <Input
                      id='wg-peer-pubkey'
                      className='font-mono text-xs'
                      value={firstPeer?.public_key ?? ''}
                      onChange={(e) =>
                        updateConfig((draft) => {
                          const peers = Array.isArray(draft.peers)
                            ? [...draft.peers]
                            : [{}]
                          peers[0] = { ...peers[0], public_key: e.target.value }
                          return { ...draft, peers }
                        })
                      }
                    />
                  </div>
                  <div className='space-y-1.5'>
                    <Label htmlFor='wg-peer-allowed-ips' className='text-xs'>
                      允许网段 (peer.allowed_ips)
                    </Label>
                    <Input
                      id='wg-peer-allowed-ips'
                      className='font-mono text-xs'
                      placeholder='0.0.0.0/0, ::/0'
                      value={
                        activeRawEdits['wg-peer-allowed-ips'] ??
                        (Array.isArray(firstPeer?.allowed_ips)
                          ? firstPeer.allowed_ips.join(', ')
                          : '')
                      }
                      onChange={(e) => {
                        const raw = e.target.value
                        setRawFieldEdit('wg-peer-allowed-ips', raw)
                        const items = parseCommaSeparatedList(raw)
                        updateConfig((draft) => {
                          const peers = Array.isArray(draft.peers)
                            ? [...draft.peers]
                            : [{}]
                          const nextPeer = { ...peers[0] }
                          if (items.length > 0) {
                            nextPeer.allowed_ips = items
                          } else {
                            delete nextPeer.allowed_ips
                          }
                          peers[0] = nextPeer
                          return { ...draft, peers }
                        })
                      }}
                      onBlur={() => clearRawFieldEdit('wg-peer-allowed-ips')}
                    />
                  </div>
                  <div className='grid grid-cols-2 gap-3'>
                    <div className='space-y-1.5'>
                      <Label htmlFor='wg-peer-psk' className='text-xs'>
                        预共享密钥 (peer.pre_shared_key)
                      </Label>
                      <Input
                        id='wg-peer-psk'
                        className='font-mono text-xs'
                        placeholder='可选'
                        value={firstPeer?.pre_shared_key ?? ''}
                        onChange={(e) =>
                          updateConfig((draft) => {
                            const peers = Array.isArray(draft.peers)
                              ? [...draft.peers]
                              : [{}]
                            const nextPeer = { ...peers[0] }
                            if (e.target.value.trim()) {
                              nextPeer.pre_shared_key = e.target.value.trim()
                            } else {
                              delete nextPeer.pre_shared_key
                            }
                            peers[0] = nextPeer
                            return { ...draft, peers }
                          })
                        }
                      />
                    </div>
                    <div className='space-y-1.5'>
                      <Label htmlFor='wg-peer-reserved' className='text-xs'>
                        保留字节 (peer.reserved)
                      </Label>
                      <Input
                        id='wg-peer-reserved'
                        className='font-mono text-xs'
                        placeholder='0, 0, 0'
                        value={
                          activeRawEdits['wg-peer-reserved'] ??
                          (Array.isArray(firstPeer?.reserved)
                            ? firstPeer.reserved.join(', ')
                            : '')
                        }
                        onChange={(e) => {
                          const raw = e.target.value
                          setRawFieldEdit('wg-peer-reserved', raw)
                          const bytes = parseWireGuardReserved(raw)
                          updateConfig((draft) => {
                            const peers = Array.isArray(draft.peers)
                              ? [...draft.peers]
                              : [{}]
                            const nextPeer = { ...peers[0] }
                            if (bytes.length > 0) {
                              nextPeer.reserved = bytes
                            } else {
                              delete nextPeer.reserved
                            }
                            peers[0] = nextPeer
                            return { ...draft, peers }
                          })
                        }}
                        onBlur={() => clearRawFieldEdit('wg-peer-reserved')}
                      />
                    </div>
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
              {(protocol === 'vless' ||
                protocol === 'vmess' ||
                protocol === 'tuic') && (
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

              {(protocol === 'trojan' ||
                protocol === 'hysteria2' ||
                protocol === 'tuic' ||
                protocol === 'anytls' ||
                protocol === 'shadowsocks' ||
                protocol === 'socks' ||
                protocol === 'http') && (
                <div className='space-y-1.5'>
                  <Label htmlFor='sb-password' className='text-xs'>
                    密码 (password)
                  </Label>
                  <Input
                    id='sb-password'
                    className='font-mono text-xs'
                    value={config.password ?? ''}
                    onChange={(e) =>
                      updateConfig((draft) => ({
                        ...draft,
                        password: e.target.value,
                      }))
                    }
                  />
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
                    <div className='space-y-1.5'>
                      <Label htmlFor='sb-transport-path' className='text-xs'>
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
                              ...(draft.transport ?? { type: transportType }),
                              path: e.target.value,
                            },
                          }))
                        }
                      />
                    </div>
                  )}
                </div>
              )}
            </TabsContent>

            {/* Syntax-Highlighted JSON Editor Tab */}
            <TabsContent
              value='json'
              className='m-0 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4'
            >
              <div className='flex items-center justify-between gap-2'>
                <div className='flex items-center gap-1.5 text-xs'>
                  {validation.valid ? (
                    <>
                      <CheckCircle2 className='size-4 text-emerald-500' />
                      <span className='text-emerald-600 dark:text-emerald-400'>
                        sing-box JSON 有效
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className='text-destructive size-4' />
                      <span className='text-destructive truncate'>
                        {validation.error}
                      </span>
                    </>
                  )}
                </div>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={!validation.valid}
                  onClick={handleFormatJson}
                  className='h-7 gap-1 px-2 text-xs'
                >
                  <Wand2 className='size-3.5' />
                  <span>格式化</span>
                </Button>
              </div>

              <div className='space-y-1.5'>
                <Label htmlFor='sb-raw-json' className='text-xs'>
                  编辑 JSON 配置
                </Label>
                <Textarea
                  id='sb-raw-json'
                  value={jsonText}
                  onChange={(e) => setJsonText(e.target.value)}
                  spellCheck={false}
                  className={cn(
                    'min-h-[240px] font-mono text-xs leading-relaxed',
                    !validation.valid &&
                      'border-destructive focus-visible:ring-destructive'
                  )}
                />
              </div>

              {/* Syntax-highlighted read-only preview */}
              <div className='space-y-1.5'>
                <div className='text-muted-foreground text-xs font-medium'>
                  语法高亮预览
                </div>
                <pre className='bg-muted/40 border-border max-h-[220px] overflow-auto rounded-lg border p-3 font-mono text-xs leading-relaxed'>
                  <code>
                    {highlightedTokens.map((tok, index) => (
                      <span
                        key={index}
                        className={getTokenColorClass(tok.type)}
                      >
                        {tok.value}
                      </span>
                    ))}
                  </code>
                </pre>
              </div>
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
              disabled={!validation.valid || isSaving}
              onClick={handleSaveClick}
            >
              {isSaving ? (
                <>
                  <Loader2 className='mr-1.5 size-4 animate-spin' />
                  保存中...
                </>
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
