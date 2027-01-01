import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Link,
  createFileRoute,
  useNavigate,
  useSearch,
} from '@tanstack/react-router'
import { Base64 } from 'js-base64'
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpDown,
  Check,
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  Globe,
  Info,
  MoreHorizontal,
  Pencil,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { QRCodeCanvas } from 'qrcode.react'
import { toast } from 'sonner'
import clashIcon from '@/assets/icons/clash_color.png'
import shadowrocketIcon from '@/assets/icons/shadowrocket_color.png'
import singboxIcon from '@/assets/icons/sing-box_color.png'
import uriIcon from '@/assets/icons/uri-color.svg'
import { useAuthStore } from '@/stores/auth-store'
import { api } from '@/lib/api'
import { useProfileQuery } from '@/lib/profile'
import { requireAuth } from '@/lib/route-guards'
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import type { SubscriptionConfigDialogTarget } from '@/components/subscription/subscription-config-dialog'
import { classifySubscriptionDeliveryMode } from '@/components/subscription/subscription-dialog-guards'
import {
  type SubscriptionStatusFilter,
  getNextRadioIndex,
  getSubscriptionStatus,
  matchesSubscriptionFilter,
} from '@/components/subscription/subscription-discovery'
import type {
  AdminSubscribeFile,
  SubscriptionCreatePrefill,
} from '@/components/subscription/subscription-form-dialog'
import type { ImportDialogTab } from '@/components/subscription/subscription-import-dialog'
import {
  needsTokenFallback,
  resolveSubscriptionLink,
} from '@/components/subscription/subscription-url'

const SubscriptionConfigDialog = lazy(() =>
  import('@/components/subscription/subscription-config-dialog').then((m) => ({
    default: m.SubscriptionConfigDialog,
  }))
)
const SubscriptionDeleteDialog = lazy(() =>
  import('@/components/subscription/subscription-delete-dialog').then((m) => ({
    default: m.SubscriptionDeleteDialog,
  }))
)
const SubscriptionFormDialog = lazy(() =>
  import('@/components/subscription/subscription-form-dialog').then((m) => ({
    default: m.SubscriptionFormDialog,
  }))
)
const SubscriptionImportDialog = lazy(() =>
  import('@/components/subscription/subscription-import-dialog').then((m) => ({
    default: m.SubscriptionImportDialog,
  }))
)
const SubscriptionReorderDialog = lazy(() =>
  import('@/components/subscription/subscription-reorder-dialog').then((m) => ({
    default: m.SubscriptionReorderDialog,
  }))
)
const SubscriptionUsersDialog = lazy(() =>
  import('@/components/subscription/subscription-users-dialog').then((m) => ({
    default: m.SubscriptionUsersDialog,
  }))
)

type SubscriptionSearchParams = {
  focus?: string
  action?: string
  template?: string
  tags?: string
  nodeIds?: string
}

