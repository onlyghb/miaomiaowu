import { useState, type Dispatch, type SetStateAction } from 'react'
import {
  addDays,
  differenceInCalendarDays,
  format,
  isPast,
  isToday,
} from 'date-fns'
import { useQueryClient } from '@tanstack/react-query'
import {
  Calendar as CalendarIcon,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Edit,
  Info,
  Layers,
  Plus,
  Settings,
  Trash2,
  Upload,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import {
  SUBSCRIPTION_QUERY_KEYS,
  type CustomRuleItem,
  type OverrideScriptItem,
  type ProbeServerItem,
  type V3TemplateListItem,
} from '@/hooks/use-subscription-queries'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Progress } from '@/components/ui/progress'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTable, type DataTableColumn } from '@/components/data-table'
import { TYPE_COLORS, TYPE_LABELS, type SubscribeFile } from './types'

interface SubscribeFilesSectionProps {
  files: SubscribeFile[]
  isLoading: boolean
  highlightedName?: string | null
  isV3Mode: boolean
  v3Templates: V3TemplateListItem[]
  allNodeTags: string[]
  probeServers: ProbeServerItem[]
  dateFormatter: Intl.DateTimeFormat
  subscribeTrafficMap: Map<number, { limit_gb: number; used_gb: number }>
  probeTotal?: { limit_gb: number; used_gb: number }
  enabledCustomRules: CustomRuleItem[]
  enabledOverrideScripts: OverrideScriptItem[]
  overridePopoverFileId: number | null
  onOverridePopoverOpenChange: (fileId: number | null) => void
  expirePopoverFileId: number | null
  setExpirePopoverFileId: Dispatch<SetStateAction<number | null>>
  customDateFileId: number | null
  setCustomDateFileId: Dispatch<SetStateAction<number | null>>
  mobileExpirePopoverFileId: number | null
  setMobileExpirePopoverFileId: Dispatch<SetStateAction<number | null>>
  mobileCustomDateFileId: number | null
  setMobileCustomDateFileId: Dispatch<SetStateAction<number | null>>
  customLinkFileId: number | null
  setCustomLinkFileId: Dispatch<SetStateAction<number | null>>
  customLinkInput: string
  setCustomLinkInput: Dispatch<SetStateAction<string>>
  userShortCodes: Record<string, string>
  setUserShortCodes: Dispatch<SetStateAction<Record<string, string>>>
  subscriptionUsersData?: Array<{
    username: string
    user_short_code: string
    custom_user_short_code: string
  }>
  isSubscriptionUsersLoading: boolean
  isUpdatingMetadata: boolean
  onUpdateMetadata: (
    variables: { id: number; data: any },
    options?: { onSuccess?: () => void }
  ) => void
  isUpdatingUserShortCode: boolean
  onUpdateUserShortCode: (variables: {
    username: string
    custom_short_code: string
  }) => void
  isReordering: boolean
  onMoveUp: (index: number) => void
  onMoveDown: (index: number) => void
  isDeleting: boolean
  onDelete: (id: number) => void
  onEditMetadata: (file: SubscribeFile) => void
  onEditConfig: (file: SubscribeFile) => void
  onOpenUploadDialog: () => void
  onOpenAggregateDialog: () => void
  onNavigateGenerator: () => void
  onNavigateNodes: () => void
}

