import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react'
import { format } from 'date-fns'
import { Link } from '@tanstack/react-router'
import {
  AlertCircle,
  Calendar as CalendarIcon,
  Check,
  ChevronDown,
  Edit,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type {
  AdminNodeItem,
  ProbeServerItem,
  V3TemplateListItem,
} from '@/hooks/use-subscription-queries'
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
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { ClashConfigViewer } from '@/components/clash-config-viewer'
import { NodePickerByTag } from '../node-picker-by-tag'
import type { MetadataFormState, SubscribeFile } from '../types'

export type InspectorTab = 'basic' | 'template' | 'traffic' | 'yaml'

export interface MetadataFieldErrors {
  name?: string
  filename?: string
}

export interface ConfigValidationError {
  title: string
  message: string
}

interface SubscriptionInspectorSheetProps {
  open: boolean
  onClose: () => void
  activeTab: InspectorTab
  onTabChange: (tab: InspectorTab) => void
  file: SubscribeFile | null
  metadataForm: MetadataFormState
  setMetadataForm: Dispatch<SetStateAction<MetadataFormState>>
  metadataErrors: MetadataFieldErrors
  onClearMetadataError: (field: keyof MetadataFieldErrors) => void
  pickerMode: 'tag' | 'node'
  setPickerMode: Dispatch<SetStateAction<'tag' | 'node'>>
  v3Templates: V3TemplateListItem[]
  allNodeTags: string[]
  allNodes: AdminNodeItem[]
  probeServers: ProbeServerItem[]
  isMetadataDirty: boolean
  isSavingMetadata: boolean
  onSaveMetadata: () => MetadataFieldErrors | null
  onResetMetadata: () => void
  configContent: string
  onConfigContentChange: (value: string) => void
  isLoadingConfig: boolean
  isYamlDirty: boolean
  isSavingConfig: boolean
  configValidationError: ConfigValidationError | null
  onSaveConfig: () => void
  onResetConfig: () => void
  onEditNodes: (file: SubscribeFile) => void
}

type PendingGuardAction =
  | { type: 'close' }
  | { type: 'switch-tab'; targetTab: InspectorTab }

const isMetadataTab = (tab: InspectorTab) => tab !== 'yaml'

export function SubscriptionInspectorSheet({
  open,
  onClose,
  activeTab,
  onTabChange,
  file,
  metadataForm,
  setMetadataForm,
  metadataErrors,
  onClearMetadataError,
  pickerMode,
  setPickerMode,
  v3Templates,
  allNodeTags,
  allNodes,
  probeServers,
  isMetadataDirty,
  isSavingMetadata,
  onSaveMetadata,
  onResetMetadata,
  configContent,
  onConfigContentChange,
  isLoadingConfig,
  isYamlDirty,
  isSavingConfig,
  configValidationError,
  onSaveConfig,
  onResetConfig,
  onEditNodes,
}: SubscriptionInspectorSheetProps) {
  const nameInputRef = useRef<HTMLInputElement>(null)
  const filenameInputRef = useRef<HTMLInputElement>(null)
  const [pendingGuardAction, setPendingGuardAction] =
    useState<PendingGuardAction | null>(null)
  const [pendingFocusField, setPendingFocusField] = useState<
    keyof MetadataFieldErrors | null
  >(null)

  useEffect(() => {
    if (!pendingFocusField || activeTab !== 'basic') return
    const frame = requestAnimationFrame(() => {
      if (pendingFocusField === 'name') {
        nameInputRef.current?.focus()
      } else if (pendingFocusField === 'filename') {
        filenameInputRef.current?.focus()
      }
      setPendingFocusField(null)
    })
    return () => cancelAnimationFrame(frame)
  }, [pendingFocusField, activeTab])

  const isAnyDirty = isMetadataDirty || isYamlDirty
  const isSaving = activeTab === 'yaml' ? isSavingConfig : isSavingMetadata

  const requestClose = () => {
    if (isSaving) return
    if (isAnyDirty) {
      setPendingGuardAction({ type: 'close' })
      return
    }
    onClose()
  }

  const handleSheetOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      requestClose()
    }
  }

  const handleTabValueChange = (value: string) => {
    const nextTab = value as InspectorTab
    if (nextTab === activeTab) return

    const leavingMetadataForYaml =
      isMetadataTab(activeTab) && nextTab === 'yaml'
    const leavingYamlForMetadata =
      activeTab === 'yaml' && isMetadataTab(nextTab)

    if (leavingMetadataForYaml && isMetadataDirty) {
      setPendingGuardAction({ type: 'switch-tab', targetTab: nextTab })
      return
    }
    if (leavingYamlForMetadata && isYamlDirty) {
      setPendingGuardAction({ type: 'switch-tab', targetTab: nextTab })
      return
    }

    onTabChange(nextTab)
  }

  const handleConfirmDiscard = () => {
    if (!pendingGuardAction) return

    if (pendingGuardAction.type === 'close') {
      setPendingGuardAction(null)
      onClose()
      return
    }

    if (activeTab === 'yaml') {
      onResetConfig()
    } else {
      onResetMetadata()
    }
    const target = pendingGuardAction.targetTab
    setPendingGuardAction(null)
    onTabChange(target)
  }

  const handlePrimarySave = () => {
    if (activeTab === 'yaml') {
      onSaveConfig()
      return
    }

    const errors = onSaveMetadata()
    if (errors) {
      const firstInvalidField: keyof MetadataFieldErrors | null = errors.name
        ? 'name'
        : errors.filename
          ? 'filename'
          : null
      if (firstInvalidField) {
        if (activeTab !== 'basic') {
          onTabChange('basic')
        }
        setPendingFocusField(firstInvalidField)
      }
    }
  }

  return (
    <>
      <Sheet open={open} onOpenChange={handleSheetOpenChange}>
        <SheetContent
          side='right'
          className='flex w-full flex-col gap-0 p-0 sm:w-[85vw] sm:max-w-[680px] lg:max-w-[760px]'
        >
          <SheetHeader className='shrink-0 border-b px-6 py-4 pr-12'>
            <SheetTitle className='truncate text-base'>
              编辑订阅 · {file?.name ?? ''}
            </SheetTitle>
            <SheetDescription className='truncate font-mono text-xs'>
              {file?.filename ?? ''}
            </SheetDescription>
          </SheetHeader>

          <Tabs
            value={activeTab}
            onValueChange={handleTabValueChange}
            className='flex min-h-0 flex-1 flex-col gap-0'
          >
            <div className='shrink-0 border-b px-6'>
              <TabsList className='h-auto w-full justify-start gap-6 overflow-x-auto rounded-none bg-transparent p-0'>
                <TabsTrigger
                  value='basic'
                  className='text-muted-foreground hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-primary -mb-px flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0 py-3 text-sm font-medium shadow-none data-[state=active]:bg-transparent data-[state=active]:shadow-none'
                >
                  基本信息
                </TabsTrigger>
                <TabsTrigger
                  value='template'
                  className='text-muted-foreground hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-primary -mb-px flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0 py-3 text-sm font-medium shadow-none data-[state=active]:bg-transparent data-[state=active]:shadow-none'
                >
                  模板与节点
                </TabsTrigger>
                <TabsTrigger
                  value='traffic'
                  className='text-muted-foreground hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-primary -mb-px flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0 py-3 text-sm font-medium shadow-none data-[state=active]:bg-transparent data-[state=active]:shadow-none'
                >
                  流量与统计
                </TabsTrigger>
                <TabsTrigger
                  value='yaml'
                  className='text-muted-foreground hover:text-foreground data-[state=active]:border-primary data-[state=active]:text-primary -mb-px flex-none rounded-none border-0 border-b-2 border-transparent bg-transparent px-0 py-3 text-sm font-medium shadow-none data-[state=active]:bg-transparent data-[state=active]:shadow-none'
                >
                  配置 YAML
                </TabsTrigger>
              </TabsList>
            </div>

            <div className='min-h-0 flex-1 overflow-y-auto px-6 py-5'>
              {/* 基本信息 */}
              <TabsContent value='basic' className='mt-0 space-y-5'>
                {file?.all_nodes && (
                  <p className='bg-muted text-muted-foreground rounded-md p-3 text-sm'>
                    此订阅自动包含全部已启用节点。节点增删或修改后，客户端更新订阅即可同步。
                  </p>
                )}

                <div className='space-y-1.5'>
                  <Label htmlFor='inspector-name'>
                    订阅名称 <span className='text-destructive'>*</span>
                  </Label>
                  <Input
                    ref={nameInputRef}
                    id='inspector-name'
                    value={metadataForm.name}
                    aria-invalid={Boolean(metadataErrors.name)}
                    aria-describedby={
                      metadataErrors.name ? 'inspector-name-error' : undefined
                    }
                    className={cn(
                      metadataErrors.name &&
                        'border-destructive focus-visible:border-destructive focus-visible:ring-destructive/30'
                    )}
                    onChange={(e) => {
                      setMetadataForm({ ...metadataForm, name: e.target.value })
                      if (metadataErrors.name) {
                        onClearMetadataError('name')
                      }
                    }}
                    placeholder='例如：香港专线'
                  />
                  {metadataErrors.name && (
                    <p
                      id='inspector-name-error'
                      role='alert'
                      className='text-destructive text-xs'
                    >
                      {metadataErrors.name}
                    </p>
                  )}
                </div>

                <div className='space-y-1.5'>
                  <Label htmlFor='inspector-description'>说明（可选）</Label>
                  <Textarea
                    id='inspector-description'
                    value={metadataForm.description}
                    onChange={(e) =>
                      setMetadataForm({
                        ...metadataForm,
                        description: e.target.value,
                      })
                    }
                    placeholder='订阅说明信息'
                    rows={3}
                  />
                </div>

                <div className='space-y-1.5'>
                  <Label htmlFor='inspector-filename'>
                    文件名 <span className='text-destructive'>*</span>
                  </Label>
                  <Input
                    ref={filenameInputRef}
                    id='inspector-filename'
                    value={metadataForm.filename}
                    aria-invalid={Boolean(metadataErrors.filename)}
                    aria-describedby={
                      metadataErrors.filename
                        ? 'inspector-filename-error'
                        : 'inspector-filename-hint'
                    }
                    className={cn(
                      metadataErrors.filename &&
                        'border-destructive focus-visible:border-destructive focus-visible:ring-destructive/30'
                    )}
                    onChange={(e) => {
                      setMetadataForm({
                        ...metadataForm,
                        filename: e.target.value,
                      })
                      if (metadataErrors.filename) {
                        onClearMetadataError('filename')
                      }
                    }}
                    placeholder='例如：subscription.yaml'
                  />
                  {metadataErrors.filename ? (
                    <p
                      id='inspector-filename-error'
                      role='alert'
                      className='text-destructive text-xs'
                    >
                      {metadataErrors.filename}
                    </p>
                  ) : (
                    <p
                      id='inspector-filename-hint'
                      className='text-muted-foreground text-xs'
                    >
                      修改文件名后需确保该文件在 subscribes 目录中存在
                    </p>
                  )}
                </div>

                <div className='space-y-1.5'>
                  <Label>过期时间（可选）</Label>
                  <div className='flex items-center gap-2'>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          type='button'
                          variant='outline'
                          className={cn(
                            'min-w-0 flex-1 justify-between text-left font-normal',
                            !metadataForm.expire && 'text-muted-foreground'
                          )}
                        >
                          <span>
                            {metadataForm.expire
                              ? format(metadataForm.expire, 'yyyy-MM-dd')
                              : '无过期时间'}
                          </span>
                          <CalendarIcon className='text-muted-foreground h-4 w-4' />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className='w-auto p-0' align='start'>
                        <Calendar
                          mode='single'
                          selected={metadataForm.expire}
                          onSelect={(date) =>
                            setMetadataForm({ ...metadataForm, expire: date })
                          }
                          initialFocus
                        />
                      </PopoverContent>
                    </Popover>
                    {metadataForm.expire && (
                      <Button
                        type='button'
                        variant='outline'
                        size='icon'
                        aria-label='清除过期时间'
                        onClick={() =>
                          setMetadataForm({
                            ...metadataForm,
                            expire: undefined,
                          })
                        }
                      >
                        <X className='h-4 w-4' />
                      </Button>
                    )}
                  </div>
                  <p className='text-muted-foreground text-xs'>
                    设置订阅链接的过期时间，过期后链接将失效
                  </p>
                </div>
              </TabsContent>

              {/* 模板与节点 */}
              <TabsContent value='template' className='mt-0 space-y-5'>
                {file?.all_nodes && (
                  <p className='bg-muted text-muted-foreground rounded-md p-3 text-sm'>
                    此订阅自动包含全部已启用节点，无需单独筛选节点。
                  </p>
                )}

                <div className='space-y-2'>
                  <Label>绑定 V3 模板（可选）</Label>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        type='button'
                        variant='outline'
                        className='w-full justify-between'
                      >
                        <span className='truncate'>
                          {metadataForm.template_filename
                            ? v3Templates.find(
                                (t) =>
                                  t.filename === metadataForm.template_filename
                              )?.name || metadataForm.template_filename
                            : '不绑定模板'}
                        </span>
                        <ChevronDown className='h-4 w-4 shrink-0 opacity-50' />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      className='w-[--radix-popover-trigger-width] p-1'
                      align='start'
                    >
                      <div className='flex max-h-[300px] flex-col overflow-y-auto'>
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className={cn(
                            'h-9 justify-start',
                            !metadataForm.template_filename && 'bg-accent'
                          )}
                          onClick={() =>
                            setMetadataForm({
                              ...metadataForm,
                              template_filename: '',
                            })
                          }
                        >
                          {!metadataForm.template_filename && (
                            <Check className='mr-2 h-4 w-4' />
                          )}
                          <span
                            className={
                              !metadataForm.template_filename ? '' : 'ml-6'
                            }
                          >
                            不绑定模板
                          </span>
                        </Button>
                        {v3Templates.map((template) => (
                          <Button
                            key={template.filename}
                            type='button'
                            variant='ghost'
                            size='sm'
                            className={cn(
                              'h-9 justify-start',
                              metadataForm.template_filename ===
                                template.filename && 'bg-accent'
                            )}
                            onClick={() =>
                              setMetadataForm({
                                ...metadataForm,
                                template_filename: template.filename,
                              })
                            }
                          >
                            {metadataForm.template_filename ===
                              template.filename && (
                              <Check className='mr-2 h-4 w-4' />
                            )}
                            <span
                              className={
                                metadataForm.template_filename ===
                                template.filename
                                  ? ''
                                  : 'ml-6'
                              }
                            >
                              {template.name}
                            </span>
                          </Button>
                        ))}
                      </div>
                    </PopoverContent>
                  </Popover>
                  <p className='text-muted-foreground text-xs'>
                    绑定模板后，获取订阅时将根据模板动态生成配置。绑定模板会自动禁用覆写开关。
                  </p>
                </div>

                {/* 节点选择(绑定模板时显示):新模式 node mode(按 tag 分组列节点),老模式 tag mode(按标签筛) */}
                {metadataForm.template_filename && !file?.all_nodes && (
                  <div className='space-y-2'>
                    <div className='flex items-center justify-between gap-2'>
                      <Label>节点筛选</Label>
                      <div className='inline-flex rounded-md border text-xs'>
                        <button
                          type='button'
                          className={cn(
                            'rounded-l-md px-2 py-0.5',
                            pickerMode === 'node'
                              ? 'bg-accent text-foreground'
                              : 'text-muted-foreground'
                          )}
                          onClick={() => setPickerMode('node')}
                        >
                          节点选择
                        </button>
                        <button
                          type='button'
                          className={cn(
                            'rounded-r-md border-l px-2 py-0.5',
                            pickerMode === 'tag'
                              ? 'bg-accent text-foreground'
                              : 'text-muted-foreground'
                          )}
                          onClick={() => setPickerMode('tag')}
                        >
                          按标签筛选(兼容)
                        </button>
                      </div>
                    </div>
                    {pickerMode === 'node' ? (
                      <NodePickerByTag
                        allNodes={
                          allNodes as Array<{
                            id: number
                            node_name: string
                            tag?: string
                            protocol?: string
                          }>
                        }
                        selectedIds={metadataForm.selected_node_ids}
                        onChange={(ids) =>
                          setMetadataForm({
                            ...metadataForm,
                            selected_node_ids: ids,
                          })
                        }
                      />
                    ) : (
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button
                            type='button'
                            variant='outline'
                            className='w-full justify-between'
                          >
                            {metadataForm.selected_tags.length > 0
                              ? `已选择 ${metadataForm.selected_tags.length} 个标签`
                              : '使用全部节点'}
                            <ChevronDown className='h-4 w-4 shrink-0 opacity-50' />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className='w-[300px] p-1' align='start'>
                          <div className='flex max-h-[300px] flex-col overflow-y-auto'>
                            <Button
                              type='button'
                              variant='ghost'
                              size='sm'
                              className={cn(
                                'h-9 justify-start',
                                metadataForm.selected_tags.length === 0 &&
                                  'bg-accent'
                              )}
                              onClick={() =>
                                setMetadataForm({
                                  ...metadataForm,
                                  selected_tags: [],
                                })
                              }
                            >
                              {metadataForm.selected_tags.length === 0 && (
                                <Check className='mr-2 h-4 w-4' />
                              )}
                              <span
                                className={
                                  metadataForm.selected_tags.length === 0
                                    ? ''
                                    : 'ml-6'
                                }
                              >
                                全部节点
                              </span>
                            </Button>
                            {allNodeTags.map((tag) => {
                              const isSelected =
                                metadataForm.selected_tags.includes(tag)
                              return (
                                <Button
                                  key={tag}
                                  type='button'
                                  variant='ghost'
                                  size='sm'
                                  className={cn(
                                    'h-9 justify-start',
                                    isSelected && 'bg-accent'
                                  )}
                                  onClick={() => {
                                    const newTags = isSelected
                                      ? metadataForm.selected_tags.filter(
                                          (t) => t !== tag
                                        )
                                      : [...metadataForm.selected_tags, tag]
                                    setMetadataForm({
                                      ...metadataForm,
                                      selected_tags: newTags,
                                    })
                                  }}
                                >
                                  {isSelected && (
                                    <Check className='mr-2 h-4 w-4' />
                                  )}
                                  <span className={isSelected ? '' : 'ml-6'}>
                                    {tag}
                                  </span>
                                </Button>
                              )
                            })}
                          </div>
                        </PopoverContent>
                      </Popover>
                    )}
                    <p className='text-muted-foreground text-xs'>
                      {pickerMode === 'node'
                        ? '选中具体节点;同时顶层 proxies 会自动裁掉未被代理组引用的孤儿。不选 = 使用全部节点。'
                        : '兼容模式:按标签筛选节点。不选则使用全部节点(老订阅自动进此模式)。'}
                    </p>
                  </div>
                )}

                {file && (
                  <div className='border-t pt-4'>
                    <div className='flex items-center justify-between gap-2'>
                      <div>
                        <p className='text-sm font-medium'>
                          手动调整代理组节点
                        </p>
                        <p className='text-muted-foreground text-xs'>
                          打开节点编辑器调整代理组内的节点顺序与归属
                        </p>
                      </div>
                      <Button
                        type='button'
                        variant='outline'
                        size='sm'
                        onClick={() => onEditNodes(file)}
                      >
                        <Edit className='mr-1.5 h-4 w-4' />
                        编辑节点
                      </Button>
                    </div>
                  </div>
                )}
              </TabsContent>

              {/* 流量与统计 */}
              <TabsContent value='traffic' className='mt-0 space-y-5'>
                <div className='space-y-1.5'>
                  <Label htmlFor='inspector-traffic-limit'>
                    总流量上限（GB，可选）
                  </Label>
                  <Input
                    id='inspector-traffic-limit'
                    type='number'
                    min='0'
                    step='0.01'
                    value={metadataForm.traffic_limit}
                    onChange={(e) =>
                      setMetadataForm({
                        ...metadataForm,
                        traffic_limit: e.target.value,
                      })
                    }
                    placeholder='留空则使用探针服务器的总流量'
                  />
                  <p className='text-muted-foreground text-xs'>
                    手动设置总流量上限，订阅信息中的总流量将使用此值。留空则跟随探针。
                  </p>
                </div>

                <div className='space-y-2'>
                  <Label>统计服务器（可选）</Label>
                  {probeServers.length > 0 ? (
                    <>
                      <div className='flex flex-wrap gap-2'>
                        {probeServers.map((srv) => {
                          const selectedIds = metadataForm.stats_server_ids
                            ? metadataForm.stats_server_ids
                                .split(',')
                                .map((s) => s.trim())
                                .filter(Boolean)
                            : []
                          const isSelected = selectedIds.includes(srv.server_id)
                          return (
                            <Button
                              key={srv.server_id}
                              type='button'
                              variant={isSelected ? 'default' : 'outline'}
                              size='sm'
                              onClick={() => {
                                const newIds = isSelected
                                  ? selectedIds.filter(
                                      (id) => id !== srv.server_id
                                    )
                                  : [...selectedIds, srv.server_id]
                                setMetadataForm({
                                  ...metadataForm,
                                  stats_server_ids: newIds.join(','),
                                })
                              }}
                            >
                              {srv.name}
                            </Button>
                          )
                        })}
                      </div>
                      <p className='text-muted-foreground text-xs'>
                        选择后，订阅信息中的已用流量将只统计选中服务器的流量。不选择则使用全部服务器。
                      </p>
                    </>
                  ) : (
                    <div className='flex flex-wrap items-center justify-between gap-2 rounded-md border border-dashed p-3'>
                      <p className='text-muted-foreground text-xs'>
                        未配置探针服务器，请先在节点管理中配置探针。
                      </p>
                      <Button type='button' variant='outline' size='sm' asChild>
                        <Link
                          to='/nodes'
                          search={{ action: undefined }}
                          onClick={() => requestClose()}
                        >
                          前往节点管理
                        </Link>
                      </Button>
                    </div>
                  )}
                </div>
              </TabsContent>

              {/* 配置 YAML */}
              <TabsContent value='yaml' className='mt-0 space-y-4'>
                <div className='flex flex-wrap items-center justify-between gap-2'>
                  <p className='text-muted-foreground text-xs'>
                    保存前会自动验证 YAML 语法与 Clash 配置结构
                  </p>
                  {file && (
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      onClick={() => onEditNodes(file)}
                    >
                      <Edit className='mr-1.5 h-3.5 w-3.5' />
                      编辑节点
                    </Button>
                  )}
                </div>

                {configValidationError && (
                  <Alert variant='destructive'>
                    <AlertCircle className='h-4 w-4' />
                    <AlertTitle>{configValidationError.title}</AlertTitle>
                    <AlertDescription className='whitespace-pre-wrap'>
                      {configValidationError.message}
                    </AlertDescription>
                  </Alert>
                )}

                {isLoadingConfig ? (
                  <div className='text-muted-foreground bg-muted/30 flex h-[440px] items-center justify-center rounded-lg border text-sm'>
                    加载配置中...
                  </div>
                ) : (
                  <ClashConfigViewer
                    key={file?.id ?? 'yaml-viewer'}
                    value={configContent}
                    onChange={onConfigContentChange}
                    height={440}
                  />
                )}

                <div className='bg-muted/50 rounded-lg border p-3'>
                  <h3 className='mb-1.5 text-xs font-semibold'>使用说明</h3>
                  <ul className='text-muted-foreground space-y-1 text-xs'>
                    <li>
                      •
                      大文件默认以虚拟滚动只读预览打开，点击「编辑」进入缓冲编辑模式，完成后点击「完成编辑」再保存
                    </li>
                    <li>• 保存前会自动验证 YAML 格式与 Clash 配置有效性</li>
                    <li>• 支持 Clash、Clash Meta、Mihomo 等客户端</li>
                  </ul>
                </div>
              </TabsContent>
            </div>
          </Tabs>

          <SheetFooter className='bg-muted/30 shrink-0 flex-row items-center justify-end gap-2.5 border-t px-6 py-3.5'>
            <Button
              type='button'
              variant='outline'
              onClick={requestClose}
              disabled={isSaving}
            >
              取消
            </Button>
            <Button
              type='button'
              onClick={handlePrimarySave}
              disabled={isSaving || (activeTab === 'yaml' && isLoadingConfig)}
            >
              {isSaving ? '保存中...' : '保存'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <AlertDialog
        open={pendingGuardAction !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPendingGuardAction(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>有未保存的更改</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingGuardAction?.type === 'close'
                ? '关闭抽屉将放弃当前未保存的更改，确定要关闭吗？'
                : '切换标签页将放弃当前未保存的更改，确定要继续吗？'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>继续编辑</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirmDiscard}>
              {pendingGuardAction?.type === 'close' ? '放弃并关闭' : '放弃更改'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
