import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, createFileRoute, redirect } from '@tanstack/react-router'
import { Base64 } from 'js-base64'
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileStack,
  Loader2,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Trash2,
} from 'lucide-react'
import { QRCodeCanvas } from 'qrcode.react'
import { toast } from 'sonner'
import clashIcon from '@/assets/icons/clash_color.png'
import shadowrocketIcon from '@/assets/icons/shadowrocket_color.png'
import singboxIcon from '@/assets/icons/sing-box_color.png'
import uriIcon from '@/assets/icons/uri-color.svg'
import { useAuthStore } from '@/stores/auth-store'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { profileQueryFn } from '@/lib/profile'
import { cn } from '@/lib/utils'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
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
import { Skeleton } from '@/components/ui/skeleton'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  type AdminSubscribeFile,
  SubscriptionFormDialog,
} from '@/components/subscription/subscription-form-dialog'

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

// 「自动识别」的图标(lucide sparkles 轮廓),内联 data URI 以便和客户端图标一样用 <img>
const autoIcon =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%236366f1' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z'/%3E%3C/svg%3E"

type ImportTarget = 'sing-box' | 'clash' | 'shadowrocket'

type SubscriptionFormat = {
  key: string
  // 订阅地址里的 ?t= 值;后端 internal/handler/client_ua.go 解析,auto 按 User-Agent 判断客户端
  t: string
  label: string
  badge?: string
  icon: string
  hint: string
  imports: ImportTarget[]
}

const FORMATS: SubscriptionFormat[] = [
  {
    key: 'auto',
    t: 'auto',
    label: '自动识别',
    badge: '推荐',
    icon: autoIcon,
    hint: '一条链接通用：按客户端 User-Agent 自动下发 sing-box、Clash / Mihomo、Shadowrocket、v2rayN 等对应格式；无法识别时默认下发 sing-box 配置。',
    imports: ['sing-box', 'clash'],
  },
  {
    key: 'sing-box',
    t: 'sing-box',
    label: 'sing-box',
    badge: '主打',
    icon: singboxIcon,
    hint: '默认主打格式：可直接运行的完整 sing-box 1.14+ 配置，在官方客户端中作为「远程配置」导入；未设模板时使用内置分组与国内直连规则。',
    imports: ['sing-box'],
  },
  {
    key: 'clash',
    t: 'clash',
    label: 'Clash',
    icon: clashIcon,
    hint: 'Clash Verge Rev、mihomo Party、FlClash、ClashMetaForAndroid、ClashX Meta 等 Mihomo 内核客户端，包含完整分组与基础分流规则。',
    imports: ['clash'],
  },
  {
    key: 'shadowrocket',
    t: 'shadowrocket',
    label: 'Shadowrocket',
    icon: shadowrocketIcon,
    hint: '小火箭专用节点列表：可点击下方一键导入，或在 Shadowrocket 首页点右上角 +，类型选 Subscribe 粘贴链接保存（仅含节点，分流使用本地配置）。',
    imports: ['shadowrocket'],
  },
  {
    key: 'uri',
    t: 'v2ray',
    label: '通用 URI',
    icon: uriIcon,
    hint: 'Base64 编码的通用节点分享链接，v2rayN、v2rayNG、NekoBox、Hiddify、V2Box、Shadowrocket 等客户端均可导入（仅含节点，不含分组和规则）。',
    imports: [],
  },
]

const IMPORT_LABELS: Record<ImportTarget, string> = {
  'sing-box': '导入 sing-box',
  clash: '导入 Clash',
  shadowrocket: '导入 Shadowrocket',
}

function buildImportURL(
  target: ImportTarget,
  subscribeURL: string,
  name: string
) {
  if (target === 'clash') {
    return `clash://install-config?url=${encodeURIComponent(subscribeURL)}&name=${encodeURIComponent(name)}`
  }
  if (target === 'shadowrocket') {
    return `shadowrocket://add/sub://${Base64.encodeURI(subscribeURL)}?remark=${encodeURIComponent(name)}`
  }
  return `sing-box://import-remote-profile?url=${encodeURIComponent(subscribeURL)}#${encodeURIComponent(name)}`
}

type QrTarget = {
  url: string
  name: string
  formatLabel: string
}

type ExpiredCopyTarget = {
  url: string
  label: string
  name: string
  copyKey: string
}

