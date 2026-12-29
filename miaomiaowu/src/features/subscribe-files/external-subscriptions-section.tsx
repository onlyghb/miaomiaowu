import { useRef, useState, type Dispatch, type SetStateAction } from 'react'
import {
  Ban,
  ChevronDown,
  ChevronUp,
  Download,
  Edit,
  ExternalLink,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react'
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
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Progress } from '@/components/ui/progress'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { Twemoji } from '@/components/twemoji'
import {
  formatTrafficGB,
  type EditExternalSubFormState,
  type ExternalSubscription,
} from './types'

interface ExternalSubscriptionsSectionProps {
  isExpanded: boolean
  onExpandedChange: (open: boolean) => void
  externalSubs: ExternalSubscription[]
  hasLoadedExternalSubs: boolean
  isLoading: boolean
  hasAllNodesData: boolean
  nodesByTag: Record<string, string[]>
  dateFormatter: Intl.DateTimeFormat
  syncingSingleId: number | null
  isSyncingAll: boolean
  isDeleting: boolean
  isUpdating: boolean
  onSyncAll: () => void
  onSyncSingle: (id: number) => void
  onDelete: (id: number) => void
  onUpdate: (payload: any) => void
  onNavigateNodes: () => void
  onEditExternalSub: (
    sub: ExternalSubscription,
    form: EditExternalSubFormState
  ) => void
}

