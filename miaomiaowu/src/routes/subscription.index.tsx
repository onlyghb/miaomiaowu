import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, redirect } from '@tanstack/react-router'
import {
  Copy,
  Download,
  Monitor,
  Network,
  QrCode,
  Smartphone,
} from 'lucide-react'
import { QRCodeCanvas } from 'qrcode.react'
import { toast } from 'sonner'
import clashIcon from '@/assets/icons/clash_color.png'
import shadowrocketIcon from '@/assets/icons/shadowrocket_color.png'
import singboxIcon from '@/assets/icons/sing-box_color.png'
import uriIcon from '@/assets/icons/uri-color.svg'
import { useAuthStore } from '@/stores/auth-store'
import { api } from '@/lib/api'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

export const Route = createFileRoute('/subscription/')({
  beforeLoad: () => {
    const token = useAuthStore.getState().auth.accessToken
    if (!token) {
      throw redirect({ to: '/' })
    }
  },
  component: SubscriptionPage,
})

type SubscribeFile = {
  id: number
  name: string
  description: string
  type: string
  filename: string
  file_short_code?: string
  custom_short_code?: string
  raw_output?: boolean
  expire_at?: string | null
  created_at: string
  updated_at: string
  latest_version?: number
}

const ICON_MAP: Record<string, any> = {
  clash: Smartphone,
  'openclash-redirhost': Network,
  'openclash-fakeip': Monitor,
}

// 「自动识别」的图标(lucide sparkles 轮廓),内联 data URI 以便和客户端图标一样用 <img>
const autoIcon =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%236366f1' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z'/%3E%3C/svg%3E"

type ImportTarget = 'clash' | 'sing-box'

type SubscriptionFormat = {
  key: string
  // 订阅地址里的 ?t= 值;后端 internal/handler/client_ua.go 解析,auto 按 User-Agent 判断客户端
  t: string
  label: string
  icon: string
  hint: string
  // 能一键唤起导入的客户端(URL Scheme)
  imports: ImportTarget[]
}

// 只保留常用的几种。其他客户端(Surge / Loon / Quantumult X / Stash 等)用「自动识别」链接同样能拿到各自格式,
// 以前复制过的 ?t=xxx 链接也都照常可用。
const FORMATS: SubscriptionFormat[] = [
  {
    key: 'auto',
    t: 'auto',
    label: '自动识别',
    icon: autoIcon,
    hint: '一条链接通用：Clash / mihomo、sing-box、Shadowrocket、v2rayN 等客户端会各自拿到对应格式；识别不出的客户端按 Clash 下发。',
    imports: ['clash', 'sing-box'],
  },
  {
    key: 'clash',
    t: 'clash',
    label: 'Clash',
    icon: clashIcon,
    hint: 'Clash Verge、mihomo Party、FlClash、ClashX 等 Clash / mihomo 内核客户端。',
    imports: ['clash'],
  },
  {
    key: 'sing-box',
    t: 'sing-box',
    label: 'sing-box',
    icon: singboxIcon,
    hint: '可直接运行的完整 sing-box 配置，在官方客户端中作为「远程配置」导入。没设 sing-box 模板时使用内置的基础分组与国内直连规则。',
    imports: ['sing-box'],
  },
  {
    key: 'shadowrocket',
    t: 'shadowrocket',
    label: 'Shadowrocket',
    icon: shadowrocketIcon,
    hint: '在 Shadowrocket 首页点右上角 +，类型选 Subscribe，粘贴链接后保存。只含节点，分流规则使用 Shadowrocket 当前的配置。',
    imports: [],
  },
  {
    key: 'uri',
    t: 'v2ray',
    label: '通用 URI',
    icon: uriIcon,
    hint: 'Base64 编码的节点分享链接列表，v2rayN、NekoBox、Hiddify 等客户端都能导入；只有节点，不含分组和规则。',
    imports: [],
  },
]

const IMPORT_LABELS: Record<ImportTarget, string> = {
  clash: '导入 Clash',
  'sing-box': '导入 sing-box',
}

// 一键导入时把网页上的订阅名一起带过去,客户端里直接显示这个名字。
// 不支持 name 的客户端(如 FlClash)会改读订阅响应头里的名称(后端 subscription_name_header.go)。
function buildImportURL(
  target: ImportTarget,
  subscribeURL: string,
  name: string
) {
  if (target === 'sing-box') {
    // sing-box 官方客户端规定的远程配置导入 Scheme,名称放在 # 后
    return `sing-box://import-remote-profile?url=${encodeURIComponent(subscribeURL)}#${encodeURIComponent(name)}`
  }
  // Clash Verge Rev / mihomo Party 等支持 name 参数
  return `clash://install-config?url=${encodeURIComponent(subscribeURL)}&name=${encodeURIComponent(name)}`
}