export function SubscribeFilesSection({
  files,
  isLoading,
  highlightedName,
  isV3Mode,
  v3Templates,
  allNodeTags,
  probeServers,
  dateFormatter,
  subscribeTrafficMap,
  probeTotal,
  enabledCustomRules,
  enabledOverrideScripts,
  overridePopoverFileId,
  onOverridePopoverOpenChange,
  expirePopoverFileId,
  setExpirePopoverFileId,
  customDateFileId,
  setCustomDateFileId,
  mobileExpirePopoverFileId,
  setMobileExpirePopoverFileId,
  mobileCustomDateFileId,
  setMobileCustomDateFileId,
  customLinkFileId,
  setCustomLinkFileId,
  customLinkInput,
  setCustomLinkInput,
  userShortCodes,
  setUserShortCodes,
  subscriptionUsersData,
  isSubscriptionUsersLoading,
  isUpdatingMetadata,
  onUpdateMetadata,
  isUpdatingUserShortCode,
  onUpdateUserShortCode,
  isReordering,
  onMoveUp: handleMoveUp,
  onMoveDown: handleMoveDown,
  isDeleting,
  onDelete: handleDelete,
  onEditMetadata: handleEditMetadata,
  onEditConfig: handleEditConfig,
  onOpenUploadDialog,
  onOpenAggregateDialog,
  onNavigateGenerator,
  onNavigateNodes,
}: SubscribeFilesSectionProps) {
  const queryClient = useQueryClient()
  const [deletingFile, setDeletingFile] = useState<SubscribeFile | null>(null)

  const updateMetadataMutation = {
    isPending: isUpdatingMetadata,
    mutate: onUpdateMetadata,
  }
  const updateUserShortCodeMutation = {
    isPending: isUpdatingUserShortCode,
    mutate: onUpdateUserShortCode,
  }
  const reorderMutation = { isPending: isReordering }
  const deleteMutation = { isPending: isDeleting }
  const subscriptionUsersQuery = {
    data: subscriptionUsersData,
    isLoading: isSubscriptionUsersLoading,
  }

  return (
    <>
      <Card>
        <CardHeader>
          <div className='flex flex-wrap items-center justify-between gap-3'>
            <div>
              <CardTitle>订阅列表 ({files.length})</CardTitle>
              <CardDescription>已添加的订阅文件</CardDescription>
            </div>
            <div className='flex flex-wrap items-center gap-2'>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={onOpenUploadDialog}
              >
                <Upload className='mr-1.5 h-4 w-4' />
                上传文件
              </Button>
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={onOpenAggregateDialog}
              >
                <Layers className='mr-1.5 h-4 w-4' />
                聚合订阅
              </Button>
              <Button type='button' size='sm' onClick={onNavigateGenerator}>
                <Plus className='mr-1.5 h-4 w-4' />
                生成订阅
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className='text-muted-foreground py-8 text-center'>
              加载中...
            </div>
          ) : files.length === 0 ? (
            <div className='flex flex-col items-center justify-center py-10 text-center'>
              <p className='text-muted-foreground mb-4 text-sm'>暂无订阅文件</p>
              <div className='flex flex-wrap items-center justify-center gap-2.5'>
                <Button type='button' size='sm' onClick={onNavigateGenerator}>
                  前往生成订阅
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={onNavigateNodes}
                >
                  导入外部节点
                </Button>
              </div>
            </div>
          ) : (
            <DataTable
              data={files}
              getRowKey={(file) => file.id}
              emptyText='暂无订阅文件'
              rowClassName={(file) =>
                highlightedName &&
                (file.name === highlightedName ||
                  file.filename === highlightedName)
                  ? 'bg-primary/10 ring-1 ring-inset ring-primary/40 transition-colors'
                  : ''
              }
              columns={
                [
                  {
                    header: '订阅名称',
                    cell: (file) => {
                      const isHighlighted = Boolean(
                        highlightedName &&
                          (file.name === highlightedName ||
                            file.filename === highlightedName)
                      )
                      return (
                        <div className='space-y-1'>
                          <div className='flex items-center gap-1.5'>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className='block max-w-[16ch] truncate font-medium'>
                                  {file.name}
                                </span>
                              </TooltipTrigger>
                              <TooltipContent>{file.name}</TooltipContent>
                            </Tooltip>
                            {isHighlighted && (
                              <Badge variant='default' className='text-[10px]'>
                                新保存
                              </Badge>
                            )}
                          </div>
                          {file.all_nodes && (
                            <Badge variant='secondary'>
                              永久订阅 · 全部节点
                            </Badge>
                          )}
                        </div>
                      )
                    },
                  },
                  {
                    header: '',
                    cell: (file) =>
                      file.description ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Info className='text-muted-foreground h-4 w-4 cursor-help' />
                          </TooltipTrigger>
                          <TooltipContent className='max-w-xs'>
                            {file.description}
                          </TooltipContent>
                        </Tooltip>
                      ) : null,
                    width: '36px',
                  },
                  {
                    header: '过期时间',
                    cell: (file) => {
                      const handleQuickExpire = (
                        days: number | 'expired' | Date
                      ) => {
                        let newExpireAt: string | null = null

                        if (days === 'expired') {
                          newExpireAt = new Date().toISOString()
                        } else if (days instanceof Date) {
                          newExpireAt = days.toISOString()
                        } else {
                          const baseDate = file.expire_at
                            ? new Date(file.expire_at)
                            : new Date()
                          newExpireAt = addDays(baseDate, days).toISOString()
                        }

                        updateMetadataMutation.mutate(
                          {
                            id: file.id,
                            data: {
                              name: file.name,
                              description: file.description,
                              auto_sync_custom_rules:
                                file.auto_sync_custom_rules,
                              expire_at: newExpireAt,
                            },
                          },
                          {
                            onSuccess: () => {
                              setExpirePopoverFileId(null)
                              setCustomDateFileId(null)
                              toast.success('过期时间已更新')
                            },
                          }
                        )
                      }

                      const getExpirationStatus = () => {
                        if (!file.expire_at) return null

                        const expireDate = new Date(file.expire_at)

                        // 先检查是否是今天过期
                        if (isToday(expireDate)) {
                          return {
                            status: 'expiring',
                            label: '今天过期',
                            className:
                              'bg-yellow-500/10 text-yellow-700 dark:text-yellow-400',
                          }
                        }

                        // 再检查是否已过期
                        if (isPast(expireDate)) {
                          return {
                            status: 'expired',
                            label: '已过期',
                            className:
                              'bg-red-500/10 text-red-700 dark:text-red-400',
                          }
                        }

                        // 计算剩余天数（使用日历天数）
                        const daysRemaining = differenceInCalendarDays(
                          expireDate,
                          new Date()
                        )

                        if (daysRemaining <= 7) {
                          return {
                            status: 'expiring',
                            label: `${daysRemaining}天后过期`,
                            className:
                              'bg-yellow-500/10 text-yellow-700 dark:text-yellow-400',
                          }
                        }

                        return {
                          status: 'valid',
                          label: format(expireDate, 'yyyy-MM-dd HH:mm'),
                          className:
                            'bg-green-500/10 text-green-700 dark:text-green-400',
                        }
                      }

                      const expirationStatus = getExpirationStatus()

                      return (
                        <Popover
                          open={expirePopoverFileId === file.id}
                          onOpenChange={(open) =>
                            setExpirePopoverFileId(open ? file.id : null)
                          }
                        >
                          <PopoverTrigger asChild>
                            <Button
                              variant='ghost'
                              size='sm'
                              className='h-8 px-2 whitespace-nowrap'
                            >
                              {expirationStatus ? (
                                <Badge
                                  variant='outline'
                                  className={expirationStatus.className}
                                >
                                  {expirationStatus.label}
                                </Badge>
                              ) : (
                                <span className='text-muted-foreground text-sm'>
                                  未设置
                                </span>
                              )}
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent className='w-auto p-2' align='start'>
                            <div className='flex flex-col gap-2'>
                              <Button
                                variant='outline'
                                size='sm'
                                onClick={() => handleQuickExpire(30)}
                                disabled={updateMetadataMutation.isPending}
                              >
                                延长30天
                              </Button>
                              <Button
                                variant='outline'
                                size='sm'
                                onClick={() => handleQuickExpire('expired')}
                                disabled={updateMetadataMutation.isPending}
                              >
                                标记过期
                              </Button>
                              <Popover
                                open={customDateFileId === file.id}
                                onOpenChange={(open) =>
                                  setCustomDateFileId(open ? file.id : null)
                                }
                              >
                                <PopoverTrigger asChild>
                                  <Button variant='outline' size='sm'>
                                    <CalendarIcon className='mr-2 h-4 w-4' />
                                    选择时间
                                  </Button>
                                </PopoverTrigger>
                                <PopoverContent
                                  className='w-auto p-0'
                                  align='start'
                                >
                                  <Calendar
                                    mode='single'
                                    selected={
                                      file.expire_at
                                        ? new Date(file.expire_at)
                                        : undefined
                                    }
                                    onSelect={(date) => {
                                      if (date) {
                                        handleQuickExpire(date)
                                      }
                                    }}
                                    disabled={(date) => date < new Date()}
                                    initialFocus
                                  />
                                </PopoverContent>
                              </Popover>
                              {file.expire_at && (
                                <Button
                                  variant='outline'
                                  size='sm'
                                  onClick={() => {
                                    updateMetadataMutation.mutate(
                                      {
                                        id: file.id,
                                        data: {
                                          name: file.name,
                                          description: file.description,
                                          auto_sync_custom_rules:
                                            file.auto_sync_custom_rules,
                                          expire_at: null,
                                        },
                                      },
                                      {
                                        onSuccess: () => {
                                          setExpirePopoverFileId(null)
                                          toast.success('已清除过期时间')
                                        },
                                      }
                                    )
                                  }}
                                  disabled={updateMetadataMutation.isPending}
                                  className='text-destructive hover:text-destructive'
                                >
                                  清除过期时间
                                </Button>
                              )}
                            </div>
                          </PopoverContent>
                        </Popover>
                      )
                    },
                    width: '180px',
                  },
                  {
                    header: '覆写配置',
                    cell: (file) => {
                      const ruleIds = file.selected_custom_rule_ids || []
                      const scriptIds = file.selected_override_script_ids || []
                      const totalSelected = ruleIds.length + scriptIds.length
                      const totalAvailable =
                        enabledCustomRules.length +
                        enabledOverrideScripts.length
                      const isEnabled = file.auto_sync_custom_rules
                      return (
                        <Popover
                          open={overridePopoverFileId === file.id}
                          onOpenChange={(open) =>
                            onOverridePopoverOpenChange(open ? file.id : null)
                          }
                        >
                          <PopoverTrigger asChild>
                            <Button
                              variant='outline'
                              size='sm'
                              className='h-8 w-[120px] justify-between text-xs'
                              disabled={updateMetadataMutation.isPending}
                            >
                              <span className='truncate'>
                                {!isEnabled
                                  ? '未启用'
                                  : totalSelected === 0
                                    ? totalAvailable > 0
                                      ? `全部(${totalAvailable})`
                                      : '全部'
                                    : `${totalSelected} 项`}
                              </span>
                              <ChevronDown className='h-3 w-3 shrink-0 opacity-50' />
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent
                            className='w-[240px] p-1'
                            align='start'
                          >
                            <div className='flex max-h-[400px] flex-col overflow-y-auto'>
                              <Button
                                variant='ghost'
                                size='sm'
                                className={cn(
                                  'h-8 justify-start text-xs',
                                  !isEnabled && 'bg-accent'
                                )}
                                onClick={() => {
                                  updateMetadataMutation.mutate(
                                    {
                                      id: file.id,
                                      data: {
                                        name: file.name,
                                        description: file.description,
                                        auto_sync_custom_rules: false,
                                        selected_custom_rule_ids: [],
                                        selected_override_script_ids: [],
                                      },
                                    },
                                    {
                                      onSuccess: () =>
                                        toast.success('已关闭覆写'),
                                    }
                                  )
                                }}
                              >
                                {!isEnabled && (
                                  <Check className='mr-2 h-3 w-3' />
                                )}
                                <span className={!isEnabled ? '' : 'ml-5'}>
                                  不启用
                                </span>
                              </Button>
                              <Button
                                variant='ghost'
                                size='sm'
                                className={cn(
                                  'h-8 justify-start text-xs',
                                  isEnabled &&
                                    totalSelected === 0 &&
                                    'bg-accent'
                                )}
                                onClick={() => {
                                  updateMetadataMutation.mutate(
                                    {
                                      id: file.id,
                                      data: {
                                        name: file.name,
                                        description: file.description,
                                        auto_sync_custom_rules: true,
                                        selected_custom_rule_ids: [],
                                        selected_override_script_ids: [],
                                      },
                                    },
                                    {
                                      onSuccess: () =>
                                        toast.success('已启用全部覆写'),
                                    }
                                  )
                                }}
                              >
                                {isEnabled && totalSelected === 0 && (
                                  <Check className='mr-2 h-3 w-3' />
                                )}
                                <span
                                  className={
                                    isEnabled && totalSelected === 0
                                      ? ''
                                      : 'ml-5'
                                  }
                                >
                                  全部启用
                                </span>
                              </Button>
                              {enabledCustomRules.length > 0 && (
                                <>
                                  <div className='text-muted-foreground mt-1 border-t px-2 py-1.5 pt-1.5 text-xs font-medium'>
                                    自定义规则
                                  </div>
                                  {enabledCustomRules.map((rule) => {
                                    const isSelected =
                                      isEnabled &&
                                      (totalSelected === 0 ||
                                        ruleIds.includes(rule.id))
                                    return (
                                      <Button
                                        key={`rule-${rule.id}`}
                                        variant='ghost'
                                        size='sm'
                                        className={cn(
                                          'h-8 justify-start text-xs',
                                          isSelected && 'bg-accent'
                                        )}
                                        onClick={() => {
                                          let newRuleIds: number[]
                                          let newScriptIds: number[]
                                          if (!isEnabled) {
                                            newRuleIds = [rule.id]
                                            newScriptIds = []
                                          } else if (totalSelected === 0) {
                                            newRuleIds = enabledCustomRules
                                              .filter((r) => r.id !== rule.id)
                                              .map((r) => r.id)
                                            newScriptIds =
                                              enabledOverrideScripts.map(
                                                (s) => s.id
                                              )
                                          } else {
                                            newRuleIds = ruleIds.includes(
                                              rule.id
                                            )
                                              ? ruleIds.filter(
                                                  (id) => id !== rule.id
                                                )
                                              : [...ruleIds, rule.id]
                                            newScriptIds = scriptIds
                                          }
                                          if (
                                            newRuleIds.length ===
                                              enabledCustomRules.length &&
                                            newScriptIds.length ===
                                              enabledOverrideScripts.length
                                          ) {
                                            newRuleIds = []
                                            newScriptIds = []
                                          }
                                          const allEmpty =
                                            newRuleIds.length === 0 &&
                                            newScriptIds.length === 0
                                          updateMetadataMutation.mutate({
                                            id: file.id,
                                            data: {
                                              name: file.name,
                                              description: file.description,
                                              auto_sync_custom_rules: !allEmpty,
                                              selected_custom_rule_ids:
                                                newRuleIds,
                                              selected_override_script_ids:
                                                newScriptIds,
                                            },
                                          })
                                        }}
                                      >
                                        {isSelected && (
                                          <Check className='mr-2 h-3 w-3' />
                                        )}
                                        <span
                                          className={isSelected ? '' : 'ml-5'}
                                        >
                                          {rule.name}
                                        </span>
                                        <Badge
                                          variant='outline'
                                          className='ml-auto px-1 py-0 text-[10px]'
                                        >
                                          {rule.type}
                                        </Badge>
                                      </Button>
                                    )
                                  })}
                                </>
                              )}
                              {enabledOverrideScripts.length > 0 && (
                                <>
                                  <div className='text-muted-foreground mt-1 border-t px-2 py-1.5 pt-1.5 text-xs font-medium'>
                                    覆写脚本
                                  </div>
                                  {enabledOverrideScripts.map((script) => {
                                    const isSelected =
                                      isEnabled &&
                                      (totalSelected === 0 ||
                                        scriptIds.includes(script.id))
                                    return (
                                      <Button
                                        key={`script-${script.id}`}
                                        variant='ghost'
                                        size='sm'
                                        className={cn(
                                          'h-8 justify-start text-xs',
                                          isSelected && 'bg-accent'
                                        )}
                                        onClick={() => {
                                          let newScriptIds: number[]
                                          let newRuleIds: number[]
                                          if (!isEnabled) {
                                            newScriptIds = [script.id]
                                            newRuleIds = []
                                          } else if (totalSelected === 0) {
                                            newScriptIds =
                                              enabledOverrideScripts
                                                .filter(
                                                  (s) => s.id !== script.id
                                                )
                                                .map((s) => s.id)
                                            newRuleIds = enabledCustomRules.map(
                                              (r) => r.id
                                            )
                                          } else {
                                            newScriptIds = scriptIds.includes(
                                              script.id
                                            )
                                              ? scriptIds.filter(
                                                  (id) => id !== script.id
                                                )
                                              : [...scriptIds, script.id]
                                            newRuleIds = ruleIds
                                          }
                                          if (
                                            newRuleIds.length ===
                                              enabledCustomRules.length &&
                                            newScriptIds.length ===
                                              enabledOverrideScripts.length
                                          ) {
                                            newRuleIds = []
                                            newScriptIds = []
                                          }
                                          const allEmpty =
                                            newRuleIds.length === 0 &&
                                            newScriptIds.length === 0
                                          updateMetadataMutation.mutate({
                                            id: file.id,
                                            data: {
                                              name: file.name,
                                              description: file.description,
                                              auto_sync_custom_rules: !allEmpty,
                                              selected_custom_rule_ids:
                                                newRuleIds,
                                              selected_override_script_ids:
                                                newScriptIds,
                                            },
                                          })
                                        }}
                                      >
                                        {isSelected && (
                                          <Check className='mr-2 h-3 w-3' />
                                        )}
                                        <span
                                          className={isSelected ? '' : 'ml-5'}
                                        >
                                          {script.name}
                                        </span>
                                        <Badge
                                          variant='outline'
                                          className='ml-auto px-1 py-0 text-[10px]'
                                        >
                                          {script.hook === 'post_fetch'
                                            ? '获取后'
                                            : '保存前'}
                                        </Badge>
                                      </Button>
                                    )
                                  })}
                                </>
                              )}
                            </div>
                          </PopoverContent>
                        </Popover>
                      )
                    },
                    headerClassName: 'text-center',
                    cellClassName: 'text-center',
                    width: '140px',
                  },
                  {
                    header: '自定义连接',
                    cell: (file) => {
                      const code = file.custom_short_code || ''
                      return (
                        <Popover
                          open={customLinkFileId === file.id}
                          onOpenChange={(open) => {
                            if (open) {
                              setCustomLinkFileId(file.id)
                              setCustomLinkInput(code)
                              setUserShortCodes({})
                            } else {
                              setCustomLinkFileId(null)
                            }
                          }}
                        >
                          <PopoverTrigger asChild>
                            <Button
                              variant='ghost'
                              size='sm'
                              className='h-8 max-w-[80px] truncate px-2 font-mono text-xs'
                            >
                              {code ? (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <span>
                                      {code.length > 6
                                        ? code.slice(0, 6) + '…'
                                        : code}
                                    </span>
                                  </TooltipTrigger>
                                  {code.length > 6 && (
                                    <TooltipContent>{code}</TooltipContent>
                                  )}
                                </Tooltip>
                              ) : (
                                <span className='text-muted-foreground'>-</span>
                              )}
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent
                            className='w-[280px] p-3'
                            align='start'
                          >
                            <div className='space-y-2'>
                              <p className='text-muted-foreground text-xs'>
                                订阅短链接（仅字母数字）
                              </p>
                              <Input
                                value={customLinkInput}
                                onChange={(e) =>
                                  setCustomLinkInput(e.target.value)
                                }
                                placeholder='例: mylink'
                                className='h-8 font-mono text-xs'
                              />
                              <div className='flex gap-1'>
                                <Button
                                  size='sm'
                                  className='h-7 flex-1 text-xs'
                                  disabled={updateMetadataMutation.isPending}
                                  onClick={() => {
                                    updateMetadataMutation.mutate(
                                      {
                                        id: file.id,
                                        data: {
                                          name: file.name,
                                          description: file.description,
                                          auto_sync_custom_rules:
                                            file.auto_sync_custom_rules,
                                          custom_short_code:
                                            customLinkInput.trim() || null,
                                        },
                                      },
                                      {
                                        onSuccess: () => {
                                          setCustomLinkFileId(null)
                                          toast.success(
                                            customLinkInput.trim()
                                              ? '自定义连接已设置'
                                              : '自定义连接已清除'
                                          )
                                        },
                                      }
                                    )
                                  }}
                                >
                                  保存
                                </Button>
                                {code && (
                                  <Button
                                    variant='outline'
                                    size='sm'
                                    className='h-7 text-xs'
                                    disabled={updateMetadataMutation.isPending}
                                    onClick={() => {
                                      updateMetadataMutation.mutate(
                                        {
                                          id: file.id,
                                          data: {
                                            name: file.name,
                                            description: file.description,
                                            auto_sync_custom_rules:
                                              file.auto_sync_custom_rules,
                                            custom_short_code: '',
                                          },
                                        },
                                        {
                                          onSuccess: () => {
                                            setCustomLinkFileId(null)
                                            toast.success('自定义连接已清除')
                                          },
                                        }
                                      )
                                    }}
                                  >
                                    清除
                                  </Button>
                                )}
                              </div>
                            </div>
                            {subscriptionUsersQuery.data &&
                              subscriptionUsersQuery.data.length > 0 && (
                                <div className='mt-3 space-y-2 border-t pt-3'>
                                  <p className='text-muted-foreground text-xs'>
                                    用户短链接
                                  </p>
                                  {subscriptionUsersQuery.data.map((user) => {
                                    const currentValue =
                                      userShortCodes[user.username] ??
                                      (user.custom_user_short_code ||
                                        user.user_short_code)
                                    return (
                                      <div
                                        key={user.username}
                                        className='space-y-1'
                                      >
                                        <Label className='text-muted-foreground text-xs font-normal'>
                                          {user.username}
                                        </Label>
                                        <div className='flex gap-1'>
                                          <Input
                                            value={currentValue}
                                            onChange={(e) =>
                                              setUserShortCodes((prev) => ({
                                                ...prev,
                                                [user.username]: e.target.value,
                                              }))
                                            }
                                            placeholder='用户短码'
                                            className='h-7 flex-1 font-mono text-xs'
                                          />
                                          <Button
                                            size='sm'
                                            className='h-7 px-2 text-xs'
                                            disabled={
                                              updateUserShortCodeMutation.isPending
                                            }
                                            onClick={() => {
                                              const val = (
                                                userShortCodes[user.username] ??
                                                currentValue
                                              ).trim()
                                              updateUserShortCodeMutation.mutate(
                                                {
                                                  username: user.username,
                                                  custom_short_code: val,
                                                }
                                              )
                                            }}
                                          >
                                            保存
                                          </Button>
                                        </div>
                                      </div>
                                    )
                                  })}
                                </div>
                              )}
                            {subscriptionUsersQuery.isLoading && (
                              <div className='mt-3 border-t pt-3'>
                                <p className='text-muted-foreground text-center text-xs'>
                                  加载中...
                                </p>
                              </div>
                            )}
                          </PopoverContent>
                        </Popover>
                      )
                    },
                    headerClassName: 'text-center',
                    cellClassName: 'text-center',
                    width: '120px',
                  },
                  // V3 模板绑定列（仅 v3 模式显示）
                  ...(isV3Mode
                    ? ([
                        {
                          header: 'V3 模板',
                          cell: (file: SubscribeFile) => {
                            const selectedTemplate = v3Templates.find(
                              (t) => t.filename === file.template_filename
                            )
                            return (
                              <Popover>
                                <PopoverTrigger asChild>
                                  <Button
                                    variant='outline'
                                    size='sm'
                                    className='h-8 w-[140px] justify-between text-xs'
                                    disabled={updateMetadataMutation.isPending}
                                  >
                                    <span className='truncate'>
                                      {selectedTemplate
                                        ? selectedTemplate.name
                                        : '选择模板'}
                                    </span>
                                    <ChevronDown className='h-3 w-3 shrink-0 opacity-50' />
                                  </Button>
                                </PopoverTrigger>
                                <PopoverContent
                                  className='w-[200px] p-1'
                                  align='start'
                                >
                                  <div className='flex flex-col'>
                                    <Button
                                      variant='ghost'
                                      size='sm'
                                      className={cn(
                                        'h-8 justify-start text-xs',
                                        !file.template_filename && 'bg-accent'
                                      )}
                                      onClick={() => {
                                        updateMetadataMutation.mutate(
                                          {
                                            id: file.id,
                                            data: {
                                              name: file.name,
                                              description: file.description,
                                              auto_sync_custom_rules:
                                                file.auto_sync_custom_rules,
                                              template_filename: '',
                                            },
                                          },
                                          {
                                            onSuccess: () => {
                                              toast.success('已解除模板绑定')
                                            },
                                          }
                                        )
                                      }}
                                    >
                                      {!file.template_filename && (
                                        <Check className='mr-2 h-3 w-3' />
                                      )}
                                      <span
                                        className={
                                          !file.template_filename ? '' : 'ml-5'
                                        }
                                      >
                                        无
                                      </span>
                                    </Button>
                                    {v3Templates.map((template) => (
                                      <Button
                                        key={template.filename}
                                        variant='ghost'
                                        size='sm'
                                        className={cn(
                                          'h-8 justify-start text-xs',
                                          file.template_filename ===
                                            template.filename && 'bg-accent'
                                        )}
                                        onClick={() => {
                                          updateMetadataMutation.mutate(
                                            {
                                              id: file.id,
                                              data: {
                                                name: file.name,
                                                description: file.description,
                                                auto_sync_custom_rules:
                                                  file.auto_sync_custom_rules,
                                                template_filename:
                                                  template.filename,
                                              },
                                            },
                                            {
                                              onSuccess: () => {
                                                toast.success(
                                                  `已绑定模板: ${template.name}`
                                                )
                                              },
                                            }
                                          )
                                        }}
                                      >
                                        {file.template_filename ===
                                          template.filename && (
                                          <Check className='mr-2 h-3 w-3' />
                                        )}
                                        <span
                                          className={
                                            file.template_filename ===
                                            template.filename
                                              ? ''
                                              : 'ml-5'
                                          }
                                        >
                                          {template.name}
                                        </span>
                                      </Button>
                                    ))}
                                  </div>
                                </PopoverContent>
                              </Popover>
                            )
                          },
                          headerClassName: 'text-center',
                          cellClassName: 'text-center',
                          width: '160px',
                        },
                        // 节点标签选择列（仅绑定模板时显示）
                        {
                          header: '节点标签',
                          cell: (file: SubscribeFile) => {
                            if (file.all_nodes) {
                              return (
                                <Badge variant='secondary'>
                                  全部节点（自动更新）
                                </Badge>
                              )
                            }
                            if (!file.template_filename) {
                              return (
                                <span className='text-muted-foreground text-xs'>
                                  -
                                </span>
                              )
                            }
                            const selectedTags = file.selected_tags || []
                            return (
                              <Popover>
                                <PopoverTrigger asChild>
                                  <Button
                                    variant='outline'
                                    size='sm'
                                    className='h-8 w-[120px] justify-between text-xs'
                                    disabled={updateMetadataMutation.isPending}
                                  >
                                    <span className='truncate'>
                                      {selectedTags.length === 1
                                        ? selectedTags[0]
                                        : selectedTags.length > 1
                                          ? `${selectedTags.length} 个标签`
                                          : '全部节点'}
                                    </span>
                                    <ChevronDown className='h-3 w-3 shrink-0 opacity-50' />
                                  </Button>
                                </PopoverTrigger>
                                <PopoverContent
                                  className='w-[200px] p-1'
                                  align='start'
                                >
                                  <div className='flex max-h-[300px] flex-col overflow-y-auto'>
                                    <Button
                                      variant='ghost'
                                      size='sm'
                                      className={cn(
                                        'h-8 justify-start text-xs',
                                        selectedTags.length === 0 && 'bg-accent'
                                      )}
                                      onClick={() => {
                                        updateMetadataMutation.mutate(
                                          {
                                            id: file.id,
                                            data: {
                                              name: file.name,
                                              description: file.description,
                                              auto_sync_custom_rules:
                                                file.auto_sync_custom_rules,
                                              template_filename:
                                                file.template_filename,
                                              selected_tags: [],
                                            },
                                          },
                                          {
                                            onSuccess: () => {
                                              toast.success(
                                                '已设置为使用全部节点'
                                              )
                                            },
                                          }
                                        )
                                      }}
                                    >
                                      {selectedTags.length === 0 && (
                                        <Check className='mr-2 h-3 w-3' />
                                      )}
                                      <span
                                        className={
                                          selectedTags.length === 0
                                            ? ''
                                            : 'ml-5'
                                        }
                                      >
                                        全部节点
                                      </span>
                                    </Button>
                                    {allNodeTags.map((tag) => {
                                      const isSelected =
                                        selectedTags.includes(tag)
                                      return (
                                        <Button
                                          key={tag}
                                          variant='ghost'
                                          size='sm'
                                          className={cn(
                                            'h-8 justify-start text-xs',
                                            isSelected && 'bg-accent'
                                          )}
                                          onClick={() => {
                                            const newTags = isSelected
                                              ? selectedTags.filter(
                                                  (t) => t !== tag
                                                )
                                              : [...selectedTags, tag]
                                            updateMetadataMutation.mutate(
                                              {
                                                id: file.id,
                                                data: {
                                                  name: file.name,
                                                  description: file.description,
                                                  auto_sync_custom_rules:
                                                    file.auto_sync_custom_rules,
                                                  template_filename:
                                                    file.template_filename,
                                                  selected_tags: newTags,
                                                },
                                              },
                                              {
                                                onSuccess: () => {
                                                  toast.success(
                                                    isSelected
                                                      ? `已移除标签: ${tag}`
                                                      : `已添加标签: ${tag}`
                                                  )
                                                },
                                              }
                                            )
                                          }}
                                        >
                                          {isSelected && (
                                            <Check className='mr-2 h-3 w-3' />
                                          )}
                                          <span
                                            className={isSelected ? '' : 'ml-5'}
                                          >
                                            {tag}
                                          </span>
                                        </Button>
                                      )
                                    })}
                                  </div>
                                </PopoverContent>
                              </Popover>
                            )
                          },
                          headerClassName: 'text-center',
                          cellClassName: 'text-center',
                          width: '140px',
                        },
                      ] as DataTableColumn<SubscribeFile>[])
                    : []),
                  {
                    header: '流量',
                    cell: (file) => {
                      const traffic = subscribeTrafficMap.get(file.id)
                      const isCustom =
                        file.traffic_limit != null || !!file.stats_server_ids
                      const displayTraffic =
                        traffic ||
                        (probeTotal && probeTotal.limit_gb > 0
                          ? probeTotal
                          : null)

                      const progressBar = (() => {
                        if (!displayTraffic || displayTraffic.limit_gb === 0) {
                          return (
                            <span className='text-muted-foreground text-xs'>
                              未配置探针
                            </span>
                          )
                        }
                        const percentage = Math.min(
                          (displayTraffic.used_gb / displayTraffic.limit_gb) *
                            100,
                          100
                        )
                        const remainingGB = Math.max(
                          displayTraffic.limit_gb - displayTraffic.used_gb,
                          0
                        )
                        return (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <div className='w-20 cursor-pointer space-y-1'>
                                <Progress value={percentage} className='h-2' />
                                <div className='text-muted-foreground text-center text-xs'>
                                  {percentage.toFixed(0)}%
                                  {!isCustom && ' (默认)'}
                                </div>
                              </div>
                            </TooltipTrigger>
                            <TooltipContent className='space-y-1'>
                              <div className='text-xs'>
                                <span className='font-medium'>已用: </span>
                                {displayTraffic.used_gb.toFixed(2)} GB
                              </div>
                              <div className='text-xs'>
                                <span className='font-medium'>总量: </span>
                                {displayTraffic.limit_gb.toFixed(2)} GB
                              </div>
                              <div className='text-xs'>
                                <span className='font-medium'>剩余: </span>
                                {remainingGB.toFixed(2)} GB
                              </div>
                              {!isCustom && (
                                <div className='text-muted-foreground text-xs'>
                                  点击可设置独立流量
                                </div>
                              )}
                            </TooltipContent>
                          </Tooltip>
                        )
                      })()

                      let trafficInputRef: HTMLInputElement | null = null

                      return (
                        <Popover>
                          <PopoverTrigger asChild>
                            <div className='cursor-pointer'>{progressBar}</div>
                          </PopoverTrigger>
                          <PopoverContent
                            className='w-72 space-y-3'
                            align='center'
                          >
                            <div className='space-y-1'>
                              <Label className='text-xs'>
                                总流量上限（GB）
                              </Label>
                              <Input
                                type='number'
                                min='0'
                                step='0.01'
                                placeholder='留空则使用探针总流量'
                                defaultValue={
                                  file.traffic_limit != null
                                    ? String(file.traffic_limit)
                                    : ''
                                }
                                ref={(el) => {
                                  trafficInputRef = el
                                }}
                                className='h-8 text-sm'
                              />
                            </div>
                            <div className='space-y-1'>
                              <Label className='text-xs'>统计服务器</Label>
                              {probeServers.length > 0 ? (
                                <div className='flex flex-wrap gap-1'>
                                  {probeServers.map((srv) => {
                                    const currentIds = file.stats_server_ids
                                      ? file.stats_server_ids
                                          .split(',')
                                          .map((s) => s.trim())
                                          .filter(Boolean)
                                      : []
                                    const isSelected = currentIds.includes(
                                      srv.server_id
                                    )
                                    return (
                                      <Button
                                        key={srv.server_id}
                                        variant={
                                          isSelected ? 'default' : 'outline'
                                        }
                                        size='sm'
                                        className='h-6 px-2 text-xs'
                                        onClick={() => {
                                          const newIds = isSelected
                                            ? currentIds.filter(
                                                (id) => id !== srv.server_id
                                              )
                                            : [...currentIds, srv.server_id]
                                          updateMetadataMutation.mutate(
                                            {
                                              id: file.id,
                                              data: {
                                                name: file.name,
                                                description: file.description,
                                                stats_server_ids:
                                                  newIds.join(','),
                                                traffic_limit:
                                                  file.traffic_limit ?? null,
                                              },
                                            },
                                            {
                                              onSuccess: () => {
                                                queryClient.invalidateQueries({
                                                  queryKey: [
                                                    'subscribe-traffic',
                                                  ],
                                                })
                                              },
                                            }
                                          )
                                        }}
                                        disabled={
                                          updateMetadataMutation.isPending
                                        }
                                      >
                                        {srv.name}
                                      </Button>
                                    )
                                  })}
                                </div>
                              ) : (
                                <p className='text-muted-foreground text-xs'>
                                  未配置探针
                                </p>
                              )}
                            </div>
                            <Button
                              size='sm'
                              className='h-7 w-full text-xs'
                              disabled={updateMetadataMutation.isPending}
                              onClick={() => {
                                const val = trafficInputRef?.value ?? ''
                                updateMetadataMutation.mutate(
                                  {
                                    id: file.id,
                                    data: {
                                      name: file.name,
                                      description: file.description,
                                      traffic_limit: val
                                        ? parseFloat(val)
                                        : null,
                                      stats_server_ids: file.stats_server_ids,
                                    },
                                  },
                                  {
                                    onSuccess: () => {
                                      queryClient.invalidateQueries({
                                        queryKey:
                                          SUBSCRIPTION_QUERY_KEYS.subscribeTraffic,
                                      })
                                    },
                                  }
                                )
                              }}
                            >
                              {updateMetadataMutation.isPending
                                ? '保存中...'
                                : '保存流量设置'}
                            </Button>
                          </PopoverContent>
                        </Popover>
                      )
                    },
                    headerClassName: 'text-center',
                    cellClassName: 'text-center',
                    width: '110px',
                  },
                  {
                    header: '',
                    cell: (file) =>
                      file.updated_at ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Clock className='text-muted-foreground h-4 w-4 cursor-help' />
                          </TooltipTrigger>
                          <TooltipContent>
                            {dateFormatter.format(new Date(file.updated_at))}
                          </TooltipContent>
                        </Tooltip>
                      ) : null,
                    width: '36px',
                  },
                  {
                    header: '操作',
                    cell: (file) => {
                      const idx = files.findIndex((f) => f.id === file.id)
                      return (
                        <div className='flex items-center gap-1'>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant='ghost'
                                size='icon'
                                className='h-7 w-7'
                                aria-label={`上移 ${file.name}`}
                                onClick={() => handleMoveUp(idx)}
                                disabled={
                                  idx === 0 || reorderMutation.isPending
                                }
                              >
                                <ChevronUp className='h-4 w-4' />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>上移</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant='ghost'
                                size='icon'
                                className='h-7 w-7'
                                aria-label={`下移 ${file.name}`}
                                onClick={() => handleMoveDown(idx)}
                                disabled={
                                  idx >= files.length - 1 ||
                                  reorderMutation.isPending
                                }
                              >
                                <ChevronDown className='h-4 w-4' />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>下移</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant='ghost'
                                size='sm'
                                aria-label={`编辑 ${file.name} 订阅信息`}
                                onClick={() => handleEditMetadata(file)}
                                disabled={updateMetadataMutation.isPending}
                              >
                                <Settings className='h-4 w-4' />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>编辑订阅信息</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant='ghost'
                                size='sm'
                                aria-label={`编辑 ${file.name} 配置 YAML`}
                                onClick={() => handleEditConfig(file)}
                              >
                                <Edit className='h-4 w-4' />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>编辑 YAML</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant='ghost'
                                size='sm'
                                className='text-destructive hover:text-destructive'
                                aria-label={`删除 ${file.name}`}
                                disabled={deleteMutation.isPending}
                                onClick={() => setDeletingFile(file)}
                              >
                                <Trash2 className='h-4 w-4' />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>删除订阅</TooltipContent>
                          </Tooltip>
                        </div>
                      )
                    },
                    headerClassName: 'text-center',
                    cellClassName: 'text-center',
                    width: '180px',
                  },
                ] as DataTableColumn<SubscribeFile>[]
              }
              mobileCard={{
                header: (file) => (
                  <div className='mb-1 flex items-center justify-between gap-2'>
                    <div className='flex min-w-0 flex-1 items-center gap-2'>
                      <Badge
                        variant='outline'
                        className={TYPE_COLORS[file.type]}
                      >
                        {TYPE_LABELS[file.type]}
                      </Badge>
                      {file.raw_output && (
                        <Badge
                          variant='outline'
                          className='bg-orange-500/10 text-orange-700 dark:text-orange-400'
                        >
                          原始输出
                        </Badge>
                      )}
                      <div className='truncate text-sm font-medium'>
                        {file.name}
                      </div>
                      {file.all_nodes && (
                        <Badge variant='secondary'>永久订阅 · 全部节点</Badge>
                      )}
                    </div>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant='outline'
                          size='icon'
                          className='text-destructive hover:text-destructive hover:bg-destructive/10 size-8 shrink-0'
                          aria-label={`删除 ${file.name}`}
                          disabled={deleteMutation.isPending}
                          onClick={(e) => {
                            e.stopPropagation()
                            setDeletingFile(file)
                          }}
                        >
                          <Trash2 className='size-4' />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>删除订阅</TooltipContent>
                    </Tooltip>
                  </div>
                ),
                fields: [
                  {
                    label: '描述',
                    value: (file) => (
                      <span className='line-clamp-1 text-xs'>
                        {file.description}
                      </span>
                    ),
                    hidden: (file) => !file.description,
                  },
                  {
                    label: '文件',
                    value: (file) => (
                      <span className='font-mono break-all'>
                        {file.filename}
                      </span>
                    ),
                  },
                  {
                    label: '更新时间',
                    value: (file) => (
                      <div className='flex flex-wrap items-center gap-2'>
                        <span>
                          {file.updated_at
                            ? dateFormatter.format(new Date(file.updated_at))
                            : '-'}
                        </span>
                        {file.latest_version && (
                          <>
                            <span className='text-muted-foreground'>·</span>
                            <Badge variant='secondary' className='text-xs'>
                              v{file.latest_version}
                            </Badge>
                          </>
                        )}
                      </div>
                    ),
                  },
                  {
                    label: '覆写配置',
                    value: (file) => {
                      const ruleIds = file.selected_custom_rule_ids || []
                      const scriptIds = file.selected_override_script_ids || []
                      const totalSelected = ruleIds.length + scriptIds.length
                      const totalAvailable =
                        enabledCustomRules.length +
                        enabledOverrideScripts.length
                      const isEnabled = file.auto_sync_custom_rules
                      return (
                        <Popover
                          open={overridePopoverFileId === file.id}
                          onOpenChange={(open) =>
                            onOverridePopoverOpenChange(open ? file.id : null)
                          }
                        >
                          <PopoverTrigger asChild>
                            <Button
                              variant='outline'
                              size='sm'
                              className='h-8 w-[120px] justify-between text-xs'
                            >
                              <span className='truncate'>
                                {!isEnabled
                                  ? '未启用'
                                  : totalSelected === 0
                                    ? totalAvailable > 0
                                      ? `全部(${totalAvailable})`
                                      : '全部'
                                    : `${totalSelected} 项`}
                              </span>
                              <ChevronDown className='h-3 w-3 shrink-0 opacity-50' />
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent
                            className='w-[240px] p-1'
                            align='start'
                          >
                            <div className='flex max-h-[400px] flex-col overflow-y-auto'>
                              <Button
                                variant='ghost'
                                size='sm'
                                className={cn(
                                  'h-8 justify-start text-xs',
                                  !isEnabled && 'bg-accent'
                                )}
                                onClick={() => {
                                  updateMetadataMutation.mutate(
                                    {
                                      id: file.id,
                                      data: {
                                        name: file.name,
                                        description: file.description,
                                        auto_sync_custom_rules: false,
                                        selected_custom_rule_ids: [],
                                        selected_override_script_ids: [],
                                      },
                                    },
                                    {
                                      onSuccess: () =>
                                        toast.success('已关闭覆写'),
                                    }
                                  )
                                }}
                              >
                                {!isEnabled && (
                                  <Check className='mr-2 h-3 w-3' />
                                )}
                                <span className={!isEnabled ? '' : 'ml-5'}>
                                  不启用
                                </span>
                              </Button>
                              <Button
                                variant='ghost'
                                size='sm'
                                className={cn(
                                  'h-8 justify-start text-xs',
                                  isEnabled &&
                                    totalSelected === 0 &&
                                    'bg-accent'
                                )}
                                onClick={() => {
                                  updateMetadataMutation.mutate(
                                    {
                                      id: file.id,
                                      data: {
                                        name: file.name,
                                        description: file.description,
                                        auto_sync_custom_rules: true,
                                        selected_custom_rule_ids: [],
                                        selected_override_script_ids: [],
                                      },
                                    },
                                    {
                                      onSuccess: () =>
                                        toast.success('已启用全部覆写'),
                                    }
                                  )
                                }}
                              >
                                {isEnabled && totalSelected === 0 && (
                                  <Check className='mr-2 h-3 w-3' />
                                )}
                                <span
                                  className={
                                    isEnabled && totalSelected === 0
                                      ? ''
                                      : 'ml-5'
                                  }
                                >
                                  全部启用
                                </span>
                              </Button>
                              {enabledCustomRules.length > 0 && (
                                <>
                                  <div className='text-muted-foreground mt-1 border-t px-2 py-1.5 pt-1.5 text-xs font-medium'>
                                    自定义规则
                                  </div>
                                  {enabledCustomRules.map((rule) => {
                                    const isSelected =
                                      isEnabled &&
                                      (totalSelected === 0 ||
                                        ruleIds.includes(rule.id))
                                    return (
                                      <Button
                                        key={`rule-${rule.id}`}
                                        variant='ghost'
                                        size='sm'
                                        className={cn(
                                          'h-8 justify-start text-xs',
                                          isSelected && 'bg-accent'
                                        )}
                                        onClick={() => {
                                          if (!isEnabled) return
                                          let newRuleIds: number[]
                                          let newScriptIds: number[]
                                          if (totalSelected === 0) {
                                            newRuleIds = enabledCustomRules
                                              .filter((r) => r.id !== rule.id)
                                              .map((r) => r.id)
                                            newScriptIds =
                                              enabledOverrideScripts.map(
                                                (s) => s.id
                                              )
                                          } else {
                                            newRuleIds = ruleIds.includes(
                                              rule.id
                                            )
                                              ? ruleIds.filter(
                                                  (id) => id !== rule.id
                                                )
                                              : [...ruleIds, rule.id]
                                            newScriptIds = scriptIds
                                          }
                                          if (
                                            newRuleIds.length ===
                                              enabledCustomRules.length &&
                                            newScriptIds.length ===
                                              enabledOverrideScripts.length
                                          ) {
                                            newRuleIds = []
                                            newScriptIds = []
                                          }
                                          const allEmpty =
                                            newRuleIds.length === 0 &&
                                            newScriptIds.length === 0 &&
                                            totalSelected > 0
                                          updateMetadataMutation.mutate({
                                            id: file.id,
                                            data: {
                                              name: file.name,
                                              description: file.description,
                                              auto_sync_custom_rules: !allEmpty,
                                              selected_custom_rule_ids:
                                                newRuleIds,
                                              selected_override_script_ids:
                                                newScriptIds,
                                            },
                                          })
                                        }}
                                      >
                                        {isSelected && (
                                          <Check className='mr-2 h-3 w-3' />
                                        )}
                                        <span
                                          className={isSelected ? '' : 'ml-5'}
                                        >
                                          {rule.name}
                                        </span>
                                        <Badge
                                          variant='outline'
                                          className='ml-auto px-1 py-0 text-[10px]'
                                        >
                                          {rule.type}
                                        </Badge>
                                      </Button>
                                    )
                                  })}
                                </>
                              )}
                              {enabledOverrideScripts.length > 0 && (
                                <>
                                  <div className='text-muted-foreground mt-1 border-t px-2 py-1.5 pt-1.5 text-xs font-medium'>
                                    覆写脚本
                                  </div>
                                  {enabledOverrideScripts.map((script) => {
                                    const isSelected =
                                      isEnabled &&
                                      (totalSelected === 0 ||
                                        scriptIds.includes(script.id))
                                    return (
                                      <Button
                                        key={`script-${script.id}`}
                                        variant='ghost'
                                        size='sm'
                                        className={cn(
                                          'h-8 justify-start text-xs',
                                          isSelected && 'bg-accent'
                                        )}
                                        onClick={() => {
                                          if (!isEnabled) return
                                          let newScriptIds: number[]
                                          let newRuleIds: number[]
                                          if (totalSelected === 0) {
                                            newScriptIds =
                                              enabledOverrideScripts
                                                .filter(
                                                  (s) => s.id !== script.id
                                                )
                                                .map((s) => s.id)
                                            newRuleIds = enabledCustomRules.map(
                                              (r) => r.id
                                            )
                                          } else {
                                            newScriptIds = scriptIds.includes(
                                              script.id
                                            )
                                              ? scriptIds.filter(
                                                  (id) => id !== script.id
                                                )
                                              : [...scriptIds, script.id]
                                            newRuleIds = ruleIds
                                          }
                                          if (
                                            newRuleIds.length ===
                                              enabledCustomRules.length &&
                                            newScriptIds.length ===
                                              enabledOverrideScripts.length
                                          ) {
                                            newRuleIds = []
                                            newScriptIds = []
                                          }
                                          const allEmpty =
                                            newRuleIds.length === 0 &&
                                            newScriptIds.length === 0 &&
                                            totalSelected > 0
                                          updateMetadataMutation.mutate({
                                            id: file.id,
                                            data: {
                                              name: file.name,
                                              description: file.description,
                                              auto_sync_custom_rules: !allEmpty,
                                              selected_custom_rule_ids:
                                                newRuleIds,
                                              selected_override_script_ids:
                                                newScriptIds,
                                            },
                                          })
                                        }}
                                      >
                                        {isSelected && (
                                          <Check className='mr-2 h-3 w-3' />
                                        )}
                                        <span
                                          className={isSelected ? '' : 'ml-5'}
                                        >
                                          {script.name}
                                        </span>
                                        <Badge
                                          variant='outline'
                                          className='ml-auto px-1 py-0 text-[10px]'
                                        >
                                          {script.hook === 'post_fetch'
                                            ? '获取后'
                                            : '保存前'}
                                        </Badge>
                                      </Button>
                                    )
                                  })}
                                </>
                              )}
                            </div>
                          </PopoverContent>
                        </Popover>
                      )
                    },
                  },
                  {
                    label: '过期时间',
                    value: (file) => {
                      const handleQuickExpire = (
                        days: number | 'expired' | Date
                      ) => {
                        let newExpireAt: string | null = null

                        if (days === 'expired') {
                          newExpireAt = new Date().toISOString()
                        } else if (days instanceof Date) {
                          newExpireAt = days.toISOString()
                        } else {
                          const baseDate = file.expire_at
                            ? new Date(file.expire_at)
                            : new Date()
                          newExpireAt = addDays(baseDate, days).toISOString()
                        }

                        updateMetadataMutation.mutate(
                          {
                            id: file.id,
                            data: {
                              name: file.name,
                              description: file.description,
                              auto_sync_custom_rules:
                                file.auto_sync_custom_rules,
                              expire_at: newExpireAt,
                            },
                          },
                          {
                            onSuccess: () => {
                              setMobileExpirePopoverFileId(null)
                              setMobileCustomDateFileId(null)
                              toast.success('过期时间已更新')
                            },
                          }
                        )
                      }

                      const getExpirationStatus = () => {
                        if (!file.expire_at) return null
                        const expireDate = new Date(file.expire_at)
                        if (isToday(expireDate)) {
                          return {
                            status: 'expiring',
                            label: '今天过期',
                            className:
                              'bg-yellow-500/10 text-yellow-700 dark:text-yellow-400',
                          }
                        }
                        if (isPast(expireDate)) {
                          return {
                            status: 'expired',
                            label: '已过期',
                            className:
                              'bg-red-500/10 text-red-700 dark:text-red-400',
                          }
                        }
                        const daysRemaining = differenceInCalendarDays(
                          expireDate,
                          new Date()
                        )
                        if (daysRemaining <= 7) {
                          return {
                            status: 'expiring',
                            label: `${daysRemaining}天后过期`,
                            className:
                              'bg-yellow-500/10 text-yellow-700 dark:text-yellow-400',
                          }
                        }
                        return {
                          status: 'valid',
                          label: format(expireDate, 'yyyy-MM-dd HH:mm'),
                          className:
                            'bg-green-500/10 text-green-700 dark:text-green-400',
                        }
                      }

                      const expirationStatus = getExpirationStatus()

                      return (
                        <Popover
                          open={mobileExpirePopoverFileId === file.id}
                          onOpenChange={(open) =>
                            setMobileExpirePopoverFileId(open ? file.id : null)
                          }
                        >
                          <PopoverTrigger asChild>
                            <Button
                              variant='ghost'
                              size='sm'
                              className='h-auto px-0 py-0'
                            >
                              {expirationStatus ? (
                                <Badge
                                  variant='outline'
                                  className={expirationStatus.className}
                                >
                                  {expirationStatus.label}
                                </Badge>
                              ) : (
                                <span className='text-muted-foreground text-xs'>
                                  未设置
                                </span>
                              )}
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent className='w-auto p-2' align='start'>
                            <div className='flex flex-col gap-2'>
                              <Button
                                variant='outline'
                                size='sm'
                                onClick={() => handleQuickExpire(30)}
                                disabled={updateMetadataMutation.isPending}
                              >
                                延长30天
                              </Button>
                              <Button
                                variant='outline'
                                size='sm'
                                onClick={() => handleQuickExpire('expired')}
                                disabled={updateMetadataMutation.isPending}
                              >
                                标记过期
                              </Button>
                              <Popover
                                open={mobileCustomDateFileId === file.id}
                                onOpenChange={(open) =>
                                  setMobileCustomDateFileId(
                                    open ? file.id : null
                                  )
                                }
                              >
                                <PopoverTrigger asChild>
                                  <Button variant='outline' size='sm'>
                                    <CalendarIcon className='mr-2 h-4 w-4' />
                                    选择时间
                                  </Button>
                                </PopoverTrigger>
                                <PopoverContent
                                  className='w-auto p-0'
                                  align='start'
                                >
                                  <Calendar
                                    mode='single'
                                    selected={
                                      file.expire_at
                                        ? new Date(file.expire_at)
                                        : undefined
                                    }
                                    onSelect={(date) => {
                                      if (date) {
                                        handleQuickExpire(date)
                                      }
                                    }}
                                    disabled={(date) => date < new Date()}
                                    initialFocus
                                  />
                                </PopoverContent>
                              </Popover>
                              {file.expire_at && (
                                <Button
                                  variant='outline'
                                  size='sm'
                                  onClick={() => {
                                    updateMetadataMutation.mutate(
                                      {
                                        id: file.id,
                                        data: {
                                          name: file.name,
                                          description: file.description,
                                          auto_sync_custom_rules:
                                            file.auto_sync_custom_rules,
                                          expire_at: null,
                                        },
                                      },
                                      {
                                        onSuccess: () => {
                                          setMobileExpirePopoverFileId(null)
                                          toast.success('已清除过期时间')
                                        },
                                      }
                                    )
                                  }}
                                  disabled={updateMetadataMutation.isPending}
                                  className='text-destructive hover:text-destructive'
                                >
                                  清除过期时间
                                </Button>
                              )}
                            </div>
                          </PopoverContent>
                        </Popover>
                      )
                    },
                  },
                ],
                actions: (file) => (
                  <>
                    <Button
                      variant='outline'
                      size='sm'
                      className='flex-1'
                      onClick={() => handleEditMetadata(file)}
                      disabled={updateMetadataMutation.isPending}
                    >
                      <Settings className='mr-1 h-4 w-4' />
                      编辑信息
                    </Button>
                    <Button
                      variant='outline'
                      size='sm'
                      className='flex-1'
                      onClick={() => handleEditConfig(file)}
                    >
                      <Edit className='mr-1 h-4 w-4' />
                      编辑配置
                    </Button>
                  </>
                ),
              }}
            />
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={deletingFile !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingFile(null)
        }}
        title='确认删除'
        desc={`确定要删除订阅 "${deletingFile?.name ?? ''}" 吗？此操作将同时删除对应的文件，不可撤销。`}
        cancelBtnText='取消'
        confirmText='删除'
        destructive
        isLoading={isDeleting}
        handleConfirm={() => {
          if (deletingFile) {
            handleDelete(deletingFile.id)
            setDeletingFile(null)
          }
        }}
      />
    </>
  )
}