export function ExternalSubscriptionsSection({
  isExpanded: isExternalSubsExpanded,
  onExpandedChange: setIsExternalSubsExpanded,
  externalSubs,
  hasLoadedExternalSubs,
  isLoading: isExternalSubsLoading,
  hasAllNodesData,
  nodesByTag,
  dateFormatter,
  syncingSingleId,
  isSyncingAll,
  isDeleting,
  isUpdating,
  onSyncAll,
  onSyncSingle,
  onDelete,
  onUpdate,
  onNavigateNodes,
  onEditExternalSub,
}: ExternalSubscriptionsSectionProps) {
  const [deletingExternalSub, setDeletingExternalSub] =
    useState<ExternalSubscription | null>(null)

  const allNodesData = hasAllNodesData
  const navigate = (_opts?: unknown) => onNavigateNodes()
  const syncExternalSubsMutation = {
    isPending: isSyncingAll,
    mutate: onSyncAll,
  }
  const syncSingleExternalSubMutation = {
    mutate: onSyncSingle,
  }
  const deleteExternalSubMutation = {
    isPending: isDeleting,
    mutate: onDelete,
  }
  const updateExternalSubMutation = {
    isPending: isUpdating,
    mutate: onUpdate,
  }

  const pendingSubRef = useRef<ExternalSubscription | null>(null)
  const setEditingExternalSub = (sub: ExternalSubscription | null) => {
    pendingSubRef.current = sub
  }
  const pendingFormRef = useRef<EditExternalSubFormState | null>(null)
  const setEditExternalSubForm: Dispatch<
    SetStateAction<EditExternalSubFormState>
  > = (next) => {
    pendingFormRef.current =
      typeof next === 'function' ? next(pendingFormRef.current!) : next
  }
  const setEditExternalSubDialogOpen = (open: boolean) => {
    if (open && pendingSubRef.current && pendingFormRef.current) {
      onEditExternalSub(pendingSubRef.current, pendingFormRef.current)
    }
  }

  return (
    <>
      {/* 外部订阅卡片 - 默认折叠 */}
      <Collapsible
        open={isExternalSubsExpanded}
        onOpenChange={setIsExternalSubsExpanded}
      >
        <Card>
          <CollapsibleTrigger asChild>
            <CardHeader className='cursor-pointer'>
              <div className='flex items-center justify-between'>
                <div>
                  <CardTitle className='flex items-center gap-2'>
                    <ExternalLink className='h-5 w-5' />
                    外部订阅
                    {hasLoadedExternalSubs ? ` (${externalSubs.length})` : ''}
                  </CardTitle>
                  <CardDescription>
                    管理从节点管理导入的外部订阅源，用于从第三方订阅同步节点
                  </CardDescription>
                </div>
                {isExternalSubsExpanded ? (
                  <ChevronUp className='h-5 w-5' />
                ) : (
                  <ChevronDown className='h-5 w-5' />
                )}
              </div>
            </CardHeader>
          </CollapsibleTrigger>
          <CollapsibleContent className='CollapsibleContent'>
            <CardContent>
              {/* 操作按钮 */}
              <div className='mb-4 flex justify-end gap-2'>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant='outline'
                      size='sm'
                      aria-label='添加外部订阅'
                      onClick={() =>
                        navigate({
                          to: '/nodes',
                          search: { action: 'import-subscription' },
                        })
                      }
                    >
                      <Plus className='h-4 w-4' />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>添加外部订阅</TooltipContent>
                </Tooltip>
                <Button
                  variant='outline'
                  size='sm'
                  onClick={() => syncExternalSubsMutation.mutate()}
                  disabled={
                    syncExternalSubsMutation.isPending ||
                    externalSubs.length === 0
                  }
                >
                  <RefreshCw
                    className={`mr-2 h-4 w-4 ${syncExternalSubsMutation.isPending ? 'animate-spin' : ''}`}
                  />
                  {syncExternalSubsMutation.isPending
                    ? '同步中...'
                    : '同步所有订阅'}
                </Button>
              </div>

              {isExternalSubsLoading ? (
                <div className='text-muted-foreground py-8 text-center'>
                  加载中...
                </div>
              ) : externalSubs.length === 0 ? (
                <div className='text-muted-foreground py-8 text-center'>
                  暂无外部订阅，请在"生成订阅"页面添加
                </div>
              ) : (
                <DataTable
                  data={externalSubs}
                  getRowKey={(sub) => sub.id}
                  emptyText='暂无外部订阅'
                  columns={
                    [
                      {
                        header: '名称',
                        cell: (sub) => (
                          <div className='flex flex-col gap-1'>
                            <span>{sub.name}</span>
                            {sub.name_prefix ? (
                              <span className='text-muted-foreground text-[10px] font-normal'>
                                前缀 {sub.name_prefix}
                              </span>
                            ) : null}
                            {sub.auto_update && (
                              <Badge
                                variant='secondary'
                                className='w-fit text-[10px]'
                              >
                                定时{' '}
                                {sub.update_interval_minutes >= 60
                                  ? `${Math.round(sub.update_interval_minutes / 60)}h`
                                  : `${sub.update_interval_minutes}m`}
                              </Badge>
                            )}
                          </div>
                        ),
                        cellClassName: 'font-medium',
                      },
                      {
                        header: '订阅链接',
                        cell: (sub) => (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <div className='text-muted-foreground max-w-[200px] cursor-help truncate font-mono text-sm'>
                                {sub.url}
                              </div>
                            </TooltipTrigger>
                            <TooltipContent className='max-w-md font-mono text-xs break-all'>
                              {sub.url}
                            </TooltipContent>
                          </Tooltip>
                        ),
                      },
                      {
                        header: '节点数',
                        cell: (sub) => {
                          const nodes = nodesByTag[sub.name] ?? []
                          // 优先使用实际查询到的节点数量，如果还没加载则使用数据库存储的数量
                          const nodeCount = allNodesData
                            ? nodes.length
                            : sub.node_count
                          return (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Badge
                                  variant='secondary'
                                  className='cursor-help'
                                >
                                  {nodeCount}
                                </Badge>
                              </TooltipTrigger>
                              <TooltipContent className='max-h-60 max-w-64 overflow-y-auto p-2'>
                                <div className='mb-1 text-xs font-medium'>
                                  {sub.name} 的节点
                                </div>
                                {nodes.length > 0 ? (
                                  <ul className='space-y-0.5'>
                                    {nodes.map((nodeName, idx) => (
                                      <li
                                        key={idx}
                                        className='truncate text-xs'
                                      >
                                        <Twemoji>{nodeName}</Twemoji>
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <div className='text-xs'>暂无节点</div>
                                )}
                              </TooltipContent>
                            </Tooltip>
                          )
                        },
                        headerClassName: 'text-center',
                        cellClassName: 'text-center',
                      },
                      {
                        header: '流量使用',
                        cell: (sub) => {
                          if (sub.total <= 0) {
                            return (
                              <span className='text-muted-foreground text-sm'>
                                -
                              </span>
                            )
                          }
                          // 根据 traffic_mode 计算已用流量
                          const mode = sub.traffic_mode || 'both'
                          const modeLabel =
                            mode === 'download'
                              ? '仅下行'
                              : mode === 'upload'
                                ? '仅上行'
                                : mode === 'none'
                                  ? '不统计'
                                  : '上下行'

                          // 不统计模式：显示提示而不是进度条
                          if (mode === 'none') {
                            return (
                              <div className='flex items-center gap-1'>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <div className='w-20 cursor-help space-y-1'>
                                      <div className='text-muted-foreground text-center text-xs'>
                                        不统计
                                      </div>
                                    </div>
                                  </TooltipTrigger>
                                  <TooltipContent className='space-y-1'>
                                    <div className='text-muted-foreground text-xs'>
                                      统计方式: {modeLabel}
                                    </div>
                                    <div className='text-muted-foreground text-xs'>
                                      此订阅的流量不计入总流量
                                    </div>
                                  </TooltipContent>
                                </Tooltip>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      variant='ghost'
                                      size='icon'
                                      className='h-6 w-6'
                                      aria-label={`切换 ${sub.name} 流量统计方式`}
                                      onClick={() => {
                                        // 循环切换: both -> download -> upload -> none -> both
                                        const nextMode = 'both' as const
                                        updateExternalSubMutation.mutate({
                                          id: sub.id,
                                          name: sub.name,
                                          url: sub.url,
                                          user_agent: sub.user_agent,
                                          traffic_mode: nextMode,
                                        })
                                      }}
                                      disabled={
                                        updateExternalSubMutation.isPending
                                      }
                                    >
                                      <Ban className='h-3 w-3' />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent>
                                    <span>切换统计方式: {modeLabel}</span>
                                  </TooltipContent>
                                </Tooltip>
                              </div>
                            )
                          }

                          const used =
                            mode === 'download'
                              ? sub.download
                              : mode === 'upload'
                                ? sub.upload
                                : sub.upload + sub.download
                          const percentage = Math.min(
                            (used / sub.total) * 100,
                            100
                          )
                          const remaining = Math.max(sub.total - used, 0)
                          return (
                            <div className='flex items-center gap-1'>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <div className='w-20 cursor-help space-y-1'>
                                    <Progress
                                      value={percentage}
                                      className='h-2'
                                    />
                                    <div className='text-muted-foreground text-center text-xs'>
                                      {percentage.toFixed(0)}%
                                    </div>
                                  </div>
                                </TooltipTrigger>
                                <TooltipContent className='space-y-1'>
                                  <div className='text-xs'>
                                    <span className='font-medium'>上传: </span>
                                    {formatTrafficGB(sub.upload)}
                                  </div>
                                  <div className='text-xs'>
                                    <span className='font-medium'>下载: </span>
                                    {formatTrafficGB(sub.download)}
                                  </div>
                                  <div className='text-xs'>
                                    <span className='font-medium'>总量: </span>
                                    {formatTrafficGB(sub.total)}
                                  </div>
                                  <div className='text-xs'>
                                    <span className='font-medium'>剩余: </span>
                                    {formatTrafficGB(remaining)}
                                  </div>
                                  <div className='text-muted-foreground text-xs'>
                                    统计方式: {modeLabel}
                                  </div>
                                </TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant='ghost'
                                    size='icon'
                                    className='h-6 w-6'
                                    aria-label={`切换 ${sub.name} 流量统计方式`}
                                    onClick={() => {
                                      // 循环切换: both -> download -> upload -> none -> both
                                      const nextMode =
                                        mode === 'both'
                                          ? 'download'
                                          : mode === 'download'
                                            ? 'upload'
                                            : mode === 'upload'
                                              ? 'none'
                                              : 'both'
                                      updateExternalSubMutation.mutate({
                                        id: sub.id,
                                        name: sub.name,
                                        url: sub.url,
                                        user_agent: sub.user_agent,
                                        traffic_mode: nextMode,
                                      })
                                    }}
                                    disabled={
                                      updateExternalSubMutation.isPending
                                    }
                                  >
                                    {mode === 'download' ? (
                                      <Download className='h-3 w-3' />
                                    ) : mode === 'upload' ? (
                                      <Upload className='h-3 w-3' />
                                    ) : (
                                      <svg
                                        className='h-3 w-3'
                                        viewBox='0 0 24 24'
                                        fill='none'
                                        stroke='currentColor'
                                        strokeWidth='2'
                                        strokeLinecap='round'
                                        strokeLinejoin='round'
                                      >
                                        <path d='M12 5v14M5 12l7-7 7 7M5 12l7 7 7-7' />
                                      </svg>
                                    )}
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>
                                  <span>切换统计方式: {modeLabel}</span>
                                </TooltipContent>
                              </Tooltip>
                            </div>
                          )
                        },
                        width: '140px',
                      },
                      {
                        header: '到期时间',
                        cell: (sub) =>
                          sub.expire ? (
                            <span className='text-sm'>
                              {dateFormatter.format(new Date(sub.expire))}
                            </span>
                          ) : (
                            <span className='text-muted-foreground text-sm'>
                              -
                            </span>
                          ),
                      },
                      {
                        header: '最后同步',
                        cell: (sub) => (
                          <span className='text-muted-foreground text-sm'>
                            {sub.last_sync_at
                              ? dateFormatter.format(new Date(sub.last_sync_at))
                              : '-'}
                          </span>
                        ),
                      },
                      {
                        header: '操作',
                        cell: (sub) => (
                          <div className='flex items-center gap-1'>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant='ghost'
                                  size='sm'
                                  aria-label={`编辑外部订阅 ${sub.name}`}
                                  onClick={() => {
                                    setEditingExternalSub(sub)
                                    setEditExternalSubForm({
                                      name: sub.name,
                                      url: sub.url,
                                      user_agent: sub.user_agent,
                                      traffic_mode: sub.traffic_mode || 'both',
                                      auto_update: Boolean(sub.auto_update),
                                      update_interval_minutes:
                                        sub.update_interval_minutes > 0
                                          ? sub.update_interval_minutes
                                          : 60,
                                      name_prefix: sub.name_prefix || '',
                                    })
                                    setEditExternalSubDialogOpen(true)
                                  }}
                                >
                                  <Edit className='h-4 w-4' />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>编辑外部订阅</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant='ghost'
                                  size='sm'
                                  aria-label={`同步外部订阅 ${sub.name}`}
                                  onClick={() =>
                                    syncSingleExternalSubMutation.mutate(sub.id)
                                  }
                                  disabled={
                                    syncingSingleId === sub.id ||
                                    syncExternalSubsMutation.isPending
                                  }
                                >
                                  <RefreshCw
                                    className={`h-4 w-4 ${syncingSingleId === sub.id ? 'animate-spin' : ''}`}
                                  />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>同步订阅</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant='ghost'
                                  size='sm'
                                  className='text-destructive hover:text-destructive'
                                  aria-label={`删除外部订阅 ${sub.name}`}
                                  disabled={deleteExternalSubMutation.isPending}
                                  onClick={() => setDeletingExternalSub(sub)}
                                >
                                  <Trash2 className='h-4 w-4' />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>删除外部订阅</TooltipContent>
                            </Tooltip>
                          </div>
                        ),
                        headerClassName: 'text-center',
                        cellClassName: 'text-center',
                        width: '130px',
                      },
                    ] as DataTableColumn<ExternalSubscription>[]
                  }
                  mobileCard={{
                    header: (sub) => {
                      const nodes = nodesByTag[sub.name] ?? []
                      // 优先使用实际查询到的节点数量，如果还没加载则使用数据库存储的数量
                      const nodeCount = allNodesData
                        ? nodes.length
                        : sub.node_count
                      return (
                        <div className='mb-1 flex items-center justify-between gap-2'>
                          <div className='flex min-w-0 flex-1 items-center gap-2'>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Badge
                                  variant='secondary'
                                  className='cursor-help'
                                >
                                  {nodeCount} 节点
                                </Badge>
                              </TooltipTrigger>
                              <TooltipContent className='max-h-60 max-w-64 overflow-y-auto p-2'>
                                <div className='mb-1 text-xs font-medium'>
                                  {sub.name} 的节点
                                </div>
                                {nodes.length > 0 ? (
                                  <ul className='space-y-0.5'>
                                    {nodes.map((nodeName, idx) => (
                                      <li
                                        key={idx}
                                        className='truncate text-xs'
                                      >
                                        <Twemoji>{nodeName}</Twemoji>
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <div className='text-xs'>暂无节点</div>
                                )}
                              </TooltipContent>
                            </Tooltip>
                            <div className='truncate text-sm font-medium'>
                              {sub.name}
                            </div>
                            {sub.name_prefix ? (
                              <span
                                className='text-muted-foreground max-w-[8rem] truncate text-[10px]'
                                title={sub.name_prefix}
                              >
                                {sub.name_prefix}
                              </span>
                            ) : null}
                            {sub.auto_update && (
                              <div className='text-muted-foreground text-[10px]'>
                                定时更新 ·{' '}
                                {sub.update_interval_minutes >= 60
                                  ? `${Math.round(sub.update_interval_minutes / 60)} 小时`
                                  : `${sub.update_interval_minutes} 分钟`}
                              </div>
                            )}
                          </div>
                          <div className='flex items-center gap-1'>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant='outline'
                                  size='icon'
                                  className='size-8 shrink-0'
                                  aria-label={`编辑外部订阅 ${sub.name}`}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setEditingExternalSub(sub)
                                    setEditExternalSubForm({
                                      name: sub.name,
                                      url: sub.url,
                                      user_agent: sub.user_agent,
                                      traffic_mode: sub.traffic_mode || 'both',
                                      auto_update: Boolean(sub.auto_update),
                                      update_interval_minutes:
                                        sub.update_interval_minutes > 0
                                          ? sub.update_interval_minutes
                                          : 60,
                                      name_prefix: sub.name_prefix || '',
                                    })
                                    setEditExternalSubDialogOpen(true)
                                  }}
                                >
                                  <Edit className='size-4' />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>编辑外部订阅</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant='outline'
                                  size='icon'
                                  className='size-8 shrink-0'
                                  aria-label={`同步外部订阅 ${sub.name}`}
                                  disabled={
                                    syncingSingleId === sub.id ||
                                    syncExternalSubsMutation.isPending
                                  }
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    syncSingleExternalSubMutation.mutate(sub.id)
                                  }}
                                >
                                  <RefreshCw
                                    className={`size-4 ${syncingSingleId === sub.id ? 'animate-spin' : ''}`}
                                  />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>同步订阅</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant='outline'
                                  size='icon'
                                  className='text-destructive hover:text-destructive hover:bg-destructive/10 size-8 shrink-0'
                                  aria-label={`删除外部订阅 ${sub.name}`}
                                  disabled={deleteExternalSubMutation.isPending}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setDeletingExternalSub(sub)
                                  }}
                                >
                                  <Trash2 className='size-4' />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>删除外部订阅</TooltipContent>
                            </Tooltip>
                          </div>
                        </div>
                      )
                    },
                    fields: [
                      {
                        label: '链接',
                        value: (sub) => (
                          <span className='font-mono text-xs break-all'>
                            {sub.url}
                          </span>
                        ),
                      },
                      {
                        label: '流量',
                        value: (sub) => {
                          if (sub.total <= 0) {
                            return (
                              <span className='text-muted-foreground'>-</span>
                            )
                          }
                          // 根据 traffic_mode 计算已用流量
                          const mode = sub.traffic_mode || 'both'
                          const used =
                            mode === 'download'
                              ? sub.download
                              : mode === 'upload'
                                ? sub.upload
                                : sub.upload + sub.download
                          const percentage = Math.min(
                            (used / sub.total) * 100,
                            100
                          )
                          const remaining = Math.max(sub.total - used, 0)
                          const modeLabel =
                            mode === 'download'
                              ? '仅下行'
                              : mode === 'upload'
                                ? '仅上行'
                                : mode === 'none'
                                  ? '不统计'
                                  : '上下行'
                          return (
                            <div className='flex items-center gap-2'>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <div className='flex flex-1 cursor-help items-center gap-2'>
                                    <Progress
                                      value={percentage}
                                      className='h-2 max-w-20 flex-1'
                                    />
                                    <span className='text-xs whitespace-nowrap'>
                                      {formatTrafficGB(used)} /{' '}
                                      {formatTrafficGB(sub.total)}
                                    </span>
                                  </div>
                                </TooltipTrigger>
                                <TooltipContent className='space-y-1'>
                                  <div className='text-xs'>
                                    <span className='font-medium'>上传: </span>
                                    {formatTrafficGB(sub.upload)}
                                  </div>
                                  <div className='text-xs'>
                                    <span className='font-medium'>下载: </span>
                                    {formatTrafficGB(sub.download)}
                                  </div>
                                  <div className='text-xs'>
                                    <span className='font-medium'>剩余: </span>
                                    {formatTrafficGB(remaining)}
                                  </div>
                                  <div className='text-muted-foreground text-xs'>
                                    统计方式: {modeLabel}
                                  </div>
                                </TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant='ghost'
                                    size='icon'
                                    className='h-6 w-6 shrink-0'
                                    aria-label={`切换 ${sub.name} 流量统计方式`}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      // 循环切换: both -> download -> upload -> none -> both
                                      const nextMode =
                                        mode === 'both'
                                          ? 'download'
                                          : mode === 'download'
                                            ? 'upload'
                                            : mode === 'upload'
                                              ? 'none'
                                              : 'both'
                                      updateExternalSubMutation.mutate({
                                        id: sub.id,
                                        name: sub.name,
                                        url: sub.url,
                                        user_agent: sub.user_agent,
                                        traffic_mode: nextMode,
                                      })
                                    }}
                                    disabled={
                                      updateExternalSubMutation.isPending
                                    }
                                  >
                                    {mode === 'download' ? (
                                      <Download className='h-3 w-3' />
                                    ) : mode === 'upload' ? (
                                      <Upload className='h-3 w-3' />
                                    ) : (
                                      <svg
                                        className='h-3 w-3'
                                        viewBox='0 0 24 24'
                                        fill='none'
                                        stroke='currentColor'
                                        strokeWidth='2'
                                        strokeLinecap='round'
                                        strokeLinejoin='round'
                                      >
                                        <path d='M12 5v14M5 12l7-7 7 7M5 12l7 7 7-7' />
                                      </svg>
                                    )}
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>
                                  <span>切换统计方式: {modeLabel}</span>
                                </TooltipContent>
                              </Tooltip>
                            </div>
                          )
                        },
                      },
                      {
                        label: '到期',
                        value: (sub) =>
                          sub.expire
                            ? dateFormatter.format(new Date(sub.expire))
                            : '-',
                      },
                      {
                        label: '最后同步',
                        value: (sub) =>
                          sub.last_sync_at
                            ? dateFormatter.format(new Date(sub.last_sync_at))
                            : '-',
                      },
                    ],
                  }}
                />
              )}
            </CardContent>
          </CollapsibleContent>
        </Card>
      </Collapsible>

      <ConfirmDialog
        open={deletingExternalSub !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingExternalSub(null)
        }}
        title='确认删除'
        desc={`确定要删除外部订阅 "${deletingExternalSub?.name ?? ''}" 吗？此操作不会删除已同步的节点，但会停止后续同步。`}
        cancelBtnText='取消'
        confirmText='删除'
        destructive
        isLoading={isDeleting}
        handleConfirm={() => {
          if (deletingExternalSub) {
            onDelete(deletingExternalSub.id)
            setDeletingExternalSub(null)
          }
        }}
      />
    </>
  )
}