export const Route = createFileRoute('/subscription/')({
  validateSearch: (
    search: Record<string, unknown>
  ): SubscriptionSearchParams => ({
    focus:
      typeof search.focus === 'string' || typeof search.focus === 'number'
        ? String(search.focus)
        : undefined,
    action: typeof search.action === 'string' ? search.action : undefined,
    template: typeof search.template === 'string' ? search.template : undefined,
    tags: typeof search.tags === 'string' ? search.tags : undefined,
    nodeIds: typeof search.nodeIds === 'string' ? search.nodeIds : undefined,
  }),
  beforeLoad: () => {
    requireAuth()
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
  traffic_limit?: number | null
  expire_at?: string | null
  created_at: string
  updated_at: string
  latest_version?: number
}

function formatTrafficLimitGB(limit: number): string {
  const formatted = Number.isInteger(limit)
    ? String(limit)
    : Number(limit.toFixed(2)).toString()
  return `${formatted} GB`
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

const SELECTED_FORMATS_STORAGE_KEY = 'mmw_subscription_selected_formats'
const VALID_FORMAT_KEYS = new Set(FORMATS.map((f) => f.key))

function readStoredFormats(): Record<number, string> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(SELECTED_FORMATS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {}
    }
    const result: Record<number, string> = {}
    for (const [idKey, formatKey] of Object.entries(parsed)) {
      const numericId = Number(idKey)
      if (
        Number.isInteger(numericId) &&
        numericId > 0 &&
        typeof formatKey === 'string' &&
        VALID_FORMAT_KEYS.has(formatKey)
      ) {
        result[numericId] = formatKey
      }
    }
    return result
  } catch {
    return {}
  }
}

function writeStoredFormats(formats: Record<number, string>) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(
      SELECTED_FORMATS_STORAGE_KEY,
      JSON.stringify(formats)
    )
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

function parseCreatePrefill(
  search: SubscriptionSearchParams
): SubscriptionCreatePrefill | null {
  const rawTemplate = search.template?.trim() ?? ''
  const template =
    rawTemplate &&
    rawTemplate.toLowerCase().endsWith('.json') &&
    !rawTemplate.includes('..') &&
    !rawTemplate.includes('/') &&
    !rawTemplate.includes('\\')
      ? rawTemplate
      : undefined

  const tags = search.tags
    ? Array.from(
        new Set(
          search.tags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
        )
      )
    : []

  const nodeIds = search.nodeIds
    ? Array.from(
        new Set(
          search.nodeIds
            .split(',')
            .map((id) => Number(id.trim()))
            .filter((id) => Number.isInteger(id) && id > 0)
        )
      )
    : []

  if (!template && tags.length === 0 && nodeIds.length === 0) {
    return null
  }
  return {
    ...(template ? { template } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(nodeIds.length > 0 ? { nodeIds } : {}),
  }
}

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
    <Card className='flex flex-col'>
      <CardHeader className='space-y-2.5'>
        <div className='flex items-start justify-between gap-2'>
          <div className='min-w-0 flex-1 space-y-2'>
            <Skeleton className='h-5 w-44' />
            <Skeleton className='h-4 w-60' />
          </div>
          <Skeleton className='size-8 shrink-0 rounded-md' />
        </div>
        <div className='flex flex-wrap items-center gap-1.5'>
          <Skeleton className='h-5 w-16 rounded-full' />
          <Skeleton className='h-5 w-16 rounded-full' />
          <Skeleton className='h-4 w-24' />
        </div>
      </CardHeader>
      <CardContent className='space-y-4'>
        <div className='flex flex-wrap gap-1.5'>
          <Skeleton className='h-7 w-24 rounded-md' />
          <Skeleton className='h-7 w-20 rounded-md' />
          <Skeleton className='h-7 w-24 rounded-md' />
        </div>
        <Skeleton className='h-16 w-full rounded-lg' />
        <div className='grid grid-cols-2 gap-2'>
          <Skeleton className='h-8 w-full rounded-md' />
          <Skeleton className='h-8 w-full rounded-md' />
        </div>
      </CardContent>
    </Card>
  )
}

const STATUS_FILTER_OPTIONS: {
  value: SubscriptionStatusFilter
  label: string
}[] = [
  { value: 'all', label: '全部' },
  { value: 'active', label: '正常' },
  { value: 'expiring', label: '即将到期' },
  { value: 'expired', label: '已过期' },
]

