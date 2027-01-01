import { useMemo, useState } from 'react'
import { BRAND_SLUG } from '@/config/brand'
import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Filter,
  Globe,
  GripVertical,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  ROUTE_MATCHER_OPTIONS,
  type RouteMatcherKey,
  VALID_STUDIO_OUTBOUND_TYPES,
  addRouteRuleMatcherValue,
  collectTemplateTags,
  getDeprecatedOutboundHint,
  getRouteRuleMatcherChips,
  isDeprecatedOutboundType,
  removeRouteRuleMatcherValue,
  reorderList,
} from './singbox-studio-helpers'
import {
  type SingboxDNS,
  type SingboxDNSRule,
  type SingboxDNSServer,
  type SingboxEndpoint,
  type SingboxFilterRule,
  type SingboxHTTPClient,
  type SingboxOutbound,
  type SingboxRoute,
  type SingboxRouteRule,
  type SingboxRuleSet,
  type SingboxTemplateDoc,
  type SingboxWireGuardPeer,
  type StudioSection,
  toStringArray,
} from './singbox-template-types'
import { TagCombobox } from './tag-combobox'

interface SectionProps {
  doc: SingboxTemplateDoc
  onChange: (updater: (prev: SingboxTemplateDoc) => SingboxTemplateDoc) => void
  onNavigateSection: (section: StudioSection) => void
}

/* -------------------------------------------------------------------------- */
/* 1. Outbounds Section (出站分组)                                              */
/* -------------------------------------------------------------------------- */

