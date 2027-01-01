import { Plus, Trash2 } from 'lucide-react'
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
import { Switch } from '@/components/ui/switch'
import {
  type SingboxCacheFile,
  type SingboxClashAPI,
  type SingboxExperimental,
  type SingboxInbound,
  type SingboxLog,
  type SingboxService,
  type SingboxTemplateDoc,
  toStringArray,
} from './singbox-template-types'

interface ExtraSectionProps {
  doc: SingboxTemplateDoc
  onChange: (updater: (prev: SingboxTemplateDoc) => SingboxTemplateDoc) => void
}

/* -------------------------------------------------------------------------- */
/* Inbounds Section (入站)                                                     */
/* -------------------------------------------------------------------------- */

const INBOUND_TYPES = ['tun', 'mixed', 'socks', 'http', 'direct'] as const

export function InboundsSection({ doc, onChange }: ExtraSectionProps) {
  const inbounds = Array.isArray(doc.inbounds) ? doc.inbounds : []

  const updateInbound = (
    idx: number,
    updater: (ib: SingboxInbound) => SingboxInbound
  ) => {
    onChange((prev) => {
      const list = Array.isArray(prev.inbounds) ? [...prev.inbounds] : []
      list[idx] = updater(list[idx])
      return { ...prev, inbounds: list }
    })
  }

  const removeInbound = (idx: number) => {
    onChange((prev) => {
      const list = (Array.isArray(prev.inbounds) ? prev.inbounds : []).filter(
        (_, i) => i !== idx
      )
      return { ...prev, inbounds: list }
    })
  }

  const addInbound = (type: 'tun' | 'mixed') => {
    onChange((prev) => {
      const list = Array.isArray(prev.inbounds) ? [...prev.inbounds] : []
      const suffix = list.length + 1
      if (type === 'tun') {
        list.push({
          type: 'tun',
          tag: `tun-in-${suffix}`,
          address: ['172.19.0.1/30', 'fdfe:dcba:9876::1/126'],
          auto_route: true,
          strict_route: true,
        })
      } else {
        list.push({
          type: 'mixed',
          tag: `mixed-in-${suffix}`,
          listen: '127.0.0.1',
          listen_port: 2080 + list.length,
        })
      }
      return { ...prev, inbounds: list }
    })
  }

  return (
    <div className='space-y-4'>
      <div className='text-muted-foreground bg-muted/40 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed'>
        配置客户端本地监听入口（<code className='font-mono'>inbounds</code>
        ），常见为系统透明代理 <code className='font-mono'>tun</code>{' '}
        与本地混合代理 <code className='font-mono'>mixed</code>
        。未展示的高级字段将原样保留。
      </div>

      {inbounds.length === 0 && (
        <div className='text-muted-foreground rounded-xl border border-dashed p-6 text-center text-xs'>
          暂无入站配置。可点击下方按钮添加 TUN 或 Mixed 本地代理入站。
        </div>
      )}

      {inbounds.map((ib, idx) => {
        const isTun = ib.type === 'tun'
        const isKnownType = INBOUND_TYPES.includes(
          ib.type as (typeof INBOUND_TYPES)[number]
        )

        return (
          <div
            key={`${ib.tag ?? 'inbound'}-${idx}`}
            className='bg-card space-y-3 rounded-xl border p-4 shadow-xs'
          >
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex min-w-0 flex-1 items-center gap-2'>
                <Input
                  value={ib.tag ?? ''}
                  onChange={(e) =>
                    updateInbound(idx, (cur) => ({
                      ...cur,
                      tag: e.target.value,
                    }))
                  }
                  className='h-8 max-w-[200px] font-mono text-xs font-medium'
                  placeholder='tun-in / mixed-in'
                />
                <Select
                  value={isKnownType ? ib.type : '__custom__'}
                  onValueChange={(val) => {
                    if (val === '__custom__') return
                    updateInbound(idx, (cur) => {
                      const next: SingboxInbound = { ...cur, type: val }
                      if (val === 'tun') {
                        if (!Array.isArray(next.address)) {
                          next.address = ['172.19.0.1/30']
                        }
                        if (next.auto_route === undefined) {
                          next.auto_route = true
                        }
                      } else if (
                        val === 'mixed' ||
                        val === 'socks' ||
                        val === 'http'
                      ) {
                        if (!next.listen) next.listen = '127.0.0.1'
                        if (next.listen_port === undefined) {
                          next.listen_port = 2080
                        }
                      }
                      return next
                    })
                  }}
                >
                  <SelectTrigger className='bg-primary/10 text-primary h-7 w-28 border-none font-mono text-xs'>
                    <SelectValue placeholder={ib.type || 'type'} />
                  </SelectTrigger>
                  <SelectContent>
                    {INBOUND_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                    {!isKnownType && ib.type && (
                      <SelectItem value='__custom__'>{ib.type}</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='text-muted-foreground hover:text-destructive size-7'
                title='删除入站'
                onClick={() => removeInbound(idx)}
              >
                <Trash2 className='size-4' />
              </Button>
            </div>

            {isTun ? (
              <div className='space-y-3'>
                <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-12'>
                  <div className='sm:col-span-8'>
                    <Label className='text-muted-foreground mb-1 block text-[11px]'>
                      虚拟网卡地址 (address，逗号分隔)
                    </Label>
                    <Input
                      value={toStringArray(ib.address).join(', ')}
                      onChange={(e) => {
                        const addrs = e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean)
                        updateInbound(idx, (cur) => {
                          const next = { ...cur }
                          if (addrs.length > 0) {
                            next.address = addrs
                          } else {
                            delete next.address
                          }
                          return next
                        })
                      }}
                      className='h-8 font-mono text-xs'
                      placeholder='172.19.0.1/30, fdfe:dcba:9876::1/126'
                    />
                  </div>
                  <div className='sm:col-span-4'>
                    <Label className='text-muted-foreground mb-1 block text-[11px]'>
                      协议栈 (stack)
                    </Label>
                    <Select
                      value={ib.stack || '__auto__'}
                      onValueChange={(val) =>
                        updateInbound(idx, (cur) => {
                          const next = { ...cur }
                          if (val === '__auto__') {
                            delete next.stack
                          } else {
                            next.stack = val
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
                        <SelectItem value='system'>system</SelectItem>
                        <SelectItem value='gvisor'>gvisor</SelectItem>
                        <SelectItem value='mixed'>mixed</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
                  <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
                    <Label className='text-xs font-medium'>
                      自动路由 (auto_route)
                    </Label>
                    <Switch
                      checked={Boolean(ib.auto_route)}
                      onCheckedChange={(checked) =>
                        updateInbound(idx, (cur) => ({
                          ...cur,
                          auto_route: checked,
                        }))
                      }
                    />
                  </div>
                  <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
                    <Label className='text-xs font-medium'>
                      严格路由 (strict_route)
                    </Label>
                    <Switch
                      checked={Boolean(ib.strict_route)}
                      onCheckedChange={(checked) =>
                        updateInbound(idx, (cur) => ({
                          ...cur,
                          strict_route: checked,
                        }))
                      }
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className='grid grid-cols-12 gap-2.5'>
                <div className='col-span-8'>
                  <Label className='text-muted-foreground mb-1 block text-[11px]'>
                    监听地址 (listen)
                  </Label>
                  <Input
                    value={ib.listen ?? ''}
                    onChange={(e) =>
                      updateInbound(idx, (cur) => {
                        const next = { ...cur }
                        if (e.target.value) {
                          next.listen = e.target.value
                        } else {
                          delete next.listen
                        }
                        return next
                      })
                    }
                    className='h-8 font-mono text-xs'
                    placeholder='127.0.0.1'
                  />
                </div>
                <div className='col-span-4'>
                  <Label className='text-muted-foreground mb-1 block text-[11px]'>
                    监听端口 (listen_port)
                  </Label>
                  <Input
                    type='number'
                    value={ib.listen_port ?? ''}
                    onChange={(e) => {
                      const parsed = Number(e.target.value)
                      updateInbound(idx, (cur) => {
                        const next = { ...cur }
                        if (e.target.value === '' || Number.isNaN(parsed)) {
                          delete next.listen_port
                        } else {
                          next.listen_port = parsed
                        }
                        return next
                      })
                    }}
                    className='h-8 font-mono text-xs'
                    placeholder='2080'
                  />
                </div>
              </div>
            )}
          </div>
        )
      })}

      <div className='grid grid-cols-1 gap-2 sm:grid-cols-2'>
        <Button
          type='button'
          variant='outline'
          className='border-dashed'
          onClick={() => addInbound('tun')}
        >
          <Plus className='mr-1.5 size-4' />
          添加 TUN 入站
        </Button>
        <Button
          type='button'
          variant='outline'
          className='border-dashed'
          onClick={() => addInbound('mixed')}
        >
          <Plus className='mr-1.5 size-4' />
          添加 Mixed 入站
        </Button>
      </div>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Log Section (日志)                                                          */
/* -------------------------------------------------------------------------- */

const LOG_LEVELS = [
  'trace',
  'debug',
  'info',
  'warn',
  'error',
  'fatal',
  'panic',
] as const

export function LogSection({ doc, onChange }: ExtraSectionProps) {
  const log: SingboxLog = doc.log ?? {}

  const updateLog = (updater: (l: SingboxLog) => SingboxLog) => {
    onChange((prev) => ({
      ...prev,
      log: updater(prev.log ?? {}),
    }))
  }

  return (
    <div className='space-y-4'>
      <div className='bg-card space-y-4 rounded-xl border p-4 shadow-xs'>
        <div className='flex items-center justify-between'>
          <div className='text-sm font-semibold'>日志配置</div>
          <span className='text-muted-foreground font-mono text-xs'>log</span>
        </div>

        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
          <div>
            <Label className='text-muted-foreground mb-1 block text-[11px]'>
              日志级别 (level)
            </Label>
            <Select
              value={log.level || 'info'}
              onValueChange={(val) => updateLog((l) => ({ ...l, level: val }))}
            >
              <SelectTrigger className='h-8 font-mono text-xs'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LOG_LEVELS.map((lvl) => (
                  <SelectItem key={lvl} value={lvl}>
                    {lvl}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <Label className='text-muted-foreground mb-1 block text-[11px]'>
              输出路径 (output，可选)
            </Label>
            <Input
              value={log.output ?? ''}
              onChange={(e) =>
                updateLog((l) => {
                  const next = { ...l }
                  if (e.target.value) {
                    next.output = e.target.value
                  } else {
                    delete next.output
                  }
                  return next
                })
              }
              className='h-8 font-mono text-xs'
              placeholder='留空输出至标准输出，如 box.log'
            />
          </div>
        </div>

        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
          <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
            <Label className='text-xs font-medium'>时间戳 (timestamp)</Label>
            <Switch
              checked={Boolean(log.timestamp)}
              onCheckedChange={(checked) =>
                updateLog((l) => ({ ...l, timestamp: checked }))
              }
            />
          </div>
          <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
            <Label className='text-xs font-medium'>禁用日志 (disabled)</Label>
            <Switch
              checked={Boolean(log.disabled)}
              onCheckedChange={(checked) =>
                updateLog((l) => {
                  const next = { ...l }
                  if (checked) {
                    next.disabled = true
                  } else {
                    delete next.disabled
                  }
                  return next
                })
              }
            />
          </div>
        </div>
      </div>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Services Section (服务)                                                     */
/* -------------------------------------------------------------------------- */

const SERVICE_TYPES = ['api', 'derp', 'resolved', 'ssm-api'] as const

export function ServicesSection({ doc, onChange }: ExtraSectionProps) {
  const services = Array.isArray(doc.services) ? doc.services : []

  const updateService = (
    idx: number,
    updater: (svc: SingboxService) => SingboxService
  ) => {
    onChange((prev) => {
      const list = Array.isArray(prev.services) ? [...prev.services] : []
      list[idx] = updater(list[idx])
      return { ...prev, services: list }
    })
  }

  const removeService = (idx: number) => {
    onChange((prev) => {
      const list = (Array.isArray(prev.services) ? prev.services : []).filter(
        (_, i) => i !== idx
      )
      const next = { ...prev }
      if (list.length > 0) {
        next.services = list
      } else {
        delete next.services
      }
      return next
    })
  }

  const addService = () => {
    onChange((prev) => {
      const list = Array.isArray(prev.services) ? [...prev.services] : []
      list.push({
        type: 'api',
        tag: list.length === 0 ? 'api' : `api-${list.length + 1}`,
        listen: '127.0.0.1',
        listen_port: 9090 + list.length,
      })
      return { ...prev, services: list }
    })
  }

  return (
    <div className='space-y-4'>
      <div className='text-muted-foreground bg-muted/40 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed'>
        sing-box 1.14 顶层 <code className='font-mono'>services</code>{' '}
        用于配置本地控制 API（<code className='font-mono'>api</code>）、DERP
        中继或 <code className='font-mono'>resolved</code> 服务。
      </div>

      {services.length === 0 && (
        <div className='text-muted-foreground rounded-xl border border-dashed p-6 text-center text-xs'>
          暂未配置服务。点击下方按钮添加 sing-box 1.14 服务。
        </div>
      )}

      {services.map((svc, idx) => {
        const isKnown = SERVICE_TYPES.includes(
          svc.type as (typeof SERVICE_TYPES)[number]
        )
        return (
          <div
            key={`${svc.tag ?? 'service'}-${idx}`}
            className='bg-card space-y-3 rounded-xl border p-4 shadow-xs'
          >
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <div className='flex min-w-0 flex-1 items-center gap-2'>
                <Input
                  value={svc.tag ?? ''}
                  onChange={(e) =>
                    updateService(idx, (cur) => ({
                      ...cur,
                      tag: e.target.value,
                    }))
                  }
                  className='h-8 max-w-[180px] font-mono text-xs font-medium'
                  placeholder='api'
                />
                <Select
                  value={isKnown ? svc.type : '__custom__'}
                  onValueChange={(val) => {
                    if (val === '__custom__') return
                    updateService(idx, (cur) => ({ ...cur, type: val }))
                  }}
                >
                  <SelectTrigger className='bg-primary/10 text-primary h-7 w-28 border-none font-mono text-xs'>
                    <SelectValue placeholder={svc.type || 'type'} />
                  </SelectTrigger>
                  <SelectContent>
                    {SERVICE_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                    {!isKnown && svc.type && (
                      <SelectItem value='__custom__'>{svc.type}</SelectItem>
                    )}
                  </SelectContent>
                </Select>
              </div>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='text-muted-foreground hover:text-destructive size-7'
                title='删除服务'
                onClick={() => removeService(idx)}
              >
                <Trash2 className='size-4' />
              </Button>
            </div>

            <div className='grid grid-cols-12 gap-2.5'>
              <div className='col-span-8'>
                <Label className='text-muted-foreground mb-1 block text-[11px]'>
                  监听地址 (listen)
                </Label>
                <Input
                  value={svc.listen ?? ''}
                  onChange={(e) =>
                    updateService(idx, (cur) => {
                      const next = { ...cur }
                      if (e.target.value) {
                        next.listen = e.target.value
                      } else {
                        delete next.listen
                      }
                      return next
                    })
                  }
                  className='h-8 font-mono text-xs'
                  placeholder='127.0.0.1'
                />
              </div>
              <div className='col-span-4'>
                <Label className='text-muted-foreground mb-1 block text-[11px]'>
                  端口 (listen_port)
                </Label>
                <Input
                  type='number'
                  value={svc.listen_port ?? ''}
                  onChange={(e) => {
                    const parsed = Number(e.target.value)
                    updateService(idx, (cur) => {
                      const next = { ...cur }
                      if (e.target.value === '' || Number.isNaN(parsed)) {
                        delete next.listen_port
                      } else {
                        next.listen_port = parsed
                      }
                      return next
                    })
                  }}
                  className='h-8 font-mono text-xs'
                  placeholder='9090'
                />
              </div>
            </div>
          </div>
        )
      })}

      <Button
        type='button'
        variant='outline'
        className='w-full border-dashed'
        onClick={addService}
      >
        <Plus className='mr-1.5 size-4' />
        添加服务
      </Button>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Experimental Section (实验性)                                               */
/* -------------------------------------------------------------------------- */

export function ExperimentalSection({ doc, onChange }: ExtraSectionProps) {
  const experimental: SingboxExperimental = doc.experimental ?? {}
  const cacheFile: SingboxCacheFile = experimental.cache_file ?? {}
  const clashApi: SingboxClashAPI = experimental.clash_api ?? {}

  const updateExperimental = (
    updater: (exp: SingboxExperimental) => SingboxExperimental
  ) => {
    onChange((prev) => ({
      ...prev,
      experimental: updater(prev.experimental ?? {}),
    }))
  }

  const updateCacheFile = (
    updater: (cf: SingboxCacheFile) => SingboxCacheFile
  ) => {
    updateExperimental((exp) => ({
      ...exp,
      cache_file: updater(exp.cache_file ?? {}),
    }))
  }

  const updateClashApi = (
    updater: (api: SingboxClashAPI) => SingboxClashAPI
  ) => {
    updateExperimental((exp) => {
      const nextApi = updater(exp.clash_api ?? {})
      const nextExp = { ...exp }
      if (Object.keys(nextApi).length > 0) {
        nextExp.clash_api = nextApi
      } else {
        delete nextExp.clash_api
      }
      return nextExp
    })
  }

  return (
    <div className='space-y-4'>
      {/* cache_file */}
      <div className='bg-card space-y-3 rounded-xl border p-4 shadow-xs'>
        <div className='flex items-center justify-between'>
          <div className='text-sm font-semibold'>缓存文件 (cache_file)</div>
          <Switch
            checked={Boolean(cacheFile.enabled)}
            onCheckedChange={(checked) =>
              updateCacheFile((cf) => ({ ...cf, enabled: checked }))
            }
          />
        </div>
        <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
          <div>
            <Label className='text-muted-foreground mb-1 block text-[11px]'>
              缓存路径 (path，可选)
            </Label>
            <Input
              value={cacheFile.path ?? ''}
              onChange={(e) =>
                updateCacheFile((cf) => {
                  const next = { ...cf }
                  if (e.target.value) {
                    next.path = e.target.value
                  } else {
                    delete next.path
                  }
                  return next
                })
              }
              className='h-8 font-mono text-xs'
              placeholder='cache.db'
            />
          </div>
          <div>
            <Label className='text-muted-foreground mb-1 block text-[11px]'>
              缓存标识 (cache_id，可选)
            </Label>
            <Input
              value={cacheFile.cache_id ?? ''}
              onChange={(e) =>
                updateCacheFile((cf) => {
                  const next = { ...cf }
                  if (e.target.value) {
                    next.cache_id = e.target.value
                  } else {
                    delete next.cache_id
                  }
                  return next
                })
              }
              className='h-8 font-mono text-xs'
              placeholder='default'
            />
          </div>
        </div>
        <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
          <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
            <Label className='text-xs font-medium'>
              持久化 FakeIP (store_fakeip)
            </Label>
            <Switch
              checked={Boolean(cacheFile.store_fakeip)}
              onCheckedChange={(checked) =>
                updateCacheFile((cf) => {
                  const next = { ...cf }
                  if (checked) {
                    next.store_fakeip = true
                  } else {
                    delete next.store_fakeip
                  }
                  return next
                })
              }
            />
          </div>
          <div className='flex items-center justify-between rounded-lg border px-3 py-2'>
            <Label className='text-xs font-medium'>
              缓存 DNS 响应 (store_rdrc)
            </Label>
            <Switch
              checked={Boolean(cacheFile.store_rdrc)}
              onCheckedChange={(checked) =>
                updateCacheFile((cf) => {
                  const next = { ...cf }
                  if (checked) {
                    next.store_rdrc = true
                  } else {
                    delete next.store_rdrc
                  }
                  return next
                })
              }
            />
          </div>
        </div>
      </div>

      {/* clash_api */}
      <div className='bg-card space-y-3 rounded-xl border p-4 shadow-xs'>
        <div className='flex items-center justify-between'>
          <div className='text-sm font-semibold'>Clash API (clash_api)</div>
          <span className='text-muted-foreground font-mono text-xs'>可选</span>
        </div>
        <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
          <div>
            <Label className='text-muted-foreground mb-1 block text-[11px]'>
              控制地址 (external_controller)
            </Label>
            <Input
              value={clashApi.external_controller ?? ''}
              onChange={(e) =>
                updateClashApi((api) => {
                  const next = { ...api }
                  if (e.target.value) {
                    next.external_controller = e.target.value
                  } else {
                    delete next.external_controller
                  }
                  return next
                })
              }
              className='h-8 font-mono text-xs'
              placeholder='127.0.0.1:9090'
            />
          </div>
          <div>
            <Label className='text-muted-foreground mb-1 block text-[11px]'>
              默认模式 (default_mode)
            </Label>
            <Input
              value={clashApi.default_mode ?? ''}
              onChange={(e) =>
                updateClashApi((api) => {
                  const next = { ...api }
                  if (e.target.value) {
                    next.default_mode = e.target.value
                  } else {
                    delete next.default_mode
                  }
                  return next
                })
              }
              className='h-8 font-mono text-xs'
              placeholder='rule'
            />
          </div>
          <div>
            <Label className='text-muted-foreground mb-1 block text-[11px]'>
              面板路径 (external_ui)
            </Label>
            <Input
              value={clashApi.external_ui ?? ''}
              onChange={(e) =>
                updateClashApi((api) => {
                  const next = { ...api }
                  if (e.target.value) {
                    next.external_ui = e.target.value
                  } else {
                    delete next.external_ui
                  }
                  return next
                })
              }
              className='h-8 font-mono text-xs'
              placeholder='ui'
            />
          </div>
          <div>
            <Label className='text-muted-foreground mb-1 block text-[11px]'>
              访问密钥 (secret)
            </Label>
            <Input
              value={clashApi.secret ?? ''}
              onChange={(e) =>
                updateClashApi((api) => {
                  const next = { ...api }
                  if (e.target.value) {
                    next.secret = e.target.value
                  } else {
                    delete next.secret
                  }
                  return next
                })
              }
              className='h-8 font-mono text-xs'
              placeholder='留空则无密钥'
            />
          </div>
        </div>
      </div>
    </div>
  )
}
