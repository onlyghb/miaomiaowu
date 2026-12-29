import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Link,
  createFileRoute,
  redirect,
  useNavigate,
} from '@tanstack/react-router'
import {
  AlertCircle,
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileStack,
  Monitor,
  Network,
  QrCode,
  RefreshCw,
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
import { Separator } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

const SubscribeFilesView = lazy(() =>
  import('@/features/subscribe-files/subscribe-files-view').then((m) => ({
    default: m.SubscribeFilesView,
  }))
)

const GeneratorView = lazy(() =>
  import('@/features/generator/generator-view').then((m) => ({
    default: m.GeneratorView,
  }))
)

type SubscriptionWorkspaceTab = 'links' | 'manage' | 'generate'

type SubscriptionSearch = {
  tab?: SubscriptionWorkspaceTab
  mode?: 'aggregate'
  highlight?: string
  [key: string]: unknown
}

function parseWorkspaceTab(
  value: unknown
): SubscriptionWorkspaceTab | undefined {
  if (value === 'links' || value === 'manage' || value === 'generate') {
    return value
  }
  return undefined
}

export const Route = createFileRoute('/subscription/')({
  beforeLoad: () => {
    const token = useAuthStore.getState().auth.accessToken
    if (!token) {
      throw redirect({ to: '/' })
    }
  },
  validateSearch: (search: Record<string, unknown>): SubscriptionSearch => ({
    ...search,
    tab: parseWorkspaceTab(search.tab),
    mode: search.mode === 'aggregate' ? 'aggregate' : undefined,
    highlight:
      typeof search.highlight === 'string' && search.highlight.trim()
        ? search.highlight.trim()
        : undefined,
  }),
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
          <Skeleton className='h-5 w-10 rounded-full' />
        </div>
        <div className='flex flex-wrap gap-1.5'>
          <Skeleton className='h-7 w-24 rounded-md' />
          <Skeleton className='h-7 w-16 rounded-md' />
          <Skeleton className='h-7 w-20 rounded-md' />
          <Skeleton className='h-7 w-24 rounded-md' />
        </div>
        <Skeleton className='h-16 w-full rounded-lg' />
        <Skeleton className='h-4 w-3/4' />
        <div className='grid grid-cols-2 gap-2'>
          <Skeleton className='h-8 w-full rounded-md' />
          <Skeleton className='h-8 w-full rounded-md' />
          <Skeleton className='h-8 w-full rounded-md' />
          <Skeleton className='h-8 w-full rounded-md' />
        </div>
      </CardContent>
    </Card>
  )
}

function TabPanelFallback() {
  return (
    <div className='space-y-4'>
      <Skeleton className='h-24 w-full' />
      <Skeleton className='h-64 w-full' />
    </div>
  )
}

function SubscriptionPage() {
  const { auth } = useAuthStore()
  const navigate = useNavigate()
  const search = Route.useSearch()
  const [qrTarget, setQrTarget] = useState<QrTarget | null>(null)
  const [expiredCopyTarget, setExpiredCopyTarget] =
    useState<ExpiredCopyTarget | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // 每个订阅当前选中的格式,默认「自动识别」
  const [selectedFormats, setSelectedFormats] = useState<
    Record<number, string>
  >({})

  const { data: profile } = useQuery({
    queryKey: ['profile'],
    queryFn: profileQueryFn,
    enabled: Boolean(auth.accessToken),
    staleTime: 5 * 60 * 1000,
  })

  const isAdmin = Boolean(profile?.is_admin)
  const activeTab: SubscriptionWorkspaceTab = isAdmin
    ? (search.tab ?? 'links')
    : 'links'

  const [mountedTabs, setMountedTabs] = useState<Set<SubscriptionWorkspaceTab>>(
    () => new Set(['links'])
  )

  useEffect(() => {
    if (!isAdmin) return
    setMountedTabs((prev) => {
      if (prev.has(activeTab)) return prev
      const next = new Set(prev)
      next.add(activeTab)
      return next
    })
  }, [isAdmin, activeTab])

  const handleTabChange = useCallback(
    (nextTab: string) => {
      const parsed = parseWorkspaceTab(nextTab) ?? 'links'
      void navigate({
        to: '/subscription',
        search: (prev) => ({
          ...prev,
          tab: parsed === 'links' ? undefined : parsed,
          mode: parsed === 'generate' ? search.mode : undefined,
          highlight: parsed === 'manage' ? search.highlight : undefined,
        }),
      })
    },
    [navigate, search.highlight, search.mode]
  )

  const handleNavigateToGenerate = useCallback(
    (options?: { mode?: 'aggregate' }) => {
      void navigate({
        to: '/subscription',
        search: (prev) => ({
          ...prev,
          tab: 'generate',
          mode: options?.mode,
          highlight: undefined,
        }),
      })
    },
    [navigate]
  )

  const handleNavigateToManage = useCallback(
    (options?: { highlight?: string }) => {
      void navigate({
        to: '/subscription',
        search: (prev) => ({
          ...prev,
          tab: 'manage',
          mode: undefined,
          highlight: options?.highlight,
        }),
      })
    },
    [navigate]
  )

  const handleAggregateModeConsumed = useCallback(() => {
    if (!search.mode) return
    void navigate({
      to: '/subscription',
      replace: true,
      search: (prev) => ({
        ...prev,
        mode: undefined,
      }),
    })
  }, [navigate, search.mode])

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
  const anyCardNeedsToken =
    subscribeFilesData !== undefined &&
    (!userShortCode ||
      subscribeFiles.some(
        (file) => !(file.custom_short_code || file.file_short_code)
      ))

  // 只有当订阅数据已加载且存在需要 token 鉴权的订阅时才获取 token
  const {
    data: tokenData,
    isPending: isTokenPending,
    isError: isTokenError,
    isFetching: isTokenFetching,
    refetch: refetchToken,
  } = useQuery({
    queryKey: ['user-token'],
    queryFn: async () => {
      const response = await api.get('/api/user/token')
      return response.data as { token: string }
    },
    enabled: Boolean(auth.accessToken) && anyCardNeedsToken,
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

  const linksSection = (
    <section
      className={cn(
        'grid grid-cols-1 gap-6 md:grid-cols-2',
        isAdmin ? 'mt-0' : 'mt-8'
      )}
    >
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
          <CardHeader>
            <CardTitle>暂无可用订阅</CardTitle>
            <CardDescription>
              {isAdmin
                ? '当前尚未创建或分配订阅链接，您可以直接前往生成订阅或在订阅管理中查看与分配。'
                : '管理员尚未为您分配订阅链接，请联系管理员进行分配。'}
            </CardDescription>
          </CardHeader>
          {isAdmin && (
            <CardContent className='flex flex-wrap items-center gap-2.5'>
              <Button
                type='button'
                size='sm'
                onClick={() => handleNavigateToGenerate()}
              >
                前往生成订阅
              </Button>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => handleNavigateToManage()}
              >
                订阅管理
              </Button>
            </CardContent>
          )}
        </Card>
      ) : (
        subscribeFiles.map((file) => {
          const Icon = ICON_MAP[file.name] ?? QrCode
          // 原样输出的订阅(非 Clash 配置)不做格式转换,只有一条原始链接
          const format = file.raw_output
            ? null
            : (FORMATS.find((f) => f.key === selectedFormats[file.id]) ??
              FORMATS[0])
          const fileCode = file.custom_short_code || file.file_short_code
          const needsToken = !(fileCode && userShortCode)
          const isTokenLoading = needsToken && isTokenPending
          const hasTokenError =
            needsToken && !isTokenPending && (isTokenError || !userToken)
          const isUrlBlocked = isTokenLoading || hasTokenError
          const isExpired = Boolean(
            file.expire_at && new Date(file.expire_at) < new Date()
          )
          const subscribeURL = isUrlBlocked
            ? ''
            : buildSubscriptionURL(file, format?.t)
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
                          ? '正在准备订阅凭证'
                          : '点击显示二维码'
                    }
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
                    <CardDescription>{file.description || '—'}</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className='space-y-4'>
                <div className='flex flex-wrap items-center justify-end gap-2'>
                  {file.expire_at ? (
                    isExpired ? (
                      <Badge variant='destructive'>已过期</Badge>
                    ) : (
                      <Badge variant='outline'>
                        到期: {dateFormatter.format(new Date(file.expire_at))}
                      </Badge>
                    )
                  ) : (
                    <Badge variant='outline' className='text-muted-foreground'>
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
                          {f.key === 'auto' ? (
                            <span className='text-[10px] opacity-70'>推荐</span>
                          ) : null}
                        </button>
                      )
                    })}
                  </div>
                ) : null}

                {isTokenLoading ? (
                  <div
                    className='bg-muted/40 space-y-2 rounded-lg border p-3 shadow-inner'
                    aria-label='正在加载订阅链接'
                  >
                    <Skeleton className='h-4 w-full' />
                    <Skeleton className='h-4 w-2/3' />
                  </div>
                ) : hasTokenError ? (
                  <Alert variant='destructive' className='py-2.5'>
                    <AlertCircle />
                    <AlertTitle className='text-xs'>
                      订阅凭证加载失败
                    </AlertTitle>
                    <AlertDescription className='mt-1 w-full text-xs sm:flex sm:items-center sm:justify-between sm:gap-2'>
                      <span>无法获取鉴权 Token，暂不可复制或导入链接。</span>
                      <Button
                        size='sm'
                        variant='outline'
                        className='mt-2 h-7 shrink-0 px-2.5 text-xs sm:mt-0'
                        disabled={isTokenFetching}
                        onClick={() => refetchToken()}
                      >
                        <RefreshCw
                          className={cn(
                            'mr-1.5 size-3.5',
                            isTokenFetching && 'animate-spin'
                          )}
                        />
                        重试
                      </Button>
                    </AlertDescription>
                  </Alert>
                ) : (
                  <div
                    onClick={(event) => {
                      if (isExpired) return
                      const codeEl = event.currentTarget.querySelector('code')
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
                  {format?.imports.map((target) =>
                    isImportDisabled ? (
                      <Button
                        key={target}
                        size='sm'
                        variant='secondary'
                        disabled
                        className={cn(
                          'w-full',
                          format.imports.length === 1 && 'col-span-2'
                        )}
                      >
                        <Download className='mr-2 size-4' />
                        {IMPORT_LABELS[target]}
                      </Button>
                    ) : (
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
                    )
                  )}
                </div>
              </CardContent>
            </Card>
          )
        })
      )}
    </section>
  )

  return (
    <div className='bg-background min-h-svh'>
      <main
        className={cn(
          'mx-auto w-full px-4 py-8 pt-24 sm:px-6',
          isAdmin ? 'max-w-7xl' : 'max-w-5xl'
        )}
      >
        {isAdmin ? (
          <div className='space-y-5'>
            <section className='space-y-1.5'>
              <h1 className='text-2xl font-bold tracking-tight sm:text-3xl'>
                订阅中心
              </h1>
              <p className='text-muted-foreground text-sm'>
                统一访问订阅链接、生成配置与管理订阅文件
              </p>
            </section>

            <Tabs
              value={activeTab}
              onValueChange={handleTabChange}
              className='space-y-5'
            >
              <div className='flex flex-wrap items-center justify-between gap-3'>
                <TabsList
                  aria-label='订阅中心功能切换'
                  className='flex h-auto flex-wrap items-center gap-2 bg-transparent p-0'
                >
                  <TabsTrigger
                    value='links'
                    className='pixel-button bg-card text-muted-foreground hover:bg-accent/35 hover:text-foreground data-[state=active]:bg-primary/15 data-[state=active]:text-primary data-[state=active]:border-primary h-9 flex-none rounded-none border px-4 py-2 text-sm font-medium data-[state=active]:font-semibold data-[state=active]:shadow-none'
                  >
                    订阅链接
                  </TabsTrigger>
                  <TabsTrigger
                    value='manage'
                    className='pixel-button bg-card text-muted-foreground hover:bg-accent/35 hover:text-foreground data-[state=active]:bg-primary/15 data-[state=active]:text-primary data-[state=active]:border-primary h-9 flex-none rounded-none border px-4 py-2 text-sm font-medium data-[state=active]:font-semibold data-[state=active]:shadow-none'
                  >
                    订阅管理
                  </TabsTrigger>
                  <TabsTrigger
                    value='generate'
                    className='pixel-button bg-card text-muted-foreground hover:bg-accent/35 hover:text-foreground data-[state=active]:bg-primary/15 data-[state=active]:text-primary data-[state=active]:border-primary h-9 flex-none rounded-none border px-4 py-2 text-sm font-medium data-[state=active]:font-semibold data-[state=active]:shadow-none'
                  >
                    生成订阅
                  </TabsTrigger>
                </TabsList>

                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-9 shrink-0'
                  asChild
                >
                  <Link to='/templates-v3'>
                    <FileStack className='mr-1.5 size-4' />
                    模板管理
                  </Link>
                </Button>
              </div>

              <Separator className='opacity-50' />

              <TabsContent
                value='links'
                forceMount
                className='mt-0 data-[state=inactive]:hidden'
              >
                {linksSection}
              </TabsContent>

              <TabsContent
                value='manage'
                forceMount
                className='mt-0 data-[state=inactive]:hidden'
              >
                {mountedTabs.has('manage') && (
                  <Suspense fallback={<TabPanelFallback />}>
                    <SubscribeFilesView
                      embedded
                      highlightedName={search.highlight ?? null}
                      onNavigateToGenerate={handleNavigateToGenerate}
                    />
                  </Suspense>
                )}
              </TabsContent>

              <TabsContent
                value='generate'
                forceMount
                className='mt-0 data-[state=inactive]:hidden'
              >
                {mountedTabs.has('generate') && (
                  <Suspense fallback={<TabPanelFallback />}>
                    <GeneratorView
                      embedded
                      initialAggregateMode={search.mode === 'aggregate'}
                      onAggregateModeConsumed={handleAggregateModeConsumed}
                      onNavigateToManage={handleNavigateToManage}
                    />
                  </Suspense>
                )}
              </TabsContent>
            </Tabs>
          </div>
        ) : (
          <>
            <section className='space-y-2 text-center sm:text-left'>
              <h1 className='text-3xl font-semibold tracking-tight'>
                订阅链接
              </h1>
              <p className='text-muted-foreground text-sm'>
                默认的「自动识别」链接一条通用，客户端会自动拿到适合自己的格式；也可以切换成指定格式。
              </p>
            </section>
            {linksSection}
          </>
        )}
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
    </div>
  )
}