export function OutboundsSection({
  doc,
  onChange,
  onNavigateSection,
}: SectionProps) {
  const outbounds = Array.isArray(doc.outbounds) ? doc.outbounds : []
  const ruleSets = Array.isArray(doc.route?.rule_set) ? doc.route.rule_set : []
  const remoteRuleSetTags = ruleSets
    .filter((rs) => rs.type === 'remote' && rs.tag)
    .map((rs) => rs.tag as string)
  const hasDeprecatedDownloadDetour = ruleSets.some(
    (rs) => 'download_detour' in rs && rs.download_detour !== undefined
  )
  const defaultHttpClient =
    doc.route?.default_http_client ||
    doc.http_clients?.[0]?.tag ||
    'default_http_client'

  const [addingMemberIndex, setAddingMemberIndex] = useState<number | null>(
    null
  )
  const [newMemberValue, setNewMemberValue] = useState('')

  const updateOutbound = (
    idx: number,
    updater: (ob: SingboxOutbound) => SingboxOutbound
  ) => {
    onChange((prev) => {
      const list = Array.isArray(prev.outbounds) ? [...prev.outbounds] : []
      list[idx] = updater(list[idx])
      return { ...prev, outbounds: list }
    })
  }

  const removeOutbound = (idx: number) => {
    onChange((prev) => {
      const list = Array.isArray(prev.outbounds) ? [...prev.outbounds] : []
      list.splice(idx, 1)
      return { ...prev, outbounds: list }
    })
  }

  const addOutbound = () => {
    onChange((prev) => {
      const list = Array.isArray(prev.outbounds) ? [...prev.outbounds] : []
      const suffix = list.length + 1
      list.push({
        type: 'selector',
        tag: `自定义分组-${suffix}`,
        outbounds: ['{all}'],
      })
      return { ...prev, outbounds: list }
    })
  }

  const migrateDownloadDetour = () => {
    onChange((prev) => {
      const existingClients = Array.isArray(prev.http_clients)
        ? [...prev.http_clients]
        : []
      let clientTag =
        prev.route?.default_http_client || existingClients[0]?.tag || ''
      if (!clientTag) {
        clientTag = 'default_http_client'
        const directTag =
          prev.outbounds?.find((o) => o.type === 'direct')?.tag || '🎯 直连'
        existingClients.push({ tag: clientTag, detour: directTag })
      }
      const nextRuleSets = (prev.route?.rule_set ?? []).map((rs) => {
        const cloned = { ...rs }
        delete cloned.download_detour
        return cloned
      })
      return {
        ...prev,
        http_clients: existingClients,
        route: {
          ...prev.route,
          rule_set: nextRuleSets,
          default_http_client: clientTag,
        },
      }
    })
  }

  return (
    <div className='space-y-4'>
      {outbounds.map((ob, idx) => {
        const isGroup = ob.type === 'selector' || ob.type === 'urltest'
        const isDeprecated = isDeprecatedOutboundType(ob.type)
        const deprecatedHint = getDeprecatedOutboundHint(ob.type)
        const isValidPickerType = (
          VALID_STUDIO_OUTBOUND_TYPES as readonly string[]
        ).includes(ob.type)
        const members = Array.isArray(ob.outbounds) ? ob.outbounds : []
        const filters = Array.isArray(ob.filter) ? ob.filter : []

        return (
          <div
            key={`${ob.tag}-${idx}`}
            className={`bg-card space-y-3 rounded-xl border p-4 shadow-xs ${
              isDeprecated ? 'border-amber-500/50 bg-amber-500/5' : ''
            }`}
          >
            {/* Card Header */}
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex min-w-0 flex-1 flex-wrap items-center gap-2'>
                <Input
                  value={ob.tag ?? ''}
                  onChange={(e) =>
                    updateOutbound(idx, (cur) => ({
                      ...cur,
                      tag: e.target.value,
                    }))
                  }
                  className='h-8 max-w-[210px] font-medium'
                  placeholder='分组标签 (tag)'
                />
                <Select
                  value={isValidPickerType ? ob.type : ''}
                  onValueChange={(val) =>
                    updateOutbound(idx, (cur) => {
                      const next: SingboxOutbound = { ...cur, type: val }
                      if (
                        (val === 'selector' || val === 'urltest') &&
                        !Array.isArray(next.outbounds)
                      ) {
                        next.outbounds = ['{all}']
                      }
                      if (val === 'urltest') {
                        next.url =
                          next.url || 'https://www.gstatic.com/generate_204'
                        next.interval = next.interval || '5m'
                        if (next.tolerance === undefined) next.tolerance = 50
                      }
                      return next
                    })
                  }
                >
                  <SelectTrigger className='bg-primary/10 text-primary h-7 w-28 border-none font-mono text-xs'>
                    <SelectValue placeholder={ob.type || 'selector'} />
                  </SelectTrigger>
                  <SelectContent>
                    {VALID_STUDIO_OUTBOUND_TYPES.map((typeOption) => (
                      <SelectItem key={typeOption} value={typeOption}>
                        {typeOption}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {isDeprecated && (
                  <Badge
                    variant='secondary'
                    className='gap-1 bg-amber-500/20 text-[11px] text-amber-800 dark:text-amber-200'
                  >
                    <AlertTriangle className='size-3' />
                    已弃用 (1.14)
                  </Badge>
                )}
              </div>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='text-muted-foreground hover:text-destructive size-7'
                title='删除出站'
                onClick={() => removeOutbound(idx)}
              >
                <Trash2 className='size-4' />
              </Button>
            </div>

            {isDeprecated && deprecatedHint && (
              <div className='flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200'>
                <div className='flex min-w-0 flex-1 items-start gap-2'>
                  <AlertTriangle className='mt-0.5 size-3.5 shrink-0 text-amber-600 dark:text-amber-400' />
                  <p className='leading-snug'>{deprecatedHint}</p>
                </div>
                <div className='flex shrink-0 items-center gap-1.5'>
                  <Button
                    type='button'
                    size='sm'
                    variant='outline'
                    className='h-6 px-2 text-[11px]'
                    onClick={() => onNavigateSection('route')}
                  >
                    前往路由规则
                    <ArrowRight className='ml-1 size-3' />
                  </Button>
                </div>
              </div>
            )}

            {/* Selector / Urltest Members */}
            {isGroup && (
              <div className='space-y-2'>
                <div className='text-muted-foreground text-xs font-medium'>
                  出站成员 (outbounds)
                </div>
                <div className='flex flex-wrap items-center gap-1.5'>
                  {members.map((member, mIdx) => (
                    <span
                      key={`${member}-${mIdx}`}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs ${
                        member.startsWith('{') && member.endsWith('}')
                          ? 'bg-secondary text-secondary-foreground font-mono'
                          : 'bg-primary/10 text-foreground border-primary/20'
                      }`}
                    >
                      {member}
                      <button
                        type='button'
                        className='text-muted-foreground hover:text-destructive ml-0.5'
                        onClick={() =>
                          updateOutbound(idx, (cur) => ({
                            ...cur,
                            outbounds: (cur.outbounds ?? []).filter(
                              (_, i) => i !== mIdx
                            ),
                          }))
                        }
                      >
                        <X className='size-3' />
                      </button>
                    </span>
                  ))}

                  {addingMemberIndex === idx ? (
                    <form
                      className='inline-flex items-center gap-1'
                      onSubmit={(e) => {
                        e.preventDefault()
                        const val = newMemberValue.trim()
                        if (!val) return
                        updateOutbound(idx, (cur) => ({
                          ...cur,
                          outbounds: [...(cur.outbounds ?? []), val],
                        }))
                        setNewMemberValue('')
                        setAddingMemberIndex(null)
                      }}
                    >
                      <Input
                        value={newMemberValue}
                        onChange={(e) => setNewMemberValue(e.target.value)}
                        placeholder='{all} 或分组名'
                        className='h-7 w-32 text-xs'
                        autoFocus
                      />
                      <Button
                        type='submit'
                        size='sm'
                        className='h-7 px-2 text-xs'
                      >
                        添加
                      </Button>
                      <Button
                        type='button'
                        variant='ghost'
                        size='sm'
                        className='h-7 px-1.5 text-xs'
                        onClick={() => {
                          setAddingMemberIndex(null)
                          setNewMemberValue('')
                        }}
                      >
                        取消
                      </Button>
                    </form>
                  ) : (
                    <button
                      type='button'
                      onClick={() => {
                        setAddingMemberIndex(idx)
                        setNewMemberValue('')
                      }}
                      className='text-muted-foreground hover:text-foreground hover:border-foreground/40 inline-flex items-center gap-1 rounded-md border border-dashed px-2 py-0.5 text-xs transition-colors'
                    >
                      <Plus className='size-3' />
                      添加成员
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Urltest Parameters Grid */}
            {ob.type === 'urltest' && (
              <div className='grid grid-cols-12 gap-2.5'>
                <div className='col-span-12 sm:col-span-6'>
                  <Label className='text-muted-foreground mb-1 block text-[11px]'>
                    测速 URL
                  </Label>
                  <Input
                    value={ob.url ?? ''}
                    onChange={(e) =>
                      updateOutbound(idx, (cur) => ({
                        ...cur,
                        url: e.target.value,
                      }))
                    }
                    className='h-8 font-mono text-xs'
                    placeholder='https://www.gstatic.com/generate_204'
                  />
                </div>
                <div className='col-span-6 sm:col-span-3'>
                  <Label className='text-muted-foreground mb-1 block text-[11px]'>
                    间隔 (interval)
                  </Label>
                  <Input
                    value={ob.interval ?? ''}
                    onChange={(e) =>
                      updateOutbound(idx, (cur) => ({
                        ...cur,
                        interval: e.target.value,
                      }))
                    }
                    className='h-8 font-mono text-xs'
                    placeholder='5m'
                  />
                </div>
                <div className='col-span-6 sm:col-span-3'>
                  <Label className='text-muted-foreground mb-1 block text-[11px]'>
                    容差 (tolerance)
                  </Label>
                  <Input
                    type='number'
                    value={ob.tolerance ?? ''}
                    onChange={(e) => {
                      const parsed = Number(e.target.value)
                      updateOutbound(idx, (cur) => {
                        const next = { ...cur }
                        if (e.target.value === '' || Number.isNaN(parsed)) {
                          delete next.tolerance
                        } else {
                          next.tolerance = parsed
                        }
                        return next
                      })
                    }}
                    className='h-8 font-mono text-xs'
                    placeholder='50'
                  />
                </div>
              </div>
            )}

            {/* Selector Default & Filter Rules Row */}
            {isGroup && (
              <div className='space-y-2 border-t pt-2.5'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <div className='text-muted-foreground flex items-center gap-1.5 text-xs'>
                    <Filter className='size-3.5' />
                    <span>节点过滤规则</span>
                    <Button
                      type='button'
                      variant='ghost'
                      size='sm'
                      className='h-6 px-1.5 text-[11px]'
                      onClick={() =>
                        updateOutbound(idx, (cur) => ({
                          ...cur,
                          filter: [
                            ...(cur.filter ?? []),
                            { action: 'exclude', keywords: ['过期|剩余|官网'] },
                          ],
                        }))
                      }
                    >
                      <Plus className='mr-0.5 size-3' />
                      添加过滤
                    </Button>
                  </div>

                  {ob.type === 'selector' && (
                    <div className='flex items-center gap-1.5'>
                      <span className='text-muted-foreground text-xs'>
                        默认:
                      </span>
                      <Input
                        value={ob.default ?? ''}
                        onChange={(e) =>
                          updateOutbound(idx, (cur) => {
                            const next = { ...cur }
                            if (e.target.value) {
                              next.default = e.target.value
                            } else {
                              delete next.default
                            }
                            return next
                          })
                        }
                        placeholder='可选默认出站'
                        className='h-7 w-32 text-xs'
                      />
                    </div>
                  )}
                </div>

                {filters.length > 0 && (
                  <div className='space-y-1.5'>
                    {filters.map((f: SingboxFilterRule, fIdx: number) => (
                      <div
                        key={fIdx}
                        className='flex items-center gap-1.5 text-xs'
                      >
                        <Select
                          value={f.action || 'include'}
                          onValueChange={(val) =>
                            updateOutbound(idx, (cur) => {
                              const nextFilters = [...(cur.filter ?? [])]
                              nextFilters[fIdx] = {
                                ...nextFilters[fIdx],
                                action: val,
                              }
                              return { ...cur, filter: nextFilters }
                            })
                          }
                        >
                          <SelectTrigger className='h-7 w-28 font-mono text-xs'>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value='include'>include</SelectItem>
                            <SelectItem value='exclude'>exclude</SelectItem>
                          </SelectContent>
                        </Select>
                        <Input
                          value={toStringArray(f.keywords).join('|')}
                          onChange={(e) =>
                            updateOutbound(idx, (cur) => {
                              const nextFilters = [...(cur.filter ?? [])]
                              nextFilters[fIdx] = {
                                ...nextFilters[fIdx],
                                keywords: e.target.value
                                  ? [e.target.value]
                                  : [],
                              }
                              return { ...cur, filter: nextFilters }
                            })
                          }
                          className='h-7 flex-1 font-mono text-xs'
                          placeholder='正则关键词，如 HK|香港'
                        />
                        <Button
                          type='button'
                          variant='ghost'
                          size='icon'
                          className='size-7'
                          onClick={() =>
                            updateOutbound(idx, (cur) => {
                              const nextFilters = (cur.filter ?? []).filter(
                                (_, i) => i !== fIdx
                              )
                              const next = { ...cur }
                              if (nextFilters.length > 0) {
                                next.filter = nextFilters
                              } else {
                                delete next.filter
                              }
                              return next
                            })
                          }
                        >
                          <X className='size-3.5' />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )
      })}

      {/* HTTP Clients Migration / Status Banner */}
      <div
        className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border p-4 ${
          hasDeprecatedDownloadDetour
            ? 'border-amber-500/40 bg-amber-500/10'
            : 'bg-primary/5 border-primary/20'
        }`}
      >
        <div className='flex min-w-0 flex-1 items-start gap-3'>
          <div className='bg-card mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border'>
            {hasDeprecatedDownloadDetour ? (
              <AlertTriangle className='size-4 text-amber-600' />
            ) : (
              <Globe className='text-primary size-4' />
            )}
          </div>
          <div className='min-w-0 space-y-1'>
            <div className='text-sm font-semibold'>
              HTTP 客户端 · {defaultHttpClient}
            </div>
            {hasDeprecatedDownloadDetour ? (
              <p className='text-muted-foreground text-xs leading-relaxed'>
                检测到远程规则集仍在使用 sing-box 1.14 已弃用的{' '}
                <code className='bg-card rounded border px-1 py-0.5 font-mono'>
                  download_detour
                </code>
                ，点击右侧按钮可一键迁移到{' '}
                <code className='text-primary font-mono'>http_clients</code> 与{' '}
                <code className='text-primary font-mono'>
                  route.default_http_client
                </code>
                。
              </p>
            ) : (
              <p className='text-muted-foreground text-xs leading-relaxed'>
                {remoteRuleSetTags.length > 0 ? (
                  <>
                    远程规则集{' '}
                    {remoteRuleSetTags.slice(0, 3).map((tag, i) => (
                      <span key={tag}>
                        {i > 0 && '、'}
                        <code className='bg-card text-foreground rounded border px-1 py-0.5 font-mono'>
                          {tag}
                        </code>
                      </span>
                    ))}{' '}
                    已通过{' '}
                    <code className='text-primary font-mono'>http_clients</code>{' '}
                    下载，替代已弃用的{' '}
                    <code className='font-mono line-through opacity-75'>
                      download_detour
                    </code>
                    。
                  </>
                ) : (
                  <>
                    已启用 sing-box 1.14{' '}
                    <code className='text-primary font-mono'>http_clients</code>{' '}
                    架构，替代已弃用的{' '}
                    <code className='font-mono line-through opacity-75'>
                      download_detour
                    </code>
                    。
                  </>
                )}
              </p>
            )}
          </div>
        </div>
        <div className='flex shrink-0 items-center gap-2'>
          {hasDeprecatedDownloadDetour && (
            <Button
              type='button'
              size='sm'
              variant='default'
              className='h-8 text-xs'
              onClick={migrateDownloadDetour}
            >
              一键迁移
            </Button>
          )}
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-8 text-xs'
            onClick={() => onNavigateSection('http_clients')}
          >
            配置
            <ArrowRight className='ml-1 size-3.5' />
          </Button>
        </div>
      </div>

      <Button
        type='button'
        variant='outline'
        className='w-full border-dashed'
        onClick={addOutbound}
      >
        <Plus className='mr-1.5 size-4' />
        添加出站分组
      </Button>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* 2. Endpoints Section (端点)                                                 */
/* -------------------------------------------------------------------------- */

export function EndpointsSection({ doc, onChange }: SectionProps) {
  const endpoints = Array.isArray(doc.endpoints) ? doc.endpoints : []

  const updateEndpoint = (
    idx: number,
    updater: (ep: SingboxEndpoint) => SingboxEndpoint
  ) => {
    onChange((prev) => {
      const list = Array.isArray(prev.endpoints) ? [...prev.endpoints] : []
      list[idx] = updater(list[idx])
      return { ...prev, endpoints: list }
    })
  }

  const updateEndpointOptionalString = (
    idx: number,
    key: keyof SingboxEndpoint,
    value: string
  ) => {
    updateEndpoint(idx, (cur) => {
      const next: SingboxEndpoint = { ...cur }
      if (value === '') {
        delete next[key]
      } else {
        next[key] = value
      }
      return next
    })
  }

  const updateEndpointOptionalInt = (
    idx: number,
    key: keyof SingboxEndpoint,
    raw: string
  ) => {
    updateEndpoint(idx, (cur) => {
      const next: SingboxEndpoint = { ...cur }
      const trimmed = raw.trim()
      if (!trimmed) {
        delete next[key]
      } else {
        const parsed = Number.parseInt(trimmed, 10)
        if (!Number.isNaN(parsed)) {
          next[key] = parsed
        }
      }
      return next
    })
  }

  const updateEndpointOptionalBool = (
    idx: number,
    key: keyof SingboxEndpoint,
    checked: boolean
  ) => {
    updateEndpoint(idx, (cur) => {
      const next: SingboxEndpoint = { ...cur }
      if (checked) {
        next[key] = true
      } else {
        delete next[key]
      }
      return next
    })
  }

  const updatePeer = (
    epIdx: number,
    peerIdx: number,
    updater: (peer: SingboxWireGuardPeer) => SingboxWireGuardPeer
  ) => {
    updateEndpoint(epIdx, (cur) => {
      const peers = Array.isArray(cur.peers) ? [...cur.peers] : []
      peers[peerIdx] = updater(peers[peerIdx] ?? {})
      return { ...cur, peers }
    })
  }

  const addPeer = (epIdx: number) => {
    updateEndpoint(epIdx, (cur) => {
      const peers = Array.isArray(cur.peers) ? [...cur.peers] : []
      peers.push({
        address: '',
        port: 51820,
        public_key: '',
        allowed_ips: ['0.0.0.0/0', '::/0'],
      })
      return { ...cur, peers }
    })
  }

  const removePeer = (epIdx: number, peerIdx: number) => {
    updateEndpoint(epIdx, (cur) => {
      const peers = (Array.isArray(cur.peers) ? cur.peers : []).filter(
        (_, i) => i !== peerIdx
      )
      return { ...cur, peers }
    })
  }

  const switchEndpointType = (idx: number, nextType: string) => {
    updateEndpoint(idx, (cur) => {
      if (cur.type === nextType) return cur
      const next: SingboxEndpoint = { ...cur, type: nextType }
      if (nextType === 'tailscale') {
        delete next.address
        delete next.private_key
        delete next.listen_port
        delete next.mtu
        delete next.peers
      } else if (nextType === 'wireguard') {
        delete next.auth_key
        delete next.control_url
        delete next.hostname
        delete next.state_directory
        delete next.ephemeral
        delete next.exit_node
        delete next.exit_node_allow_lan_access
        if (!next.address) {
          next.address = ['10.0.0.2/32']
        }
      }
      return next
    })
  }

  const addEndpoint = () => {
    onChange((prev) => {
      const list = Array.isArray(prev.endpoints) ? [...prev.endpoints] : []
      list.push({
        type: 'wireguard',
        tag: `wg-ep-${list.length + 1}`,
        address: ['10.0.0.2/32'],
        private_key: '',
        peers: [
          {
            address: '',
            port: 51820,
            public_key: '',
            allowed_ips: ['0.0.0.0/0', '::/0'],
          },
        ],
      })
      return { ...prev, endpoints: list }
    })
  }

  return (
    <div className='space-y-4'>
      {endpoints.length === 0 ? (
        <div className='text-muted-foreground rounded-xl border border-dashed p-6 text-center text-xs leading-relaxed'>
          当前模板未定义静态端点（WireGuard /
          Tailscale）。订阅注入时，节点池中的 WireGuard / Tailscale
          节点会自动写入 <code className='font-mono'>endpoints</code>。
        </div>
      ) : (
        endpoints.map((ep, idx) => {
          const peers = Array.isArray(ep.peers) ? ep.peers : []
          return (
            <div
              key={`${ep.tag}-${idx}`}
              className='bg-card space-y-3.5 rounded-xl border p-4 shadow-xs'
            >
              <div className='flex items-center justify-between gap-2'>
                <div className='flex items-center gap-2'>
                  <Input
                    aria-label='端点标签'
                    value={ep.tag ?? ''}
                    onChange={(e) =>
                      updateEndpoint(idx, (cur) => ({
                        ...cur,
                        tag: e.target.value,
                      }))
                    }
                    className='h-8 w-44 font-mono text-xs'
                    placeholder='endpoint tag'
                  />
                  <Select
                    value={ep.type || 'wireguard'}
                    onValueChange={(val) => switchEndpointType(idx, val)}
                  >
                    <SelectTrigger
                      aria-label='端点类型'
                      className='h-8 w-32 font-mono text-xs'
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value='wireguard'>wireguard</SelectItem>
                      <SelectItem value='tailscale'>tailscale</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  aria-label='删除端点'
                  className='text-muted-foreground hover:text-destructive size-7'
                  onClick={() =>
                    onChange((prev) => ({
                      ...prev,
                      endpoints: (prev.endpoints ?? []).filter(
                        (_, i) => i !== idx
                      ),
                    }))
                  }
                >
                  <Trash2 className='size-4' />
                </Button>
              </div>

              {ep.type === 'wireguard' && (
                <div className='space-y-3'>
                  <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
                    <div>
                      <Label className='text-muted-foreground mb-1 block text-[11px]'>
                        本地地址 (address，逗号分隔)
                      </Label>
                      <Input
                        value={toStringArray(ep.address).join(', ')}
                        onChange={(e) =>
                          updateEndpoint(idx, (cur) => ({
                            ...cur,
                            address: e.target.value
                              .split(',')
                              .map((s) => s.trim())
                              .filter(Boolean),
                          }))
                        }
                        className='h-8 font-mono text-xs'
                        placeholder='10.0.0.2/32'
                      />
                    </div>
                    <div>
                      <Label className='text-muted-foreground mb-1 block text-[11px]'>
                        私钥 (private_key)
                      </Label>
                      <Input
                        value={ep.private_key ?? ''}
                        onChange={(e) =>
                          updateEndpoint(idx, (cur) => ({
                            ...cur,
                            private_key: e.target.value,
                          }))
                        }
                        className='h-8 font-mono text-xs'
                        placeholder='Base64 WireGuard private key'
                      />
                    </div>
                    <div>
                      <Label className='text-muted-foreground mb-1 block text-[11px]'>
                        MTU
                      </Label>
                      <Input
                        type='number'
                        value={ep.mtu ?? ''}
                        onChange={(e) =>
                          updateEndpointOptionalInt(idx, 'mtu', e.target.value)
                        }
                        className='h-8 font-mono text-xs'
                        placeholder='1408 (可选)'
                      />
                    </div>
                    <div>
                      <Label className='text-muted-foreground mb-1 block text-[11px]'>
                        监听端口 (listen_port)
                      </Label>
                      <Input
                        type='number'
                        value={ep.listen_port ?? ''}
                        onChange={(e) =>
                          updateEndpointOptionalInt(
                            idx,
                            'listen_port',
                            e.target.value
                          )
                        }
                        className='h-8 font-mono text-xs'
                        placeholder='可选'
                      />
                    </div>
                  </div>

                  {/* WireGuard Peers Multi-Peer List Editor */}
                  <div className='space-y-2 pt-1'>
                    <div className='flex items-center justify-between'>
                      <span className='text-muted-foreground text-[11px] font-semibold tracking-wide uppercase'>
                        Peers ({peers.length})
                      </span>
                    </div>

                    {peers.map((peer, peerIdx) => (
                      <div
                        key={`peer-${peerIdx}`}
                        className='bg-muted/30 space-y-2.5 rounded-lg border p-3'
                      >
                        <div className='flex items-center justify-between'>
                          <span className='text-muted-foreground font-mono text-[11px] font-medium'>
                            Peer #{peerIdx + 1}
                          </span>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon'
                            aria-label={`删除 Peer ${peerIdx + 1}`}
                            className='text-muted-foreground hover:text-destructive size-6'
                            onClick={() => removePeer(idx, peerIdx)}
                          >
                            <Trash2 className='size-3.5' />
                          </Button>
                        </div>

                        <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-3'>
                          <div className='sm:col-span-2'>
                            <Label className='text-muted-foreground mb-1 block text-[11px]'>
                              服务器地址 (address)
                            </Label>
                            <Input
                              value={peer.address ?? ''}
                              onChange={(e) =>
                                updatePeer(idx, peerIdx, (cur) => ({
                                  ...cur,
                                  address: e.target.value,
                                }))
                              }
                              className='h-8 font-mono text-xs'
                              placeholder='wg.example.com'
                            />
                          </div>
                          <div>
                            <Label className='text-muted-foreground mb-1 block text-[11px]'>
                              端口 (port)
                            </Label>
                            <Input
                              type='number'
                              value={peer.port ?? ''}
                              onChange={(e) =>
                                updatePeer(idx, peerIdx, (cur) => {
                                  const next: SingboxWireGuardPeer = { ...cur }
                                  const trimmed = e.target.value.trim()
                                  if (!trimmed) {
                                    delete next.port
                                  } else {
                                    const parsed = Number.parseInt(trimmed, 10)
                                    if (!Number.isNaN(parsed)) {
                                      next.port = parsed
                                    }
                                  }
                                  return next
                                })
                              }
                              className='h-8 font-mono text-xs'
                              placeholder='51820'
                            />
                          </div>
                        </div>

                        <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
                          <div>
                            <Label className='text-muted-foreground mb-1 block text-[11px]'>
                              公钥 (public_key)
                            </Label>
                            <Input
                              value={peer.public_key ?? ''}
                              onChange={(e) =>
                                updatePeer(idx, peerIdx, (cur) => ({
                                  ...cur,
                                  public_key: e.target.value,
                                }))
                              }
                              className='h-8 font-mono text-xs'
                              placeholder='Base64 公钥'
                            />
                          </div>
                          <div>
                            <Label className='text-muted-foreground mb-1 block text-[11px]'>
                              预共享密钥 (pre_shared_key)
                            </Label>
                            <Input
                              value={peer.pre_shared_key ?? ''}
                              onChange={(e) =>
                                updatePeer(idx, peerIdx, (cur) => {
                                  const next: SingboxWireGuardPeer = { ...cur }
                                  if (e.target.value === '') {
                                    delete next.pre_shared_key
                                  } else {
                                    next.pre_shared_key = e.target.value
                                  }
                                  return next
                                })
                              }
                              className='h-8 font-mono text-xs'
                              placeholder='可选'
                            />
                          </div>
                        </div>

                        <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-3'>
                          <div className='sm:col-span-2'>
                            <Label className='text-muted-foreground mb-1 block text-[11px]'>
                              允许网段 (allowed_ips，逗号分隔)
                            </Label>
                            <Input
                              value={toStringArray(peer.allowed_ips).join(', ')}
                              onChange={(e) =>
                                updatePeer(idx, peerIdx, (cur) => ({
                                  ...cur,
                                  allowed_ips: e.target.value
                                    .split(',')
                                    .map((s) => s.trim())
                                    .filter(Boolean),
                                }))
                              }
                              className='h-8 font-mono text-xs'
                              placeholder='0.0.0.0/0, ::/0'
                            />
                          </div>
                          <div>
                            <Label className='text-muted-foreground mb-1 block text-[11px]'>
                              保活间隔 (秒)
                            </Label>
                            <Input
                              type='number'
                              value={peer.persistent_keepalive_interval ?? ''}
                              onChange={(e) =>
                                updatePeer(idx, peerIdx, (cur) => {
                                  const next: SingboxWireGuardPeer = { ...cur }
                                  const trimmed = e.target.value.trim()
                                  if (!trimmed) {
                                    delete next.persistent_keepalive_interval
                                  } else {
                                    const parsed = Number.parseInt(trimmed, 10)
                                    if (!Number.isNaN(parsed) && parsed > 0) {
                                      next.persistent_keepalive_interval =
                                        parsed
                                    } else if (parsed <= 0) {
                                      delete next.persistent_keepalive_interval
                                    }
                                  }
                                  return next
                                })
                              }
                              className='h-8 font-mono text-xs'
                              placeholder='可选'
                            />
                          </div>
                        </div>
                      </div>
                    ))}

                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      className='w-full border-dashed text-xs'
                      onClick={() => addPeer(idx)}
                    >
                      <Plus className='mr-1.5 size-3.5' />
                      添加 Peer
                    </Button>
                  </div>
                </div>
              )}

              {ep.type === 'tailscale' && (
                <div className='space-y-3'>
                  <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
                    <div>
                      <Label className='text-muted-foreground mb-1 block text-[11px]'>
                        Auth Key (auth_key)
                      </Label>
                      <Input
                        value={ep.auth_key ?? ''}
                        onChange={(e) =>
                          updateEndpointOptionalString(
                            idx,
                            'auth_key',
                            e.target.value
                          )
                        }
                        className='h-8 font-mono text-xs'
                        placeholder='tskey-auth-...'
                      />
                    </div>
                    <div>
                      <Label className='text-muted-foreground mb-1 block text-[11px]'>
                        Hostname (hostname)
                      </Label>
                      <Input
                        value={ep.hostname ?? ''}
                        onChange={(e) =>
                          updateEndpointOptionalString(
                            idx,
                            'hostname',
                            e.target.value
                          )
                        }
                        className='h-8 font-mono text-xs'
                        placeholder={`${BRAND_SLUG}-edge`}
                      />
                    </div>
                    <div>
                      <Label className='text-muted-foreground mb-1 block text-[11px]'>
                        Control URL (control_url)
                      </Label>
                      <Input
                        value={ep.control_url ?? ''}
                        onChange={(e) =>
                          updateEndpointOptionalString(
                            idx,
                            'control_url',
                            e.target.value
                          )
                        }
                        className='h-8 font-mono text-xs'
                        placeholder='https://controlplane.tailscale.com'
                      />
                    </div>
                    <div>
                      <Label className='text-muted-foreground mb-1 block text-[11px]'>
                        Exit Node (exit_node)
                      </Label>
                      <Input
                        value={ep.exit_node ?? ''}
                        onChange={(e) =>
                          updateEndpointOptionalString(
                            idx,
                            'exit_node',
                            e.target.value
                          )
                        }
                        className='h-8 font-mono text-xs'
                        placeholder='100.64.0.1'
                      />
                    </div>
                    <div className='sm:col-span-2'>
                      <Label className='text-muted-foreground mb-1 block text-[11px]'>
                        State Directory (state_directory)
                      </Label>
                      <Input
                        value={ep.state_directory ?? ''}
                        onChange={(e) =>
                          updateEndpointOptionalString(
                            idx,
                            'state_directory',
                            e.target.value
                          )
                        }
                        className='h-8 font-mono text-xs'
                        placeholder='可选，例如 /var/lib/tailscale'
                      />
                    </div>
                  </div>

                  <div className='flex flex-wrap items-center gap-5 pt-1'>
                    <label className='inline-flex cursor-pointer items-center gap-2 text-xs'>
                      <Checkbox
                        checked={Boolean(ep.ephemeral)}
                        onCheckedChange={(checked) =>
                          updateEndpointOptionalBool(
                            idx,
                            'ephemeral',
                            checked === true
                          )
                        }
                      />
                      <span>Ephemeral</span>
                    </label>
                    <label className='inline-flex cursor-pointer items-center gap-2 text-xs'>
                      <Checkbox
                        checked={Boolean(ep.exit_node_allow_lan_access)}
                        onCheckedChange={(checked) =>
                          updateEndpointOptionalBool(
                            idx,
                            'exit_node_allow_lan_access',
                            checked === true
                          )
                        }
                      />
                      <span>允许访问局域网</span>
                    </label>
                  </div>
                </div>
              )}
            </div>
          )
        })
      )}

      <Button
        type='button'
        variant='outline'
        className='w-full border-dashed'
        onClick={addEndpoint}
      >
        <Plus className='mr-1.5 size-4' />
        添加端点
      </Button>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* 3. Route & RuleSet Section (路由与规则集)                                    */
/* -------------------------------------------------------------------------- */

function AddMatcherPopover({
  ruleSetTags,
  onAdd,
}: {
  ruleSetTags: string[]
  onAdd: (key: RouteMatcherKey, value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [field, setField] = useState<RouteMatcherKey>('rule_set')
  const [value, setValue] = useState('')
  const [boolValue, setBoolValue] = useState<'true' | 'false'>('true')

  const fieldMeta =
    ROUTE_MATCHER_OPTIONS.find((opt) => opt.key === field) ??
    ROUTE_MATCHER_OPTIONS[0]

  const commit = () => {
    if (field === 'ip_is_private') {
      onAdd('ip_is_private', boolValue)
      setOpen(false)
      return
    }
    const trimmed = value.trim()
    if (!trimmed) return
    onAdd(field, trimmed)
    setValue('')
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type='button'
          className='text-muted-foreground hover:text-primary hover:border-primary/60 inline-flex items-center gap-1 rounded-md border border-dashed px-2 py-0.5 text-[11px] transition-colors'
        >
          <Plus className='size-3' />
          添加条件
        </button>
      </PopoverTrigger>
      <PopoverContent align='start' className='w-72 space-y-2.5 p-3'>
        <div className='text-xs font-medium'>添加路由匹配条件</div>
        <div className='space-y-1.5'>
          <Label className='text-muted-foreground text-[11px]'>字段</Label>
          <Select
            value={field}
            onValueChange={(val) => {
              setField(val as RouteMatcherKey)
              setValue('')
            }}
          >
            <SelectTrigger className='h-8 font-mono text-xs'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROUTE_MATCHER_OPTIONS.map((opt) => (
                <SelectItem
                  key={opt.key}
                  value={opt.key}
                  className='font-mono text-xs'
                >
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {field === 'ip_is_private' ? (
          <div className='space-y-1.5'>
            <Label className='text-muted-foreground text-[11px]'>布尔值</Label>
            <Select
              value={boolValue}
              onValueChange={(val) => setBoolValue(val as 'true' | 'false')}
            >
              <SelectTrigger className='h-8 font-mono text-xs'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='true'>true</SelectItem>
                <SelectItem value='false'>false</SelectItem>
              </SelectContent>
            </Select>
          </div>
        ) : (
          <div className='space-y-1.5'>
            <Label className='text-muted-foreground text-[11px]'>
              匹配值（多个可用逗号分隔）
            </Label>
            <Input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  commit()
                }
              }}
              placeholder={fieldMeta.placeholder}
              className='h-8 font-mono text-xs'
              autoFocus
            />
            {field === 'rule_set' && ruleSetTags.length > 0 && (
              <div className='flex flex-wrap gap-1 pt-1'>
                {ruleSetTags.map((tag) => (
                  <button
                    key={tag}
                    type='button'
                    onClick={() => {
                      onAdd('rule_set', tag)
                      setOpen(false)
                    }}
                    className='bg-muted hover:bg-primary/15 hover:text-primary rounded px-1.5 py-0.5 font-mono text-[10px] transition-colors'
                  >
                    + {tag}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        <div className='flex justify-end gap-1.5 pt-1'>
          <Button
            type='button'
            variant='ghost'
            size='sm'
            className='h-7 px-2 text-xs'
            onClick={() => setOpen(false)}
          >
            取消
          </Button>
          <Button
            type='button'
            size='sm'
            className='h-7 px-2.5 text-xs'
            disabled={field !== 'ip_is_private' && !value.trim()}
            onClick={commit}
          >
            添加
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function SortableRouteRuleCard({
  id,
  rule,
  index,
  total,
  outboundTags,
  ruleSetTags,
  onMoveUp,
  onMoveDown,
  onUpdateRule,
  onDelete,
}: {
  id: string
  rule: SingboxRouteRule
  index: number
  total: number
  outboundTags: string[]
  ruleSetTags: string[]
  onMoveUp: () => void
  onMoveDown: () => void
  onUpdateRule: (updater: (cur: SingboxRouteRule) => SingboxRouteRule) => void
  onDelete: () => void
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  const chips = getRouteRuleMatcherChips(rule)

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`bg-card flex items-start gap-2.5 rounded-lg border p-3 shadow-xs transition-shadow ${
        isDragging ? 'ring-primary/40 z-20 opacity-90 shadow-md ring-2' : ''
      }`}
    >
      {/* Drag Handle & Up/Down Reorder Controls */}
      <div className='flex shrink-0 flex-col items-center gap-1 pt-0.5'>
        <button
          type='button'
          className='text-muted-foreground hover:text-foreground cursor-grab touch-none rounded p-0.5 active:cursor-grabbing'
          title='拖拽排序'
          aria-label={`拖拽排序规则 #${index + 1}`}
          {...attributes}
          {...listeners}
        >
          <GripVertical className='size-3.5' />
        </button>
        <div className='flex flex-col overflow-hidden rounded border'>
          <button
            type='button'
            disabled={index === 0}
            onClick={onMoveUp}
            title='上移'
            aria-label={`上移规则 #${index + 1}`}
            className='text-muted-foreground hover:bg-muted hover:text-foreground px-1 py-0.5 disabled:opacity-30'
          >
            <ArrowUp className='size-2.5' />
          </button>
          <button
            type='button'
            disabled={index === total - 1}
            onClick={onMoveDown}
            title='下移'
            aria-label={`下移规则 #${index + 1}`}
            className='text-muted-foreground hover:bg-muted hover:text-foreground border-t px-1 py-0.5 disabled:opacity-30'
          >
            <ArrowDown className='size-2.5' />
          </button>
        </div>
      </div>

      {/* Rule Body */}
      <div className='min-w-0 flex-1 space-y-2.5'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <div className='flex items-center gap-2'>
            <span className='bg-muted text-muted-foreground rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold'>
              #{index + 1}
            </span>
            <Select
              value={rule.action || '__route__'}
              onValueChange={(val) =>
                onUpdateRule((cur) => {
                  const updated = { ...cur }
                  if (val === '__route__') {
                    delete updated.action
                  } else {
                    updated.action = val
                  }
                  return updated
                })
              }
            >
              <SelectTrigger className='bg-primary/10 text-primary border-primary/25 h-7 w-32 font-mono text-xs'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value='__route__'>route</SelectItem>
                <SelectItem value='sniff'>sniff</SelectItem>
                <SelectItem value='hijack-dns'>hijack-dns</SelectItem>
                <SelectItem value='reject'>reject</SelectItem>
                <SelectItem value='resolve'>resolve</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className='flex items-center gap-1.5'>
            <span className='text-muted-foreground shrink-0 text-[11px]'>
              目标出站
            </span>
            <div className='w-40'>
              <TagCombobox
                value={rule.outbound ?? ''}
                options={outboundTags}
                placeholder='🎯 直连'
                allowClear
                ariaLabel={`规则 #${index + 1} 目标出站`}
                className='h-7'
                onChange={(val) =>
                  onUpdateRule((cur) => {
                    const updated = { ...cur }
                    if (val) {
                      updated.outbound = val
                    } else {
                      delete updated.outbound
                    }
                    return updated
                  })
                }
              />
            </div>
          </div>
        </div>

        {/* Structured Multi-Matcher Chips */}
        <div className='flex flex-wrap items-center gap-1.5'>
          {chips.map((chip, chipIdx) => (
            <span
              key={`${chip.key}-${chip.value}-${chipIdx}`}
              className='bg-muted/70 text-foreground inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px]'
            >
              {chip.display}
              <button
                type='button'
                aria-label={`移除条件 ${chip.display}`}
                className='text-muted-foreground hover:text-destructive ml-0.5'
                onClick={() =>
                  onUpdateRule((cur) =>
                    removeRouteRuleMatcherValue(cur, chip.key, chip.value)
                  )
                }
              >
                <X className='size-3' />
              </button>
            </span>
          ))}
          <AddMatcherPopover
            ruleSetTags={ruleSetTags}
            onAdd={(key, val) =>
              onUpdateRule((cur) => addRouteRuleMatcherValue(cur, key, val))
            }
          />
        </div>
      </div>

      {/* Delete Rule */}
      <Button
        type='button'
        variant='ghost'
        size='icon'
        className='text-muted-foreground hover:text-destructive size-7 shrink-0'
        title='删除规则'
        onClick={onDelete}
      >
        <Trash2 className='size-3.5' />
      </Button>
    </div>
  )
}

export function RouteSection({ doc, onChange }: SectionProps) {
  const route: SingboxRoute = doc.route ?? {}
  const rules = Array.isArray(route.rules) ? route.rules : []
  const ruleSets = Array.isArray(route.rule_set) ? route.rule_set : []
  const tags = useMemo(() => collectTemplateTags(doc), [doc])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const ruleIds = rules.map((_, i) => `route-rule-${i}`)

  const updateRoute = (updater: (r: SingboxRoute) => SingboxRoute) => {
    onChange((prev) => ({
      ...prev,
      route: updater(prev.route ?? {}),
    }))
  }

  const handleRuleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = ruleIds.indexOf(String(active.id))
    const newIndex = ruleIds.indexOf(String(over.id))
    if (oldIndex === -1 || newIndex === -1) return
    updateRoute((r) => ({
      ...r,
      rules: reorderList(r.rules ?? [], oldIndex, newIndex),
    }))
  }

  return (
    <div className='space-y-4'>
      {/* Global Route Settings */}
      <div className='bg-card space-y-3 rounded-xl border p-4 shadow-xs'>
        <div className='flex items-center justify-between'>
          <div className='text-sm font-semibold'>全局路由参数</div>
          <span className='text-muted-foreground font-mono text-xs'>route</span>
        </div>
        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
          <div>
            <Label className='text-muted-foreground mb-1 block text-[11px]'>
              默认出站 (final)
            </Label>
            <TagCombobox
              value={route.final ?? ''}
              options={tags.outboundTags}
              placeholder='🚀 节点选择'
              ariaLabel='默认出站 (final)'
              onChange={(val) => updateRoute((r) => ({ ...r, final: val }))}
            />
          </div>
          <div>
            <Label className='text-muted-foreground mb-1 block text-[11px]'>
              默认域名解析器 (default_domain_resolver)
            </Label>
            <TagCombobox
              value={
                typeof route.default_domain_resolver === 'string'
                  ? route.default_domain_resolver
                  : ''
              }
              options={tags.dnsServerTags}
              placeholder='dns-direct'
              allowClear
              mono
              ariaLabel='默认域名解析器 (default_domain_resolver)'
              onChange={(val) =>
                updateRoute((r) => {
                  const next = { ...r }
                  if (val) {
                    next.default_domain_resolver = val
                  } else {
                    delete next.default_domain_resolver
                  }
                  return next
                })
              }
            />
          </div>
          <div>
            <Label className='text-muted-foreground mb-1 block text-[11px]'>
              默认 HTTP 客户端 (default_http_client)
            </Label>
            <TagCombobox
              id='mmw-http-client-tags'
              value={route.default_http_client ?? ''}
              options={tags.httpClientTags}
              placeholder='default_http_client'
              allowClear
              mono
              ariaLabel='默认 HTTP 客户端 (default_http_client)'
              onChange={(val) =>
                updateRoute((r) => {
                  const next = { ...r }
                  if (val) {
                    next.default_http_client = val
                  } else {
                    delete next.default_http_client
                  }
                  return next
                })
              }
            />
          </div>
          <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
            <Label className='text-xs font-medium'>
              自动检测出口网卡 (auto_detect_interface)
            </Label>
            <Switch
              checked={Boolean(route.auto_detect_interface)}
              onCheckedChange={(checked) =>
                updateRoute((r) => ({ ...r, auto_detect_interface: checked }))
              }
            />
          </div>
        </div>
      </div>

      {/* Route Rules */}
      <div className='space-y-2.5'>
        <div className='flex items-center justify-between'>
          <div className='text-sm font-semibold'>路由规则 (rules)</div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-7 text-xs'
            onClick={() =>
              updateRoute((r) => ({
                ...r,
                rules: [
                  ...(r.rules ?? []),
                  {
                    rule_set: [],
                    outbound: tags.outboundTags[0] ?? '',
                  },
                ],
              }))
            }
          >
            <Plus className='mr-1 size-3.5' />
            添加规则
          </Button>
        </div>

        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleRuleDragEnd}
        >
          <SortableContext
            items={ruleIds}
            strategy={verticalListSortingStrategy}
          >
            <div className='space-y-2.5'>
              {rules.map((rule: SingboxRouteRule, idx: number) => (
                <SortableRouteRuleCard
                  key={ruleIds[idx]}
                  id={ruleIds[idx]}
                  rule={rule}
                  index={idx}
                  total={rules.length}
                  outboundTags={tags.outboundTags}
                  ruleSetTags={tags.ruleSetTags}
                  onMoveUp={() =>
                    updateRoute((r) => ({
                      ...r,
                      rules: reorderList(r.rules ?? [], idx, idx - 1),
                    }))
                  }
                  onMoveDown={() =>
                    updateRoute((r) => ({
                      ...r,
                      rules: reorderList(r.rules ?? [], idx, idx + 1),
                    }))
                  }
                  onUpdateRule={(updater) =>
                    updateRoute((r) => {
                      const nextRules = [...(r.rules ?? [])]
                      nextRules[idx] = updater(nextRules[idx])
                      return { ...r, rules: nextRules }
                    })
                  }
                  onDelete={() =>
                    updateRoute((r) => ({
                      ...r,
                      rules: (r.rules ?? []).filter((_, i) => i !== idx),
                    }))
                  }
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      </div>

      {/* Rule Sets */}
      <div className='space-y-2.5'>
        <div className='flex items-center justify-between'>
          <div className='text-sm font-semibold'>规则集 (rule_set)</div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-7 text-xs'
            onClick={() =>
              updateRoute((r) => ({
                ...r,
                rule_set: [
                  ...(r.rule_set ?? []),
                  {
                    type: 'remote',
                    tag: `ruleset-${(r.rule_set?.length ?? 0) + 1}`,
                    format: 'binary',
                    url: '',
                  },
                ],
              }))
            }
          >
            <Plus className='mr-1 size-3.5' />
            添加规则集
          </Button>
        </div>
        {ruleSets.map((rs: SingboxRuleSet, idx: number) => (
          <div
            key={`${rs.tag}-${idx}`}
            className='bg-card space-y-2.5 rounded-lg border p-3'
          >
            <div className='flex items-center justify-between gap-2'>
              <div className='flex flex-1 items-center gap-2'>
                <Input
                  value={rs.tag ?? ''}
                  onChange={(e) =>
                    updateRoute((r) => {
                      const list = [...(r.rule_set ?? [])]
                      list[idx] = { ...list[idx], tag: e.target.value }
                      return { ...r, rule_set: list }
                    })
                  }
                  className='h-7 w-36 font-mono text-xs'
                  placeholder='tag'
                />
                <Badge variant='secondary' className='font-mono text-[11px]'>
                  {rs.type || 'remote'} / {rs.format || 'binary'}
                </Badge>
                {rs.download_detour !== undefined && (
                  <Button
                    type='button'
                    size='sm'
                    variant='destructive'
                    className='h-6 px-2 text-[10px]'
                    onClick={() =>
                      updateRoute((r) => {
                        const list = [...(r.rule_set ?? [])]
                        const updated = { ...list[idx] }
                        delete updated.download_detour
                        list[idx] = updated
                        return { ...r, rule_set: list }
                      })
                    }
                  >
                    移除已弃用 download_detour
                  </Button>
                )}
              </div>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='text-muted-foreground hover:text-destructive size-7'
                onClick={() =>
                  updateRoute((r) => ({
                    ...r,
                    rule_set: (r.rule_set ?? []).filter((_, i) => i !== idx),
                  }))
                }
              >
                <Trash2 className='size-3.5' />
              </Button>
            </div>
            <div className='grid grid-cols-12 gap-2'>
              <div className='col-span-8'>
                <Label className='text-muted-foreground mb-1 block text-[10px]'>
                  URL
                </Label>
                <Input
                  value={rs.url ?? ''}
                  onChange={(e) =>
                    updateRoute((r) => {
                      const list = [...(r.rule_set ?? [])]
                      list[idx] = { ...list[idx], url: e.target.value }
                      return { ...r, rule_set: list }
                    })
                  }
                  className='h-7 font-mono text-xs'
                  placeholder='https://.../geosite-cn.srs'
                />
              </div>
              <div className='col-span-4'>
                <Label className='text-muted-foreground mb-1 block text-[10px]'>
                  http_client (可选)
                </Label>
                <Input
                  value={
                    typeof rs.http_client === 'string' ? rs.http_client : ''
                  }
                  onChange={(e) =>
                    updateRoute((r) => {
                      const list = [...(r.rule_set ?? [])]
                      const updated = { ...list[idx] }
                      if (e.target.value) {
                        updated.http_client = e.target.value
                      } else {
                        delete updated.http_client
                      }
                      list[idx] = updated
                      return { ...r, rule_set: list }
                    })
                  }
                  className='h-7 font-mono text-xs'
                  placeholder='默认继承 default_http_client'
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* 4. DNS Section (DNS)                                                        */
/* -------------------------------------------------------------------------- */

function SortableDnsRuleCard({
  id,
  rule,
  index,
  total,
  dnsServerTags,
  onMoveUp,
  onMoveDown,
  onUpdateRule,
  onDelete,
}: {
  id: string
  rule: SingboxDNSRule
  index: number
  total: number
  dnsServerTags: string[]
  onMoveUp: () => void
  onMoveDown: () => void
  onUpdateRule: (updater: (cur: SingboxDNSRule) => SingboxDNSRule) => void
  onDelete: () => void
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`bg-card flex items-start gap-2.5 rounded-lg border p-3 shadow-xs transition-shadow ${
        isDragging ? 'ring-primary/40 z-20 opacity-90 shadow-md ring-2' : ''
      }`}
    >
      {/* Drag Handle & Up/Down Reorder Controls */}
      <div className='flex shrink-0 flex-col items-center gap-1 pt-0.5'>
        <button
          type='button'
          className='text-muted-foreground hover:text-foreground cursor-grab touch-none rounded p-0.5 active:cursor-grabbing'
          title='拖拽排序'
          aria-label={`拖拽排序 DNS 规则 #${index + 1}`}
          {...attributes}
          {...listeners}
        >
          <GripVertical className='size-3.5' />
        </button>
        <div className='flex flex-col overflow-hidden rounded border'>
          <button
            type='button'
            disabled={index === 0}
            onClick={onMoveUp}
            title='上移'
            aria-label={`上移 DNS 规则 #${index + 1}`}
            className='text-muted-foreground hover:bg-muted hover:text-foreground px-1 py-0.5 disabled:opacity-30'
          >
            <ArrowUp className='size-2.5' />
          </button>
          <button
            type='button'
            disabled={index === total - 1}
            onClick={onMoveDown}
            title='下移'
            aria-label={`下移 DNS 规则 #${index + 1}`}
            className='text-muted-foreground hover:bg-muted hover:text-foreground border-t px-1 py-0.5 disabled:opacity-30'
          >
            <ArrowDown className='size-2.5' />
          </button>
        </div>
      </div>

      <div className='grid min-w-0 flex-1 grid-cols-12 items-center gap-2'>
        <div className='col-span-12 sm:col-span-6'>
          <Label className='text-muted-foreground mb-1 flex items-center gap-1.5 text-[10px]'>
            <span className='bg-muted text-muted-foreground rounded px-1 py-0.5 font-mono text-[10px] font-semibold'>
              #{index + 1}
            </span>
            rule_set (逗号分隔)
          </Label>
          <Input
            value={toStringArray(rule.rule_set).join(', ')}
            onChange={(e) =>
              onUpdateRule((cur) => ({
                ...cur,
                rule_set: e.target.value
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean),
              }))
            }
            className='h-7 font-mono text-xs'
            placeholder='geosite-cn'
          />
        </div>
        <div className='col-span-12 sm:col-span-6'>
          <Label className='text-muted-foreground mb-1 block text-[10px]'>
            目标服务器 (server)
          </Label>
          <TagCombobox
            value={rule.server ?? ''}
            options={dnsServerTags}
            placeholder='dns-direct'
            allowClear
            mono
            ariaLabel={`DNS 规则 #${index + 1} 目标服务器`}
            className='h-7'
            onChange={(val) =>
              onUpdateRule((cur) => {
                const next = { ...cur }
                if (val) {
                  next.server = val
                } else {
                  delete next.server
                }
                return next
              })
            }
          />
        </div>
      </div>

      <Button
        type='button'
        variant='ghost'
        size='icon'
        className='text-muted-foreground hover:text-destructive size-7 shrink-0'
        title='删除 DNS 规则'
        onClick={onDelete}
      >
        <Trash2 className='size-3.5' />
      </Button>
    </div>
  )
}

export function DnsSection({ doc, onChange }: SectionProps) {
  const dns: SingboxDNS = doc.dns ?? {}
  const servers = Array.isArray(dns.servers) ? dns.servers : []
  const rules = Array.isArray(dns.rules) ? dns.rules : []
  const tags = useMemo(() => collectTemplateTags(doc), [doc])

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )
  const dnsRuleIds = rules.map((_, i) => `dns-rule-${i}`)

  const updateDns = (updater: (d: SingboxDNS) => SingboxDNS) => {
    onChange((prev) => ({
      ...prev,
      dns: updater(prev.dns ?? {}),
    }))
  }

  const handleDnsRuleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return
    const oldIndex = dnsRuleIds.indexOf(String(active.id))
    const newIndex = dnsRuleIds.indexOf(String(over.id))
    if (oldIndex === -1 || newIndex === -1) return
    updateDns((d) => ({
      ...d,
      rules: reorderList(d.rules ?? [], oldIndex, newIndex),
    }))
  }

  return (
    <div className='space-y-4'>
      <div className='bg-card grid grid-cols-1 gap-3 rounded-xl border p-4 shadow-xs sm:grid-cols-2'>
        <div>
          <Label className='text-muted-foreground mb-1 block text-[11px]'>
            默认 DNS 服务器 (final)
          </Label>
          <TagCombobox
            value={dns.final ?? ''}
            options={tags.dnsServerTags}
            placeholder='dns-remote'
            allowClear
            mono
            ariaLabel='默认 DNS 服务器 (final)'
            onChange={(val) => updateDns((d) => ({ ...d, final: val }))}
          />
        </div>
        <div>
          <Label className='text-muted-foreground mb-1 block text-[11px]'>
            解析策略 (strategy)
          </Label>
          <Select
            value={dns.strategy || 'prefer_ipv4'}
            onValueChange={(val) => updateDns((d) => ({ ...d, strategy: val }))}
          >
            <SelectTrigger className='h-8 font-mono text-xs'>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value='prefer_ipv4'>prefer_ipv4</SelectItem>
              <SelectItem value='prefer_ipv6'>prefer_ipv6</SelectItem>
              <SelectItem value='ipv4_only'>ipv4_only</SelectItem>
              <SelectItem value='ipv6_only'>ipv6_only</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* Typed DNS Servers */}
      <div className='space-y-2.5'>
        <div className='flex items-center justify-between'>
          <div className='text-sm font-semibold'>
            DNS 服务器 (sing-box 1.14 typed servers)
          </div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-7 text-xs'
            onClick={() =>
              updateDns((d) => ({
                ...d,
                servers: [
                  ...(d.servers ?? []),
                  {
                    type: 'https',
                    tag: `dns-${(d.servers?.length ?? 0) + 1}`,
                    server: '1.1.1.1',
                  },
                ],
              }))
            }
          >
            <Plus className='mr-1 size-3.5' />
            添加服务器
          </Button>
        </div>

        {servers.map((srv: SingboxDNSServer, idx: number) => (
          <div
            key={`${srv.tag}-${idx}`}
            className='bg-card grid grid-cols-12 items-center gap-2 rounded-lg border p-3'
          >
            <div className='col-span-3'>
              <Label className='text-muted-foreground mb-1 block text-[10px]'>
                类型 (type)
              </Label>
              <Select
                value={srv.type || 'https'}
                onValueChange={(val) =>
                  updateDns((d) => {
                    const list = [...(d.servers ?? [])]
                    const updated = { ...list[idx], type: val }
                    delete updated.address
                    list[idx] = updated
                    return { ...d, servers: list }
                  })
                }
              >
                <SelectTrigger className='h-7 font-mono text-xs'>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='https'>https</SelectItem>
                  <SelectItem value='tls'>tls</SelectItem>
                  <SelectItem value='udp'>udp</SelectItem>
                  <SelectItem value='tcp'>tcp</SelectItem>
                  <SelectItem value='local'>local</SelectItem>
                  <SelectItem value='fakeip'>fakeip</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className='col-span-3'>
              <Label className='text-muted-foreground mb-1 block text-[10px]'>
                标签 (tag)
              </Label>
              <Input
                value={srv.tag ?? ''}
                onChange={(e) =>
                  updateDns((d) => {
                    const list = [...(d.servers ?? [])]
                    list[idx] = { ...list[idx], tag: e.target.value }
                    return { ...d, servers: list }
                  })
                }
                className='h-7 font-mono text-xs'
                placeholder='dns-remote'
              />
            </div>
            <div className='col-span-3'>
              <Label className='text-muted-foreground mb-1 block text-[10px]'>
                地址 (server)
              </Label>
              <Input
                value={srv.server ?? ''}
                onChange={(e) =>
                  updateDns((d) => {
                    const list = [...(d.servers ?? [])]
                    const updated: SingboxDNSServer = { ...list[idx] }
                    if (e.target.value) {
                      updated.server = e.target.value
                    } else {
                      delete updated.server
                    }
                    list[idx] = updated
                    return { ...d, servers: list }
                  })
                }
                className='h-7 font-mono text-xs'
                placeholder='1.1.1.1'
              />
            </div>
            <div className='col-span-2'>
              <Label className='text-muted-foreground mb-1 block text-[10px]'>
                detour
              </Label>
              <Input
                value={srv.detour ?? ''}
                onChange={(e) =>
                  updateDns((d) => {
                    const list = [...(d.servers ?? [])]
                    const updated = { ...list[idx] }
                    if (e.target.value) {
                      updated.detour = e.target.value
                    } else {
                      delete updated.detour
                    }
                    list[idx] = updated
                    return { ...d, servers: list }
                  })
                }
                className='h-7 text-xs'
                placeholder='直连留空'
              />
            </div>
            <div className='col-span-1 flex justify-end pt-4'>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='text-muted-foreground hover:text-destructive size-7'
                onClick={() =>
                  updateDns((d) => ({
                    ...d,
                    servers: (d.servers ?? []).filter((_, i) => i !== idx),
                  }))
                }
              >
                <Trash2 className='size-3.5' />
              </Button>
            </div>
          </div>
        ))}
      </div>

      {/* DNS Rules */}
      <div className='space-y-2.5'>
        <div className='flex items-center justify-between'>
          <div className='text-sm font-semibold'>DNS 规则 (rules)</div>
          <Button
            type='button'
            variant='outline'
            size='sm'
            className='h-7 text-xs'
            onClick={() =>
              updateDns((d) => ({
                ...d,
                rules: [
                  ...(d.rules ?? []),
                  { rule_set: ['geosite-cn'], server: 'dns-direct' },
                ],
              }))
            }
          >
            <Plus className='mr-1 size-3.5' />
            添加 DNS 规则
          </Button>
        </div>

        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDnsRuleDragEnd}
        >
          <SortableContext
            items={dnsRuleIds}
            strategy={verticalListSortingStrategy}
          >
            <div className='space-y-2.5'>
              {rules.map((rule: SingboxDNSRule, idx: number) => (
                <SortableDnsRuleCard
                  key={dnsRuleIds[idx]}
                  id={dnsRuleIds[idx]}
                  rule={rule}
                  index={idx}
                  total={rules.length}
                  dnsServerTags={tags.dnsServerTags}
                  onMoveUp={() =>
                    updateDns((d) => ({
                      ...d,
                      rules: reorderList(d.rules ?? [], idx, idx - 1),
                    }))
                  }
                  onMoveDown={() =>
                    updateDns((d) => ({
                      ...d,
                      rules: reorderList(d.rules ?? [], idx, idx + 1),
                    }))
                  }
                  onUpdateRule={(updater) =>
                    updateDns((d) => {
                      const list = [...(d.rules ?? [])]
                      list[idx] = updater(list[idx])
                      return { ...d, rules: list }
                    })
                  }
                  onDelete={() =>
                    updateDns((d) => ({
                      ...d,
                      rules: (d.rules ?? []).filter((_, i) => i !== idx),
                    }))
                  }
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      </div>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* 5. HTTP Clients Section (HTTP 客户端)                                       */
/* -------------------------------------------------------------------------- */

export function HttpClientsSection({ doc, onChange }: SectionProps) {
  const clients = Array.isArray(doc.http_clients) ? doc.http_clients : []
  const defaultClient = doc.route?.default_http_client ?? ''
  const tags = useMemo(() => collectTemplateTags(doc), [doc])

  const updateClient = (
    idx: number,
    updater: (hc: SingboxHTTPClient) => SingboxHTTPClient
  ) => {
    onChange((prev) => {
      const list = Array.isArray(prev.http_clients)
        ? [...prev.http_clients]
        : []
      list[idx] = updater(list[idx])
      return { ...prev, http_clients: list }
    })
  }

  return (
    <div className='space-y-4'>
      <div className='text-muted-foreground bg-muted/40 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed'>
        sing-box 1.14 使用顶层 <code className='font-mono'>http_clients</code>{' '}
        配合 <code className='font-mono'>route.default_http_client</code>{' '}
        下载远程规则集，替代已弃用的{' '}
        <code className='font-mono line-through'>download_detour</code>。
      </div>

      {clients.map((hc, idx) => {
        const isDefault = hc.tag !== '' && defaultClient === hc.tag
        return (
          <div
            key={`${hc.tag}-${idx}`}
            className='bg-card space-y-3 rounded-xl border p-4 shadow-xs'
          >
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex items-center gap-2'>
                <Input
                  value={hc.tag ?? ''}
                  onChange={(e) =>
                    updateClient(idx, (cur) => ({
                      ...cur,
                      tag: e.target.value,
                    }))
                  }
                  className='h-8 w-52 font-mono text-xs'
                  placeholder='default_http_client'
                />
                {isDefault ? (
                  <Badge variant='secondary' className='text-xs'>
                    默认 HTTP 客户端
                  </Badge>
                ) : (
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='h-7 text-xs'
                    disabled={!hc.tag}
                    onClick={() =>
                      onChange((prev) => ({
                        ...prev,
                        route: {
                          ...prev.route,
                          default_http_client: hc.tag,
                        },
                      }))
                    }
                  >
                    设为默认
                  </Button>
                )}
              </div>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='text-muted-foreground hover:text-destructive size-7'
                onClick={() =>
                  onChange((prev) => ({
                    ...prev,
                    http_clients: (prev.http_clients ?? []).filter(
                      (_, i) => i !== idx
                    ),
                  }))
                }
              >
                <Trash2 className='size-4' />
              </Button>
            </div>

            <div className='grid grid-cols-12 gap-2.5'>
              <div className='col-span-12 sm:col-span-5'>
                <Label className='text-muted-foreground mb-1 block text-[11px]'>
                  出站代理 (detour)
                </Label>
                <TagCombobox
                  value={hc.detour ?? ''}
                  options={tags.outboundTags}
                  placeholder='🎯 直连'
                  allowClear
                  ariaLabel={`HTTP 客户端 ${hc.tag || idx + 1} 出站代理 (detour)`}
                  onChange={(val) =>
                    updateClient(idx, (cur) => {
                      const next = { ...cur }
                      if (val) {
                        next.detour = val
                      } else {
                        delete next.detour
                      }
                      return next
                    })
                  }
                />
              </div>
              <div className='col-span-6 sm:col-span-4'>
                <Label className='text-muted-foreground mb-1 block text-[11px]'>
                  引擎 (engine)
                </Label>
                <Select
                  value={hc.engine || '__auto__'}
                  onValueChange={(val) =>
                    updateClient(idx, (cur) => {
                      const next = { ...cur }
                      if (val === '__auto__') {
                        delete next.engine
                      } else {
                        next.engine = val
                      }
                      return next
                    })
                  }
                >
                  <SelectTrigger className='h-8 font-mono text-xs'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='__auto__'>默认</SelectItem>
                    <SelectItem value='go'>go</SelectItem>
                    <SelectItem value='apple'>apple</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className='col-span-6 sm:col-span-3'>
                <Label className='text-muted-foreground mb-1 block text-[11px]'>
                  HTTP 版本
                </Label>
                <Select
                  value={
                    hc.version !== undefined ? String(hc.version) : '__auto__'
                  }
                  onValueChange={(val) =>
                    updateClient(idx, (cur) => {
                      const next = { ...cur }
                      if (val === '__auto__') {
                        delete next.version
                      } else {
                        next.version = Number(val)
                      }
                      return next
                    })
                  }
                >
                  <SelectTrigger className='h-8 font-mono text-xs'>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='__auto__'>自动</SelectItem>
                    <SelectItem value='1'>HTTP/1.1</SelectItem>
                    <SelectItem value='2'>HTTP/2</SelectItem>
                    <SelectItem value='3'>HTTP/3</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>
        )
      })}

      <Button
        type='button'
        variant='outline'
        className='w-full border-dashed'
        onClick={() =>
          onChange((prev) => {
            const list = Array.isArray(prev.http_clients)
              ? [...prev.http_clients]
              : []
            const tag =
              list.length === 0
                ? 'default_http_client'
                : `http_client_${list.length + 1}`
            list.push({ tag, detour: '🎯 直连' })
            return {
              ...prev,
              http_clients: list,
              route:
                list.length === 1 && !prev.route?.default_http_client
                  ? { ...prev.route, default_http_client: tag }
                  : prev.route,
            }
          })
        }
      >
        <Plus className='mr-1.5 size-4' />
        添加 HTTP 客户端
      </Button>
    </div>
  )
}