function SubscriptionPage() {
  const { auth } = useAuthStore()
  const [qrValue, setQrValue] = useState<string | null>(null)
  // 每个订阅当前选中的格式,默认「自动识别」
  const [selectedFormats, setSelectedFormats] = useState<
    Record<number, string>
  >({})

  const { data: subscribeFilesData } = useQuery({
    queryKey: ['user-subscriptions'],
    queryFn: async () => {
      const response = await api.get('/api/subscriptions')
      return response.data as {
        subscriptions: SubscribeFile[]
        user_short_code: string
      }
    },
    enabled: Boolean(auth.accessToken),
    staleTime: 60 * 1000,
  })

  const subscribeFiles = subscribeFilesData?.subscriptions ?? []
  const userShortCode = subscribeFilesData?.user_short_code ?? ''

  // 只有当订阅数据已加载且 userShortCode 为空时（短链接未启用）才需要获取 token
  const { data: tokenData } = useQuery({
    queryKey: ['user-token'],
    queryFn: async () => {
      const response = await api.get('/api/user/token')
      return response.data as { token: string }
    },
    enabled:
      Boolean(auth.accessToken) &&
      subscribeFilesData !== undefined &&
      !userShortCode,
    staleTime: 5 * 60 * 1000,
  })

  const userToken = tokenData?.token ?? ''

  const dateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat('zh-CN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        hour12: false,
      }),
    []
  )

  const baseURL =
    api.defaults.baseURL ??
    (typeof window !== 'undefined'
      ? `${window.location.protocol}//${window.location.host}`
      : 'http://localhost:8080')

  const buildSubscriptionURL = (file: SubscribeFile, clientType?: string) => {
    // 自定义短码或文件短码 + 用户短码 → 组合短链接
    const fileCode = file.custom_short_code || file.file_short_code
    if (fileCode && userShortCode) {
      const url = new URL(`/${fileCode}${userShortCode}`, baseURL)
      if (clientType) {
        url.searchParams.set('t', clientType)
      }
      return url.toString()
    }

    // 否则用完整地址 + 用户 token 鉴权
    const url = new URL('/api/clash/subscribe', baseURL)
    url.searchParams.set('filename', file.filename)
    if (clientType) {
      url.searchParams.set('t', clientType)
    }
    if (userToken) {
      url.searchParams.set('token', userToken)
    }
    return url.toString()
  }

  const handleCopy = async (urlText: string, label: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(urlText)
        toast.success(`${label}已复制`)
        return
      } catch (_) {
        // fall through
      }
    }
    toast.error('复制失败(需要https)，请手动复制')
  }

  const pressable =
    'transition-transform hover:-translate-y-0.5 hover:shadow-md active:translate-y-0.5 active:scale-95'

  return (
    <div className='bg-background min-h-svh'>
      <main className='mx-auto w-full max-w-5xl px-4 py-8 pt-24 sm:px-6'>
        <section className='space-y-2 text-center sm:text-left'>
          <h1 className='text-3xl font-semibold tracking-tight'>订阅链接</h1>
          <p className='text-muted-foreground text-sm'>
            默认的「自动识别」链接一条通用，客户端会自动拿到适合自己的格式；也可以切换成指定格式。
          </p>
        </section>

        <section className='mt-8 grid grid-cols-1 gap-6 md:grid-cols-2'>
          {subscribeFiles.length === 0 ? (
            <Card className='w-full border-dashed shadow-none md:col-span-2'>
              <CardHeader>
                <CardTitle>暂无可用订阅</CardTitle>
                <CardDescription>
                  管理员尚未为您分配订阅链接，请联系管理员进行分配。
                </CardDescription>
              </CardHeader>
            </Card>
          ) : null}

          {subscribeFiles.map((file) => {
            const Icon = ICON_MAP[file.name] ?? QrCode
            // 原样输出的订阅(非 Clash 配置)不做格式转换,只有一条原始链接
            const format = file.raw_output
              ? null
              : (FORMATS.find((f) => f.key === selectedFormats[file.id]) ??
                FORMATS[0])
            const subscribeURL = buildSubscriptionURL(file, format?.t)
            const updatedLabel = file.updated_at
              ? dateFormatter.format(new Date(file.updated_at))
              : null

            return (
              <Card key={file.id} className='flex flex-col justify-between'>
                <CardHeader>
                  <div className='flex items-start gap-3 overflow-hidden'>
                    <button
                      onClick={() => setQrValue(subscribeURL)}
                      className='bg-primary/10 text-primary hover:bg-primary/20 flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-xl transition-all hover:scale-110 active:scale-95'
                      title='点击显示二维码'
                    >
                      <Icon className='size-6' />
                    </button>
                    <div className='min-w-0 flex-1 space-y-1 text-left'>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <CardTitle className='truncate text-lg'>
                            {file.name}
                          </CardTitle>
                        </TooltipTrigger>
                        <TooltipContent>{file.name}</TooltipContent>
                      </Tooltip>
                      <CardDescription>
                        {file.description || '—'}
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className='space-y-4'>
                  <div className='flex flex-wrap items-center justify-end gap-2'>
                    {file.expire_at ? (
                      new Date(file.expire_at) < new Date() ? (
                        <Badge variant='destructive'>已过期</Badge>
                      ) : (
                        <Badge variant='outline'>
                          到期: {dateFormatter.format(new Date(file.expire_at))}
                        </Badge>
                      )
                    ) : (
                      <Badge
                        variant='outline'
                        className='text-muted-foreground'
                      >
                        永久有效
                      </Badge>
                    )}
                    {updatedLabel ? (
                      <p className='text-muted-foreground text-xs'>
                        {updatedLabel}
                      </p>
                    ) : null}
                    {file.latest_version ? (
                      <Badge variant='secondary' className='text-xs'>
                        v{file.latest_version}
                      </Badge>
                    ) : null}
                  </div>

                  {format ? (
                    <div
                      className='flex flex-wrap gap-1.5'
                      role='radiogroup'
                      aria-label='订阅格式'
                    >
                      {FORMATS.map((f) => {
                        const active = f.key === format.key
                        return (
                          <button
                            key={f.key}
                            type='button'
                            role='radio'
                            aria-checked={active}
                            onClick={() =>
                              setSelectedFormats((prev) => ({
                                ...prev,
                                [file.id]: f.key,
                              }))
                            }
                            className={cn(
                              'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                              active
                                ? 'border-primary bg-primary/10 text-primary'
                                : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'
                            )}
                          >
                            <img src={f.icon} alt='' className='size-3.5' />
                            {f.label}
                            {f.key === 'auto' ? (
                              <span className='text-[10px] opacity-70'>
                                推荐
                              </span>
                            ) : null}
                          </button>
                        )
                      })}
                    </div>
                  ) : null}

                  <div className='bg-muted/40 rounded-lg border p-3 font-mono text-xs break-all shadow-inner sm:text-sm'>
                    {subscribeURL}
                  </div>
                  {format ? (
                    <p className='text-muted-foreground text-xs leading-relaxed'>
                      {format.hint}
                    </p>
                  ) : null}

                  <div className='grid grid-cols-2 gap-2'>
                    <Button
                      size='sm'
                      className={cn('w-full', pressable)}
                      onClick={() =>
                        handleCopy(
                          subscribeURL,
                          format ? `${format.label}订阅链接` : '订阅链接'
                        )
                      }
                    >
                      <Copy className='mr-2 size-4' />
                      复制链接
                    </Button>
                    <Button
                      size='sm'
                      variant='outline'
                      className={cn('w-full', pressable)}
                      onClick={() => setQrValue(subscribeURL)}
                    >
                      <QrCode className='mr-2 size-4' />
                      二维码
                    </Button>
                    {format?.imports.map((target) => (
                      <Button
                        key={target}
                        size='sm'
                        variant='secondary'
                        className={cn(
                          'w-full',
                          pressable,
                          format.imports.length === 1 && 'col-span-2'
                        )}
                        asChild
                      >
                        <a
                          href={buildImportURL(target, subscribeURL, file.name)}
                        >
                          <Download className='mr-2 size-4' />
                          {IMPORT_LABELS[target]}
                        </a>
                      </Button>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </section>
      </main>

      <Dialog
        open={Boolean(qrValue)}
        onOpenChange={(open) => {
          if (!open) {
            setQrValue(null)
          }
        }}
      >
        <DialogContent className='sm:max-w-sm'>
          <DialogHeader>
            <DialogTitle>订阅二维码</DialogTitle>
            <DialogDescription>
              使用手机扫描二维码快速导入订阅链接。
            </DialogDescription>
          </DialogHeader>
          {qrValue ? (
            <div className='flex flex-col items-center gap-4'>
              <div className='rounded-xl border bg-white p-4 shadow-inner'>
                <QRCodeCanvas
                  value={qrValue}
                  size={220}
                  level='M'
                  includeMargin
                />
              </div>
              <div className='text-muted-foreground text-center font-mono text-xs break-all'>
                {qrValue}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