function selectElementText(element: HTMLElement | null) {
  if (!element || typeof window === 'undefined') return
  const selection = window.getSelection()
  if (!selection) return
  const range = document.createRange()
  range.selectNodeContents(element)
  selection.removeAllRanges()
  selection.addRange(range)
}

function SubscriptionCardSkeleton() {
  return (
    <Card className='flex flex-col justify-between'>
      <CardHeader>
        <div className='flex items-start gap-3'>
          <Skeleton className='size-12 shrink-0 rounded-xl' />
          <div className='min-w-0 flex-1 space-y-2'>
            <Skeleton className='h-5 w-40' />
            <Skeleton className='h-4 w-56' />
          </div>
        </div>
      </CardHeader>
      <CardContent className='space-y-4'>
        <div className='flex items-center justify-end gap-2'>
          <Skeleton className='h-5 w-16 rounded-full' />
          <Skeleton className='h-4 w-28' />
        </div>
        <div className='flex flex-wrap gap-1.5'>
          <Skeleton className='h-7 w-24 rounded-md' />
          <Skeleton className='h-7 w-20 rounded-md' />
          <Skeleton className='h-7 w-24 rounded-md' />
        </div>
        <Skeleton className='h-16 w-full rounded-lg' />
        <Skeleton className='h-4 w-3/4' />
        <div className='grid grid-cols-2 gap-2'>
          <Skeleton className='h-8 w-full rounded-md' />
          <Skeleton className='h-8 w-full rounded-md' />
        </div>
      </CardContent>
    </Card>
  )
}