function SubscriptionPage() {
  const { auth } = useAuthStore()
  const navigate = useNavigate()
  const searchParams = useSearch({ strict: false }) as SubscriptionSearchParams
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] =
    useState<SubscriptionStatusFilter>('all')
  const [qrTarget, setQrTarget] = useState<QrTarget | null>(null)
  const [expiredCopyTarget, setExpiredCopyTarget] =
    useState<ExpiredCopyTarget | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const formatRadioRefs = useRef<
    Record<number, Array<HTMLButtonElement | null>>
  >({})
  const [selectedFormats, setSelectedFormats] =
    useState<Record<number, string>>(readStoredFormats)

  const handleSelectFormat = (fileId: number, formatKey: string) => {
    setSelectedFormats((prev) => {
      const next = { ...prev, [fileId]: formatKey }
      writeStoredFormats(next)
      return next
    })
  }
  const [formDialogOpen, setFormDialogOpen] = useState(false)
  const [editingFile, setEditingFile] = useState<AdminSubscribeFile | null>(
    null
  )
  const [deletingFile, setDeletingFile] = useState<SubscribeFile | null>(null)
  const [usersTarget, setUsersTarget] = useState<SubscribeFile | null>(null)
  const [configTarget, setConfigTarget] =
    useState<SubscriptionConfigDialogTarget | null>(null)
  const [reorderDialogOpen, setReorderDialogOpen] = useState(false)
  const [importDialogState, setImportDialogState] = useState<{
    open: boolean
    tab: ImportDialogTab
  }>({ open: false, tab: 'import' })

  const { data: profile } = useProfileQuery()

  const isAdmin = Boolean(profile?.is_admin)

  const {
    data: adminFilesData,
    isPending: isAdminFilesPending,
    isError: isAdminFilesError,
    isFetching: isAdminFilesFetching,
    refetch: refetchAdminFiles,
  } = useQuery({
    queryKey: ['admin-subscribe-files'],
    queryFn: async () => {
      const response = await api.get('/api/admin/subscribe-files')
      return response.data as { files: AdminSubscribeFile[] }
    },
    enabled: Boolean(auth.accessToken) && isAdmin,
    staleTime: 60 * 1000,
  })

  const adminFiles = useMemo(
    () => adminFilesData?.files ?? [],
    [adminFilesData?.files]
  )

  const adminFilesById = useMemo(() => {
    const map = new Map<number, AdminSubscribeFile>()
    for (const file of adminFiles) {
      map.set(file.id, file)
    }
    return map
  }, [adminFiles])

  const handleOpenCreate = () => {
    setEditingFile(null)
    setFormDialogOpen(true)
  }

  const handleOpenImport = (tab: ImportDialogTab) => {
    setImportDialogState({ open: true, tab })
  }

  const handleOpenEdit = (file: SubscribeFile) => {
    const adminDetail = adminFilesById.get(file.id)
    if (!adminDetail) return
    setEditingFile(adminDetail)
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

  const subscribeFiles = useMemo(
    () => subscribeFilesData?.subscriptions ?? [],
    [subscribeFilesData?.subscriptions]
  )
  const userShortCode = subscribeFilesData?.user_short_code ?? ''
  const shouldFetchUserToken = needsTokenFallback(subscribeFiles, userShortCode)

  const focusedId = useMemo(() => {
    if (!searchParams.focus) return null
    const parsed = Number(searchParams.focus)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  }, [searchParams.focus])

  const isCreateFromSearch = isAdmin && searchParams.action === 'create'
  const createPrefillFromSearch = useMemo(
    () => (isCreateFromSearch ? parseCreatePrefill(searchParams) : null),
    [isCreateFromSearch, searchParams]
  )
  const effectiveFormDialogOpen = formDialogOpen || isCreateFromSearch

  useEffect(() => {
    if (!focusedId || typeof document === 'undefined') return
    const targetEl = document.getElementById(`subscription-card-${focusedId}`)
    if (targetEl && typeof targetEl.scrollIntoView === 'function') {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [focusedId, subscribeFiles.length])

  const statusCounts = useMemo(() => {
    const now = new Date()
    const counts: Record<SubscriptionStatusFilter, number> = {
      all: subscribeFiles.length,
      active: 0,
      expiring: 0,
      expired: 0,
    }
    for (const file of subscribeFiles) {
      const status = getSubscriptionStatus(file.expire_at, now)
      counts[status] += 1
    }
    return counts
  }, [subscribeFiles])

  const filteredSubscribeFiles = useMemo(() => {
    const now = new Date()
    return subscribeFiles.filter((file) => {
      const adminDetail = isAdmin ? adminFilesById.get(file.id) : undefined
      return matchesSubscriptionFilter(
        {
          ...file,
          template_filename: adminDetail?.template_filename,
        },
        searchQuery,
        statusFilter,
        now
      )
    })
  }, [subscribeFiles, isAdmin, adminFilesById, searchQuery, statusFilter])

  const {
    data: userTokenData,
    isPending: isUserTokenPending,
    isError: isUserTokenError,
    isFetching: isUserTokenFetching,
    refetch: refetchUserToken,
  } = useQuery({
    queryKey: ['user-token'],
    queryFn: async () => {
      const response = await api.get('/api/user/token')
      return response.data as { token: string }
    },
    enabled: Boolean(auth.accessToken) && shouldFetchUserToken,
    staleTime: 5 * 60 * 1000,
  })

  const userToken = userTokenData?.token?.trim() ?? ''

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

  const buildSubscriptionURL = (file: SubscribeFile, clientType?: string) =>
    resolveSubscriptionLink({
      file,
      userShortCode,
      userToken,
      baseURL,
      clientType,
    })

  const hasStandardFallback = subscribeFiles.some(
    (file) => buildSubscriptionURL(file).mode === 'standard'
  )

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
        <div className='flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between'>
          <section className='min-w-0 flex-1 space-y-1.5'>
            <h1 className='text-3xl font-semibold tracking-tight'>订阅中心</h1>
            <p className='text-muted-foreground text-sm'>
              复制或扫码导入订阅链接，默认「自动识别」兼容
              sing-box、Clash、Shadowrocket 等主流客户端。
            </p>
            {isAdmin && hasStandardFallback ? (
              <p className='text-muted-foreground flex items-center gap-1.5 text-xs'>
                <Info className='size-3.5 shrink-0' />
                <span>
                  当前未启用短链接，已自动使用标准订阅链接 ·{' '}
                  <Link
                    to='/system-settings'
                    className='text-primary font-medium hover:underline'
                  >
                    前往系统设置
                  </Link>
                </span>
              </p>
            ) : null}
          </section>
          {isAdmin && (
            <div className='flex min-w-0 shrink-0 flex-wrap items-center gap-2'>
              {adminFiles.length > 1 ? (
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='h-9 shrink-0'
                  disabled={isAdminFilesPending}
                  onClick={() => setReorderDialogOpen(true)}
                >
                  <ArrowUpDown className='mr-1.5 size-4' />
                  排序
                </Button>
              ) : null}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='h-9 shrink-0'
                  >
                    <Upload className='mr-1.5 size-4' />
                    导入
                    <ChevronDown className='ml-1 size-3.5 opacity-70' />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align='end' className='w-44'>
                  <DropdownMenuItem onClick={() => handleOpenImport('import')}>
                    <Globe className='mr-2 size-4' />
                    远程导入
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => handleOpenImport('upload')}>
                    <Upload className='mr-2 size-4' />
                    上传文件
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => handleOpenImport('config')}>
                    <FileCode2 className='mr-2 size-4' />
                    从配置创建
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                type='button'
                size='sm'
                className='order-first h-9 shrink-0 sm:order-none'
                onClick={handleOpenCreate}
              >
                <Plus className='mr-1.5 size-4' />
                新建订阅
              </Button>
            </div>
          )}
        </div>

        {isAdmin && isAdminFilesError ? (
          <Alert variant='destructive' className='mt-6'>
            <AlertCircle />
            <AlertTitle>加载订阅管理信息失败</AlertTitle>
            <AlertDescription className='w-full sm:flex sm:items-center sm:justify-between sm:gap-4'>
              <span>
                无法获取订阅的模板与节点配置详情，编辑功能已暂时禁用，请重试。
              </span>
              <Button
                type='button'
                size='sm'
                variant='outline'
                className='mt-2 shrink-0 sm:mt-0'
                disabled={isAdminFilesFetching}
                onClick={() => void refetchAdminFiles()}
              >
                <RefreshCw
                  className={cn(
                    'mr-2 size-4',
                    isAdminFilesFetching && 'animate-spin'
                  )}
                />
                重试
              </Button>
            </AlertDescription>
          </Alert>
        ) : null}

        {!isSubscriptionsPending &&
        !isSubscriptionsError &&
        subscribeFiles.length > 0 ? (
          <div className='mt-6 flex flex-wrap items-center justify-between gap-3'>
            <div className='relative min-w-[240px] flex-1 sm:max-w-md'>
              <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2' />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isAdmin
                    ? '搜索订阅名称、描述或模板...'
                    : '搜索订阅名称或描述...'
                }
                aria-label='搜索订阅'
                className='h-9 pr-8 pl-9 text-sm'
              />
              {searchQuery ? (
                <button
                  type='button'
                  aria-label='清除搜索'
                  onClick={() => setSearchQuery('')}
                  className='text-muted-foreground hover:text-foreground absolute top-1/2 right-2.5 -translate-y-1/2 cursor-pointer rounded p-0.5'
                >
                  <X className='size-3.5' />
                </button>
              ) : null}
            </div>
            <div
              role='group'
              aria-label='订阅状态筛选'
              className='flex flex-wrap items-center gap-1.5'
            >
              {STATUS_FILTER_OPTIONS.map((option) => {
                const active = statusFilter === option.value
                const count = statusCounts[option.value]
                return (
                  <button
                    key={option.value}
                    type='button'
                    aria-pressed={active}
                    onClick={() => setStatusFilter(option.value)}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                      active
                        ? 'border-primary bg-primary text-primary-foreground shadow-xs'
                        : 'border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
                    )}
                  >
                    <span>{option.label}</span>
                    {option.value !== 'all' && count > 0 ? (
                      <span
                        className={cn(
                          'font-mono text-[11px]',
                          active ? 'opacity-90' : 'opacity-70'
                        )}
                      >
                        {count}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </div>
        ) : null}

        <section className='mt-6 grid grid-cols-1 items-start gap-6 md:grid-cols-2'>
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
          ) : filteredSubscribeFiles.length === 0 ? (
            <Card className='w-full border-dashed shadow-none md:col-span-2'>
              <CardHeader className='flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between'>
                <div className='space-y-1.5'>
                  <CardTitle>未找到匹配的订阅</CardTitle>
                  <CardDescription>
                    当前筛选条件下没有符合的订阅，请尝试更换关键词或重置状态筛选。
                  </CardDescription>
                </div>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  className='w-fit shrink-0'
                  onClick={() => {
                    setSearchQuery('')
                    setStatusFilter('all')
                  }}
                >
                  重置筛选
                </Button>
              </CardHeader>
            </Card>
          ) : (
            filteredSubscribeFiles.map((file) => {
              const adminDetail = isAdmin
                ? adminFilesById.get(file.id)
                : undefined
              const deliveryMode = classifySubscriptionDeliveryMode({
                raw_output: adminDetail?.raw_output ?? file.raw_output,
                all_nodes: adminDetail?.all_nodes,
                template_filename: adminDetail?.template_filename,
                selected_tags: adminDetail?.selected_tags,
                selected_node_ids: adminDetail?.selected_node_ids,
              })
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
              const { url: subscribeURL, mode: linkMode } =
                buildSubscriptionURL(file, format?.t)
              const isTokenLoading =
                shouldFetchUserToken && isUserTokenPending && !subscribeURL
              const isUrlBlocked = !isTokenLoading && !subscribeURL
              const isActionBlocked = isTokenLoading || isUrlBlocked
              const subscriptionStatus = getSubscriptionStatus(file.expire_at)
              const isExpired = subscriptionStatus === 'expired'
              const isExpiringSoon = subscriptionStatus === 'expiring'
              const isFocused = focusedId === file.id
              const updatedLabel = file.updated_at
                ? dateFormatter.format(new Date(file.updated_at))
                : null
              const cardCopyKey = `card-${file.id}`
              const isCopied = copiedKey === cardCopyKey
              const copyLabel = format ? `${format.label}订阅链接` : '订阅链接'
              const formatLabel = format ? format.label : '原始订阅'
              const isQrDisabled = isExpired || isActionBlocked
              const isImportDisabled = isExpired || isActionBlocked

              return (
                <Card
                  key={file.id}
                  id={`subscription-card-${file.id}`}
                  data-focused={isFocused ? 'true' : undefined}
                  className={cn(
                    'flex flex-col transition-all',
                    isExpired && 'border-destructive/40 bg-destructive/[0.03]',
                    isFocused && 'ring-primary ring-2 ring-offset-2'
                  )}
                >
                  <CardHeader className='space-y-2.5'>
                    <div className='flex items-start justify-between gap-2 overflow-hidden'>
                      <div className='min-w-0 flex-1 space-y-1 text-left'>
                        <div className='flex items-center gap-2'>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <CardTitle
                                tabIndex={0}
                                className='focus-visible:ring-ring truncate rounded-xs text-lg focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden'
                              >
                                {file.name}
                              </CardTitle>
                            </TooltipTrigger>
                            <TooltipContent>{file.name}</TooltipContent>
                          </Tooltip>
                          {file.latest_version ? (
                            <Badge
                              variant='secondary'
                              className='shrink-0 px-1.5 py-0 text-[11px]'
                            >
                              v{file.latest_version}
                            </Badge>
                          ) : null}
                        </div>
                        {file.description ? (
                          <CardDescription className='line-clamp-2'>
                            {file.description}
                          </CardDescription>
                        ) : null}
                      </div>
                      {isAdmin ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              type='button'
                              variant='ghost'
                              size='icon'
                              className='size-8 shrink-0'
                              aria-label={`更多操作 ${file.name}`}
                            >
                              <MoreHorizontal className='size-4' />
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align='end' className='w-44'>
                            <DropdownMenuItem
                              disabled={
                                isAdminFilesPending ||
                                isAdminFilesError ||
                                !adminDetail
                              }
                              onClick={() => handleOpenEdit(file)}
                            >
                              <Pencil className='mr-2 size-4' />
                              编辑订阅
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() =>
                                setConfigTarget({
                                  id: file.id,
                                  name: file.name,
                                  filename: file.filename,
                                  raw_output:
                                    adminDetail?.raw_output ?? file.raw_output,
                                  all_nodes: adminDetail?.all_nodes,
                                  selected_tags: adminDetail?.selected_tags,
                                  selected_node_ids:
                                    adminDetail?.selected_node_ids,
                                  template_filename:
                                    adminDetail?.template_filename,
                                })
                              }
                            >
                              <FileCode2 className='mr-2 size-4' />
                              {deliveryMode === 'dynamic'
                                ? '查看实时配置'
                                : '查看/编辑配置'}
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              onClick={() => setUsersTarget(file)}
                            >
                              <Users className='mr-2 size-4' />
                              分配用户
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant='destructive'
                              onClick={() => setDeletingFile(file)}
                            >
                              <Trash2 className='mr-2 size-4' />
                              删除订阅
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </div>

                    <div className='flex flex-wrap items-center gap-1.5'>
                      {file.expire_at ? (
                        isExpired ? (
                          <>
                            <Badge variant='destructive'>已过期</Badge>
                            <Badge
                              variant='outline'
                              className='border-destructive/40 text-destructive'
                            >
                              到期:{' '}
                              {dateFormatter.format(new Date(file.expire_at))}
                            </Badge>
                          </>
                        ) : (
                          <>
                            {isExpiringSoon ? (
                              <Badge
                                variant='outline'
                                className='border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400'
                              >
                                即将到期
                              </Badge>
                            ) : null}
                            <Badge variant='outline'>
                              到期:{' '}
                              {dateFormatter.format(new Date(file.expire_at))}
                            </Badge>
                          </>
                        )
                      ) : (
                        <Badge
                          variant='outline'
                          className='text-muted-foreground'
                        >
                          永久有效
                        </Badge>
                      )}
                      {file.traffic_limit != null && file.traffic_limit > 0 ? (
                        <Badge variant='outline'>
                          流量: {formatTrafficLimitGB(file.traffic_limit)}
                        </Badge>
                      ) : (
                        <Badge
                          variant='outline'
                          className='text-muted-foreground'
                        >
                          不限流量
                        </Badge>
                      )}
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
                      {file.raw_output ? (
                        <Badge variant='outline' className='text-xs'>
                          原始输出
                        </Badge>
                      ) : null}
                      {linkMode === 'standard' ? (
                        <Badge
                          variant='outline'
                          className='text-muted-foreground text-xs'
                        >
                          标准链接
                        </Badge>
                      ) : null}
                    </div>
                    {updatedLabel ? (
                      <p className='text-muted-foreground text-xs'>
                        更新于 {updatedLabel}
                      </p>
                    ) : null}
                  </CardHeader>
                  <CardContent className='space-y-4'>
                    {isExpired ? (
                      <Alert
                        variant='destructive'
                        className='bg-destructive/5 border-destructive/30 py-2.5'
                      >
                        <AlertTriangle />
                        <AlertDescription className='flex w-full flex-wrap items-center justify-between gap-2 text-xs'>
                          <span>
                            {isAdmin
                              ? '该订阅已过期，服务端将拒绝拉取。可编辑订阅延长有效期。'
                              : '该订阅已过期，服务端将拒绝拉取。请联系管理员续期。'}
                          </span>
                          {isAdmin ? (
                            <Button
                              type='button'
                              size='sm'
                              variant='outline'
                              className='border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive h-7 shrink-0 px-2.5 text-xs'
                              disabled={
                                isAdminFilesPending ||
                                isAdminFilesError ||
                                !adminDetail
                              }
                              onClick={() => handleOpenEdit(file)}
                            >
                              立即续期
                            </Button>
                          ) : null}
                        </AlertDescription>
                      </Alert>
                    ) : null}

                    {format ? (
                      <div className='flex flex-wrap items-center gap-1 sm:gap-1.5'>
                        <div
                          className='contents'
                          role='radiogroup'
                          aria-label={`${file.name} 订阅格式`}
                        >
                          {FORMATS.map((f, index) => {
                            const active = f.key === format.key
                            return (
                              <button
                                key={f.key}
                                ref={(el) => {
                                  if (!formatRadioRefs.current[file.id]) {
                                    formatRadioRefs.current[file.id] = []
                                  }
                                  formatRadioRefs.current[file.id][index] = el
                                }}
                                type='button'
                                role='radio'
                                aria-checked={active}
                                tabIndex={active ? 0 : -1}
                                onClick={() => {
                                  clearCopiedState(cardCopyKey)
                                  handleSelectFormat(file.id, f.key)
                                }}
                                onKeyDown={(event) => {
                                  const nextIndex = getNextRadioIndex(
                                    index,
                                    event.key,
                                    FORMATS.length
                                  )
                                  if (nextIndex === null) return
                                  event.preventDefault()
                                  const nextFormat = FORMATS[nextIndex]
                                  if (!nextFormat) return
                                  clearCopiedState(cardCopyKey)
                                  handleSelectFormat(file.id, nextFormat.key)
                                  formatRadioRefs.current[file.id]?.[
                                    nextIndex
                                  ]?.focus()
                                }}
                                className={cn(
                                  'inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-md border px-2 py-1.5 text-xs font-medium transition-colors sm:gap-1.5 sm:px-2.5',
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
                        <Popover>
                          <PopoverTrigger asChild>
                            <button
                              type='button'
                              aria-label={`${format.label}格式说明`}
                              className='text-muted-foreground hover:text-foreground hover:bg-muted inline-flex size-8 cursor-pointer items-center justify-center rounded-md border border-transparent transition-colors'
                            >
                              <Info className='size-4' />
                            </button>
                          </PopoverTrigger>
                          <PopoverContent
                            align='start'
                            className='w-72 max-w-[calc(100vw-2rem)] p-3 text-xs leading-relaxed'
                          >
                            <p className='text-foreground mb-1 font-medium'>
                              {format.label}
                            </p>
                            <p className='text-muted-foreground'>
                              {format.hint}
                            </p>
                          </PopoverContent>
                        </Popover>
                      </div>
                    ) : null}

                    {isTokenLoading ? (
                      <Skeleton className='h-16 w-full rounded-lg' />
                    ) : isUrlBlocked ? (
                      <Alert variant='destructive' className='py-2.5'>
                        <AlertCircle />
                        <AlertTitle className='text-xs'>
                          订阅链接暂不可用
                        </AlertTitle>
                        <AlertDescription className='mt-1 space-y-2 text-xs'>
                          <p>
                            {isUserTokenError
                              ? isAdmin
                                ? '当前未启用短链接，且获取标准订阅令牌失败。请点击重试，或前往系统设置启用短链接。'
                                : '当前未启用短链接，且获取标准订阅令牌失败。请点击重试，如问题持续请联系管理员。'
                              : isAdmin
                                ? '当前未启用短链接，且暂未获取到标准订阅令牌。请点击重试，或前往系统设置启用短链接。'
                                : '当前未启用短链接，且暂未获取到标准订阅令牌。请点击重试或联系管理员处理。'}
                          </p>
                          <div className='flex flex-wrap items-center gap-2'>
                            <Button
                              type='button'
                              size='sm'
                              variant='outline'
                              className='h-7 px-2.5 text-xs'
                              disabled={
                                isUserTokenFetching || isSubscriptionsFetching
                              }
                              onClick={() => {
                                void refetchUserToken()
                                void refetchSubscriptions()
                              }}
                            >
                              <RefreshCw
                                className={cn(
                                  'mr-1.5 size-3.5',
                                  (isUserTokenFetching ||
                                    isSubscriptionsFetching) &&
                                    'animate-spin'
                                )}
                              />
                              重试
                            </Button>
                            {isAdmin ? (
                              <Link
                                to='/system-settings'
                                className='text-primary font-medium hover:underline'
                              >
                                前往系统设置
                              </Link>
                            ) : null}
                          </div>
                        </AlertDescription>
                      </Alert>
                    ) : (
                      <div
                        role={isExpired ? undefined : 'button'}
                        tabIndex={isExpired ? undefined : 0}
                        aria-label={
                          isExpired ? undefined : `全选 ${file.name} 订阅链接`
                        }
                        onClick={(event) => {
                          if (isExpired) return
                          const codeEl =
                            event.currentTarget.querySelector('code')
                          selectElementText(codeEl)
                        }}
                        onKeyDown={(event) => {
                          if (isExpired) return
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            const codeEl =
                              event.currentTarget.querySelector('code')
                            selectElementText(codeEl)
                          }
                        }}
                        title={isExpired ? undefined : '点击全选订阅链接'}
                        className={cn(
                          'bg-muted/40 relative rounded-lg border p-3 font-mono text-xs break-all shadow-inner transition-colors sm:text-sm',
                          isExpired
                            ? 'border-destructive/25 text-muted-foreground select-none'
                            : 'group hover:border-primary/50 focus-visible:ring-ring cursor-pointer pt-6 focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden'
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

                    <div className='grid grid-cols-2 gap-2'>
                      <Button
                        size='sm'
                        variant={isExpired ? 'outline' : 'default'}
                        disabled={isActionBlocked}
                        className={cn('w-full', !isActionBlocked && pressable)}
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
          <DialogHeader className='text-left'>
            <div className='flex min-w-0 flex-wrap items-center gap-2'>
              <DialogTitle className='max-w-full min-w-0 truncate'>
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
            <div className='flex min-w-0 flex-col items-center gap-4'>
              <div className='max-w-full rounded-xl border bg-white p-4 shadow-inner'>
                <QRCodeCanvas
                  value={qrTarget.url}
                  size={220}
                  level='M'
                  includeMargin
                  className='h-auto max-w-full'
                />
              </div>
              <div
                role='button'
                tabIndex={0}
                aria-label={`全选 ${qrTarget.name} 订阅链接`}
                onClick={(event) => {
                  const codeEl = event.currentTarget.querySelector('code')
                  selectElementText(codeEl)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    const codeEl = event.currentTarget.querySelector('code')
                    selectElementText(codeEl)
                  }
                }}
                title='点击全选订阅链接'
                className='bg-muted/40 group hover:border-primary/50 focus-visible:ring-ring relative w-full cursor-pointer rounded-lg border p-3 pt-6 font-mono text-xs break-all shadow-inner transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden'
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
              」已过期，服务端将拒绝使用该链接拉取配置。
              {isAdmin
                ? '建议先编辑订阅延长有效期；如果仍需排查或备份，可以继续复制。'
                : '建议先联系管理员续期；如果仍需排查或备份，可以继续复制。'}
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
        <Suspense fallback={null}>
          {effectiveFormDialogOpen ? (
            <SubscriptionFormDialog
              open={effectiveFormDialogOpen}
              onOpenChange={(open) => {
                setFormDialogOpen(open)
                if (!open) {
                  setEditingFile(null)
                  if (isCreateFromSearch) {
                    void navigate({
                      to: '/subscription',
                      search: {},
                      replace: true,
                    })
                  }
                }
              }}
              editingFile={editingFile}
              initialPrefill={editingFile ? null : createPrefillFromSearch}
            />
          ) : null}

          {importDialogState.open ? (
            <SubscriptionImportDialog
              open={importDialogState.open}
              initialTab={importDialogState.tab}
              onOpenChange={(open) =>
                setImportDialogState((prev) => ({ ...prev, open }))
              }
              existingFiles={adminFiles}
            />
          ) : null}

          {reorderDialogOpen ? (
            <SubscriptionReorderDialog
              open={reorderDialogOpen}
              onOpenChange={setReorderDialogOpen}
              files={adminFiles}
            />
          ) : null}

          {usersTarget ? (
            <SubscriptionUsersDialog
              file={usersTarget}
              onOpenChange={(open) => {
                if (!open) {
                  setUsersTarget(null)
                }
              }}
            />
          ) : null}

          {configTarget ? (
            <SubscriptionConfigDialog
              file={configTarget}
              onOpenChange={(open) => {
                if (!open) {
                  setConfigTarget(null)
                }
              }}
              onEditRules={
                adminFilesById.has(configTarget.id)
                  ? () => {
                      const detail = adminFilesById.get(configTarget.id)
                      setConfigTarget(null)
                      if (detail) {
                        setEditingFile(detail)
                        setFormDialogOpen(true)
                      }
                    }
                  : undefined
              }
            />
          ) : null}

          {deletingFile ? (
            <SubscriptionDeleteDialog
              file={deletingFile}
              onOpenChange={(open) => {
                if (!open) {
                  setDeletingFile(null)
                }
              }}
            />
          ) : null}
        </Suspense>
      ) : null}
    </div>
  )
}