function SubscriptionPage() {
  const queryClient = useQueryClient()
  const { auth } = useAuthStore()
  const [qrTarget, setQrTarget] = useState<QrTarget | null>(null)
  const [expiredCopyTarget, setExpiredCopyTarget] =
    useState<ExpiredCopyTarget | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [selectedFormats, setSelectedFormats] = useState<
    Record<number, string>
  >({})
  const [formDialogOpen, setFormDialogOpen] = useState(false)
  const [editingFile, setEditingFile] = useState<AdminSubscribeFile | null>(
    null
  )
  const [deletingFile, setDeletingFile] = useState<SubscribeFile | null>(null)

  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: profileQueryFn,
    enabled: Boolean(auth.accessToken),
    staleTime: 5 * 60 * 1000,
  })

  const isAdmin = Boolean(profile?.is_admin)

  const { data: adminFilesData, isPending: isAdminFilesPending } = useQuery({
    queryKey: ['admin-subscribe-files'],
    queryFn: async () => {
      const response = await api.get('/api/admin/subscribe-files')
      return response.data as { files: AdminSubscribeFile[] }
    },
    enabled: Boolean(auth.accessToken) && isAdmin,
    staleTime: 60 * 1000,
  })

  const adminFilesById = useMemo(() => {
    const map = new Map<number, AdminSubscribeFile>()
    for (const file of adminFilesData?.files ?? []) {
      map.set(file.id, file)
    }
    return map
  }, [adminFilesData?.files])

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/api/admin/subscribe-files/${id}`)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
      void queryClient.invalidateQueries({
        queryKey: ['admin-subscribe-files'],
      })
      toast.success('订阅已删除')
      setDeletingFile(null)
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

  const handleOpenCreate = () => {
    setEditingFile(null)
    setFormDialogOpen(true)
  }

  const handleOpenEdit = (file: SubscribeFile) => {
    const adminDetail = adminFilesById.get(file.id)
    setEditingFile(
      adminDetail ?? {
        id: file.id,
        name: file.name,
        description: file.description,
        type: file.type,
        filename: file.filename,
        expire_at: file.expire_at ?? null,
        template_filename: '',
        selected_tags: [],
        selected_node_ids: [],
        all_nodes: false,
        custom_short_code: file.custom_short_code ?? '',
        raw_output: Boolean(file.raw_output),
        created_at: file.created_at,
        updated_at: file.updated_at,
      }
    )
    setFormDialogOpen(true)
  }

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const clearCopiedState = (targetKey?: string) => {
    if (targetKey && copiedKey !== targetKey) return
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
    setCopiedKey(null)
  }

  const {
    data: subscribeFilesData,
    isPending: isSubscriptionsPending,
    isError: isSubscriptionsError,
    isFetching: isSubscriptionsFetching,
    refetch: refetchSubscriptions,
  } = useQuery({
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
    const fileCode = file.custom_short_code || file.file_short_code
    if (!fileCode || !userShortCode) {
      return ''
    }
    const url = new URL(`/${fileCode}${userShortCode}`, baseURL)
    if (clientType) {
      url.searchParams.set('t', clientType)
    }
    return url.toString()
  }

  const handleCopy = async (urlText: string, label: string, key: string) => {
    let copied = false
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(urlText)
        copied = true
      } catch {
        // fall through to execCommand fallback
      }
    }

    if (!copied && typeof document !== 'undefined') {
      const textarea = document.createElement('textarea')
      textarea.value = urlText
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.top = '-9999px'
      textarea.style.left = '-9999px'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.focus()
      textarea.select()
      try {
        copied = document.execCommand('copy')
      } catch {
        copied = false
      } finally {
        document.body.removeChild(textarea)
      }
    }

    if (copied) {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
      setCopiedKey(key)
      copyTimerRef.current = setTimeout(() => {
        setCopiedKey(null)
        copyTimerRef.current = null
      }, 2000)
      toast.success(`${label}已复制`)
      return
    }

    toast.error('复制失败，请点击链接全选后手动复制')
  }

  const pressable =
    'transition-transform hover:-translate-y-0.5 hover:shadow-md active:translate-y-0.5 active:scale-95'

  return (
    <div className='bg-background min-h-svh'>
      <main className='mx-auto w-full max-w-5xl px-4 py-8 pt-24 sm:px-6'>
        <div className='flex flex-wrap items-start justify-between gap-4'>
          <section className='space-y-2'>
            <h1 className='text-3xl font-semibold tracking-tight'>订阅中心</h1>
            <p className='text-muted-foreground text-sm'>
              以 sing-box 1.14+ 为主，同时兼容 Clash / Mihomo、Shadowrocket、
              v2rayN 通用 URI
              等多客户端；默认「自动识别」一条通用，无法识别时默认下发 sing-box
              配置。
            </p>
          </section>
          {isAdmin && (
            <div className='flex shrink-0 flex-wrap items-center gap-2'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                className='h-9 shrink-0'
                asChild
              >
                <Link to='/templates-v3'>
                  <FileStack className='mr-1.5 size-4' />
                  sing-box 模板
                </Link>
              </Button>
              <Button
                type='button'
                size='sm'
                className='h-9 shrink-0'
                onClick={handleOpenCreate}
              >
                <Plus className='mr-1.5 size-4' />
                新建订阅
              </Button>
            </div>
          )}
        </div>

        <section className='mt-8 grid grid-cols-1 gap-6 md:grid-cols-2'>
          {isSubscriptionsPending ? (
            <>
              <SubscriptionCardSkeleton />
              <SubscriptionCardSkeleton />
            </>
          ) : isSubscriptionsError ? (
            <Alert variant='destructive' className='md:col-span-2'>
              <AlertCircle />
              <AlertTitle>加载订阅链接失败</AlertTitle>
              <AlertDescription className='w-full sm:flex sm:items-center sm:justify-between sm:gap-4'>
                <span>无法获取订阅列表，请检查网络连接后重试。</span>
                <Button
                  size='sm'
                  variant='outline'
                  className='mt-2 shrink-0 sm:mt-0'
                  disabled={isSubscriptionsFetching}
                  onClick={() => refetchSubscriptions()}
                >
                  <RefreshCw
                    className={cn(
                      'mr-2 size-4',
                      isSubscriptionsFetching && 'animate-spin'
                    )}
                  />
                  重试
                </Button>
              </AlertDescription>
            </Alert>
          ) : subscribeFiles.length === 0 ? (
            <Card className='w-full border-dashed shadow-none md:col-span-2'>
              <CardHeader className='flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between'>
                <div className='space-y-1.5'>
                  <CardTitle>暂无可用订阅</CardTitle>
                  <CardDescription>
                    {isAdmin
                      ? '当前尚未创建订阅，点击「新建订阅」即可快速创建聚合订阅链接。'
                      : '管理员尚未为您分配订阅链接，请联系管理员进行分配。'}
                  </CardDescription>
                </div>
                {isAdmin && (
                  <Button
                    type='button'
                    size='sm'
                    className='w-fit shrink-0'
                    onClick={handleOpenCreate}
                  >
                    <Plus className='mr-1.5 size-4' />
                    新建订阅
                  </Button>
                )}
              </CardHeader>
            </Card>
          ) : (
            subscribeFiles.map((file) => {
              const adminDetail = isAdmin
                ? adminFilesById.get(file.id)
                : undefined
              const scopeBadgeLabel = adminDetail
                ? adminDetail.all_nodes
                  ? '全部节点'
                  : adminDetail.selected_node_ids.length > 0
                    ? `指定节点 (${adminDetail.selected_node_ids.length})`
                    : adminDetail.selected_tags.length > 0
                      ? `按标签 (${adminDetail.selected_tags.length})`
                      : null
                : null
              const format = file.raw_output
                ? null
                : (FORMATS.find((f) => f.key === selectedFormats[file.id]) ??
                  FORMATS[0])
              const subscribeURL = buildSubscriptionURL(file, format?.t)
              const isUrlBlocked = !subscribeURL
              const isExpired = Boolean(
                file.expire_at && new Date(file.expire_at) < new Date()
              )
              const updatedLabel = file.updated_at
                ? dateFormatter.format(new Date(file.updated_at))
                : null
              const cardCopyKey = `card-${file.id}`
              const isCopied = copiedKey === cardCopyKey
              const copyLabel = format ? `${format.label}订阅链接` : '订阅链接'
              const formatLabel = format ? format.label : '原始订阅'
              const isQrDisabled = isExpired || isUrlBlocked
              const isImportDisabled = isExpired || isUrlBlocked

              return (
                <Card
                  key={file.id}
                  className={cn(
                    'flex flex-col justify-between transition-opacity',
                    isExpired && 'opacity-75'
                  )}
                >
                  <CardHeader>
                    <div className='flex items-start gap-3 overflow-hidden'>
                      <button
                        type='button'
                        disabled={isQrDisabled}
                        onClick={() => {
                          if (!isQrDisabled) {
                            setQrTarget({
                              url: subscribeURL,
                              name: file.name,
                              formatLabel,
                            })
                          }
                        }}
                        className={cn(
                          'flex size-12 shrink-0 items-center justify-center rounded-xl transition-all',
                          isQrDisabled
                            ? 'bg-muted text-muted-foreground cursor-not-allowed'
                            : 'bg-primary/10 text-primary hover:bg-primary/20 cursor-pointer hover:scale-110 active:scale-95'
                        )}
                        title={
                          isExpired
                            ? '订阅已过期，无法展示二维码'
                            : isUrlBlocked
                              ? '短链接未就绪'
                              : '点击显示二维码'
                        }
                      >
                        <QrCode className='size-6' />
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
                      {isAdmin ? (
                        <div className='flex shrink-0 items-center gap-1'>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                type='button'
                                variant='ghost'
                                size='icon'
                                className='size-8'
                                aria-label={`编辑订阅 ${file.name}`}
                                disabled={isAdminFilesPending}
                                onClick={() => handleOpenEdit(file)}
                              >
                                <Pencil className='size-4' />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>编辑订阅</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                type='button'
                                variant='ghost'
                                size='icon'
                                className='text-muted-foreground hover:text-destructive size-8'
                                aria-label={`删除订阅 ${file.name}`}
                                onClick={() => setDeletingFile(file)}
                              >
                                <Trash2 className='size-4' />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>删除订阅</TooltipContent>
                          </Tooltip>
                        </div>
                      ) : null}
                    </div>
                  </CardHeader>
                  <CardContent className='space-y-4'>
                    <div className='flex flex-wrap items-center justify-end gap-2'>
                      {scopeBadgeLabel ? (
                        <Badge variant='secondary' className='text-xs'>
                          {scopeBadgeLabel}
                        </Badge>
                      ) : null}
                      {adminDetail?.template_filename ? (
                        <Badge variant='outline' className='text-xs'>
                          模板: {adminDetail.template_filename}
                        </Badge>
                      ) : null}
                      {file.expire_at ? (
                        isExpired ? (
                          <Badge variant='destructive'>已过期</Badge>
                        ) : (
                          <Badge variant='outline'>
                            到期:{' '}
                            {dateFormatter.format(new Date(file.expire_at))}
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

                    {isExpired ? (
                      <Alert
                        variant='destructive'
                        className='bg-destructive/5 border-destructive/30 py-2.5'
                      >
                        <AlertTriangle />
                        <AlertDescription className='text-xs'>
                          该订阅已过期，服务端将拒绝拉取。请联系管理员续期。
                        </AlertDescription>
                      </Alert>
                    ) : null}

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
                              onClick={() => {
                                clearCopiedState(cardCopyKey)
                                setSelectedFormats((prev) => ({
                                  ...prev,
                                  [file.id]: f.key,
                                }))
                              }}
                              className={cn(
                                'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
                                active
                                  ? 'border-primary bg-primary/10 text-primary'
                                  : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'
                              )}
                            >
                              <img src={f.icon} alt='' className='size-3.5' />
                              {f.label}
                              {f.badge ? (
                                <span className='text-[10px] opacity-70'>
                                  {f.badge}
                                </span>
                              ) : null}
                            </button>
                          )
                        })}
                      </div>
                    ) : null}

                    {isUrlBlocked ? (
                      <Alert variant='destructive' className='py-2.5'>
                        <AlertCircle />
                        <AlertTitle className='text-xs'>
                          订阅短链接未就绪
                        </AlertTitle>
                        <AlertDescription className='mt-1 text-xs'>
                          请先在个人设置或系统设置中启用短链接后刷新页面。
                        </AlertDescription>
                      </Alert>
                    ) : (
                      <div
                        onClick={(event) => {
                          if (isExpired) return
                          const codeEl =
                            event.currentTarget.querySelector('code')
                          selectElementText(codeEl)
                        }}
                        title={isExpired ? undefined : '点击全选订阅链接'}
                        className={cn(
                          'bg-muted/40 relative rounded-lg border p-3 font-mono text-xs break-all shadow-inner transition-colors sm:text-sm',
                          isExpired
                            ? 'text-muted-foreground opacity-70 select-none'
                            : 'group hover:border-primary/50 cursor-pointer pt-6'
                        )}
                      >
                        {!isExpired ? (
                          <span className='text-muted-foreground group-hover:text-primary absolute top-1.5 right-2.5 font-sans text-[10px] transition-colors select-none'>
                            点击全选
                          </span>
                        ) : null}
                        <code
                          className={cn(
                            'block leading-relaxed',
                            !isExpired && 'select-all'
                          )}
                        >
                          {subscribeURL}
                        </code>
                      </div>
                    )}

                    {format ? (
                      <p className='text-muted-foreground text-xs leading-relaxed'>
                        {format.hint}
                      </p>
                    ) : null}

                    <div className='grid grid-cols-2 gap-2'>
                      <Button
                        size='sm'
                        variant={isExpired ? 'outline' : 'default'}
                        disabled={isUrlBlocked}
                        className={cn('w-full', !isUrlBlocked && pressable)}
                        onClick={() => {
                          if (isExpired) {
                            setExpiredCopyTarget({
                              url: subscribeURL,
                              label: copyLabel,
                              name: file.name,
                              copyKey: cardCopyKey,
                            })
                            return
                          }
                          void handleCopy(subscribeURL, copyLabel, cardCopyKey)
                        }}
                      >
                        {isCopied ? (
                          <>
                            <Check className='mr-2 size-4' />
                            已复制
                          </>
                        ) : (
                          <>
                            <Copy className='mr-2 size-4' />
                            复制链接
                          </>
                        )}
                      </Button>
                      <Button
                        size='sm'
                        variant='outline'
                        disabled={isQrDisabled}
                        className={cn('w-full', !isQrDisabled && pressable)}
                        onClick={() =>
                          setQrTarget({
                            url: subscribeURL,
                            name: file.name,
                            formatLabel,
                          })
                        }
                      >
                        <QrCode className='mr-2 size-4' />
                        二维码
                      </Button>
                      {format?.imports.map((target) => {
                        const spanClass =
                          format.imports.length === 1
                            ? 'col-span-2 w-full'
                            : 'w-full'
                        return isImportDisabled ? (
                          <Button
                            key={target}
                            size='sm'
                            variant='secondary'
                            disabled
                            className={spanClass}
                          >
                            <Download className='mr-2 size-4' />
                            {IMPORT_LABELS[target]}
                          </Button>
                        ) : (
                          <Button
                            key={target}
                            size='sm'
                            variant='secondary'
                            className={cn(spanClass, pressable)}
                            asChild
                          >
                            <a
                              href={buildImportURL(
                                target,
                                subscribeURL,
                                file.name
                              )}
                            >
                              <Download className='mr-2 size-4' />
                              {IMPORT_LABELS[target]}
                            </a>
                          </Button>
                        )
                      })}
                    </div>
                  </CardContent>
                </Card>
              )
            })
          )}
        </section>
      </main>

      <Dialog
        open={Boolean(qrTarget)}
        onOpenChange={(open) => {
          if (!open) {
            clearCopiedState('qr-dialog')
            setQrTarget(null)
          }
        }}
      >
        <DialogContent className='sm:max-w-sm'>
          <DialogHeader>
            <div className='flex flex-wrap items-center gap-2 pr-6'>
              <DialogTitle className='truncate'>
                {qrTarget?.name ?? '订阅二维码'}
              </DialogTitle>
              {qrTarget ? (
                <Badge variant='secondary' className='shrink-0'>
                  {qrTarget.formatLabel}
                </Badge>
              ) : null}
            </div>
            <DialogDescription>
              使用手机扫描二维码快速导入订阅链接。
            </DialogDescription>
          </DialogHeader>
          {qrTarget ? (
            <div className='flex flex-col items-center gap-4'>
              <div className='rounded-xl border bg-white p-4 shadow-inner'>
                <QRCodeCanvas
                  value={qrTarget.url}
                  size={220}
                  level='M'
                  includeMargin
                />
              </div>
              <div
                onClick={(event) => {
                  const codeEl = event.currentTarget.querySelector('code')
                  selectElementText(codeEl)
                }}
                title='点击全选订阅链接'
                className='bg-muted/40 group hover:border-primary/50 relative w-full cursor-pointer rounded-lg border p-3 pt-6 font-mono text-xs break-all shadow-inner transition-colors'
              >
                <span className='text-muted-foreground group-hover:text-primary absolute top-1.5 right-2.5 font-sans text-[10px] transition-colors select-none'>
                  点击全选
                </span>
                <code className='text-foreground block leading-relaxed select-all'>
                  {qrTarget.url}
                </code>
              </div>
              <Button
                size='sm'
                className={cn('w-full', pressable)}
                onClick={() =>
                  void handleCopy(
                    qrTarget.url,
                    `${qrTarget.name} (${qrTarget.formatLabel})`,
                    'qr-dialog'
                  )
                }
              >
                {copiedKey === 'qr-dialog' ? (
                  <>
                    <Check className='mr-2 size-4' />
                    已复制
                  </>
                ) : (
                  <>
                    <Copy className='mr-2 size-4' />
                    复制链接
                  </>
                )}
              </Button>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(expiredCopyTarget)}
        onOpenChange={(open) => {
          if (!open) {
            setExpiredCopyTarget(null)
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认复制已过期的订阅链接？</AlertDialogTitle>
            <AlertDialogDescription>
              订阅「{expiredCopyTarget?.name}
              」已过期，服务端将拒绝使用该链接拉取配置。建议先联系管理员续期；如果仍需排查或备份，可以继续复制。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!expiredCopyTarget) return
                const target = expiredCopyTarget
                setExpiredCopyTarget(null)
                void handleCopy(target.url, target.label, target.copyKey)
              }}
            >
              仍要复制
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {isAdmin ? (
        <>
          <SubscriptionFormDialog
            open={formDialogOpen}
            onOpenChange={(open) => {
              setFormDialogOpen(open)
              if (!open) {
                setEditingFile(null)
              }
            }}
            editingFile={editingFile}
          />

          <AlertDialog
            open={Boolean(deletingFile)}
            onOpenChange={(open) => {
              if (!open && !deleteMutation.isPending) {
                setDeletingFile(null)
              }
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>确认删除订阅？</AlertDialogTitle>
                <AlertDialogDescription>
                  确定要删除订阅「{deletingFile?.name}
                  」吗？删除后订阅文件将被移除，已分配给用户的订阅链接将失效，此操作不可撤销。
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={deleteMutation.isPending}>
                  取消
                </AlertDialogCancel>
                <AlertDialogAction
                  disabled={deleteMutation.isPending}
                  className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
                  onClick={(event) => {
                    event.preventDefault()
                    if (!deletingFile) return
                    deleteMutation.mutate(deletingFile.id)
                  }}
                >
                  {deleteMutation.isPending ? (
                    <>
                      <Loader2 className='mr-2 size-4 animate-spin' />
                      删除中...
                    </>
                  ) : (
                    '确认删除'
                  )}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </>
      ) : null}
    </div>
  )
}
