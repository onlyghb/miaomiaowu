import { type FormEvent, useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  AlertCircle,
  AlertTriangle,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { handleServerError } from '@/lib/handle-server-error'
import { cn } from '@/lib/utils'
import {
  type DialogCloseGuardState,
  useGuardedDialogClose,
} from '@/hooks/use-guarded-dialog-close'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
import { Textarea } from '@/components/ui/textarea'
import {
  type SubscriptionNodeSelectionMode,
  isSubscriptionFormDirty,
  isSubscriptionFormSaveBlockedByLookupError,
} from '@/components/subscription/subscription-dialog-guards'
import { UnsavedChangesAlertDialog } from '@/components/subscription/unsaved-changes-alert-dialog'

export type AdminSubscribeFile = {
  id: number
  name: string
  description: string
  type: string
  filename: string
  expire_at?: string | null
  template_filename: string
  selected_tags: string[]
  selected_node_ids: number[]
  all_nodes: boolean
  custom_short_code: string
  raw_output: boolean
  traffic_limit?: number | null
  created_at: string
  updated_at: string
}

type AdminNodeSummary = {
  id: number
  node_name: string
  protocol: string
  enabled: boolean
  tag: string
  tags: string[]
}

type NodeSelectionMode = SubscriptionNodeSelectionMode

const NO_TEMPLATE_VALUE = '__none__'
const SHORT_CODE_REGEX = /^[a-zA-Z0-9]+$/

function toDateTimeLocalValue(iso?: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export type SubscriptionCreatePrefill = {
  template?: string
  tags?: string[]
  nodeIds?: number[]
}

function getInitialSelectionMode(
  editingFile: AdminSubscribeFile | null,
  initialPrefill?: SubscriptionCreatePrefill | null
): NodeSelectionMode {
  if (!editingFile) {
    if (initialPrefill?.nodeIds && initialPrefill.nodeIds.length > 0) {
      return 'nodes'
    }
    if (initialPrefill?.tags && initialPrefill.tags.length > 0) {
      return 'tags'
    }
    return 'all'
  }
  if (editingFile.all_nodes) return 'all'
  if (editingFile.selected_node_ids.length > 0) return 'nodes'
  if (editingFile.selected_tags.length > 0) return 'tags'
  return 'static'
}

type SubscriptionFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  editingFile: AdminSubscribeFile | null
  initialPrefill?: SubscriptionCreatePrefill | null
}

export function SubscriptionFormDialog({
  open,
  onOpenChange,
  editingFile,
  initialPrefill,
}: SubscriptionFormDialogProps) {
  const prefillKey = initialPrefill
    ? [
        initialPrefill.template ?? '',
        (initialPrefill.tags ?? []).join(','),
        (initialPrefill.nodeIds ?? []).join(','),
      ].join('|')
    : ''
  const formKey = editingFile
    ? `edit-${editingFile.id}-${editingFile.updated_at}`
    : `create-${prefillKey}`

  const {
    confirmDiscardOpen,
    setGuardState,
    requestClose,
    forceClose,
    handleOpenChange,
    handleCancelDiscard,
    handleConfirmDiscard,
  } = useGuardedDialogClose({
    open,
    onOpenChange,
  })

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-xl'>
          {open ? (
            <SubscriptionFormInner
              key={formKey}
              editingFile={editingFile}
              initialPrefill={initialPrefill}
              onGuardStateChange={setGuardState}
              onRequestClose={requestClose}
              onForceClose={forceClose}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <UnsavedChangesAlertDialog
        open={confirmDiscardOpen}
        onCancel={handleCancelDiscard}
        onDiscard={handleConfirmDiscard}
      />
    </>
  )
}

function SubscriptionFormInner({
  editingFile,
  initialPrefill,
  onGuardStateChange,
  onRequestClose,
  onForceClose,
}: {
  editingFile: AdminSubscribeFile | null
  initialPrefill?: SubscriptionCreatePrefill | null
  onGuardStateChange: (state: DialogCloseGuardState) => void
  onRequestClose: () => void
  onForceClose: () => void
}) {
  const queryClient = useQueryClient()
  const isEdit = Boolean(editingFile)
  const initialMode = getInitialSelectionMode(editingFile, initialPrefill)
  const initialName = editingFile?.name ?? ''
  const initialDescription = editingFile?.description ?? ''
  const initialFilename = editingFile?.filename ?? ''
  const initialSelectedTags =
    editingFile?.selected_tags ?? initialPrefill?.tags ?? []
  const initialSelectedNodeIds =
    editingFile?.selected_node_ids ?? initialPrefill?.nodeIds ?? []
  const initialTemplateFilename =
    editingFile?.template_filename ||
    (!editingFile && initialPrefill?.template ? initialPrefill.template : '') ||
    NO_TEMPLATE_VALUE
  const initialExpireAtLocal = toDateTimeLocalValue(editingFile?.expire_at)
  const initialTrafficLimit =
    editingFile?.traffic_limit != null && editingFile.traffic_limit > 0
      ? String(editingFile.traffic_limit)
      : ''
  const initialCustomShortCode = editingFile?.custom_short_code ?? ''
  const initialRawOutput = Boolean(editingFile?.raw_output)

  const [name, setName] = useState(initialName)
  const [description, setDescription] = useState(initialDescription)
  const [filename, setFilename] = useState(initialFilename)
  const [selectionMode, setSelectionMode] =
    useState<NodeSelectionMode>(initialMode)
  const [selectedTags, setSelectedTags] =
    useState<string[]>(initialSelectedTags)
  const [selectedNodeIds, setSelectedNodeIds] = useState<number[]>(
    initialSelectedNodeIds
  )
  const [nodeSearch, setNodeSearch] = useState('')
  const [templateFilename, setTemplateFilename] = useState(
    initialTemplateFilename
  )
  const [expireAtLocal, setExpireAtLocal] = useState(initialExpireAtLocal)
  const [trafficLimit, setTrafficLimit] = useState(initialTrafficLimit)
  const [customShortCode, setCustomShortCode] = useState(initialCustomShortCode)
  const [rawOutput, setRawOutput] = useState(initialRawOutput)
  const [formError, setFormError] = useState<string | null>(null)

  const {
    data: nodesData,
    isPending: isNodesPending,
    isError: isNodesError,
    isFetching: isNodesFetching,
    refetch: refetchNodes,
  } = useQuery({
    queryKey: ['nodes'],
    queryFn: async () => {
      const response = await api.get('/api/admin/nodes')
      return response.data as { nodes: AdminNodeSummary[] }
    },
    staleTime: 30 * 1000,
  })

  const {
    data: templatesData,
    isPending: isTemplatesPending,
    isError: isTemplatesError,
    isFetching: isTemplatesFetching,
    refetch: refetchTemplates,
  } = useQuery({
    queryKey: ['rule-templates'],
    queryFn: async () => {
      const response = await api.get('/api/admin/rule-templates')
      return response.data as { templates: string[] }
    },
    staleTime: 30 * 1000,
  })

  const nodes = useMemo(() => nodesData?.nodes ?? [], [nodesData?.nodes])

  const availableTags = useMemo(() => {
    const counts = new Map<string, { total: number; enabled: number }>()
    for (const node of nodes) {
      const nodeTags =
        Array.isArray(node.tags) && node.tags.length > 0
          ? node.tags
          : node.tag
            ? [node.tag]
            : []
      const seen = new Set<string>()
      for (const raw of nodeTags) {
        const tag = raw.trim()
        if (!tag || seen.has(tag)) continue
        seen.add(tag)
        const prev = counts.get(tag) ?? { total: 0, enabled: 0 }
        counts.set(tag, {
          total: prev.total + 1,
          enabled: prev.enabled + (node.enabled ? 1 : 0),
        })
      }
    }
    return Array.from(counts.entries())
      .map(([tag, stat]) => ({ tag, ...stat }))
      .sort((a, b) => a.tag.localeCompare(b.tag, 'zh-CN'))
  }, [nodes])

  const filteredNodes = useMemo(() => {
    const q = nodeSearch.trim().toLowerCase()
    if (!q) return nodes
    return nodes.filter((node) => {
      const tagsText = (node.tags?.length ? node.tags : [node.tag])
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return (
        node.node_name.toLowerCase().includes(q) ||
        node.protocol.toLowerCase().includes(q) ||
        tagsText.includes(q)
      )
    })
  }, [nodes, nodeSearch])

  const editingTemplateFilename = editingFile?.template_filename ?? ''
  const templates = useMemo(() => {
    const raw = templatesData?.templates ?? []
    const jsonTemplates = raw.filter((t) => t.toLowerCase().endsWith('.json'))
    if (
      editingTemplateFilename &&
      !jsonTemplates.includes(editingTemplateFilename)
    ) {
      return [editingTemplateFilename, ...jsonTemplates]
    }
    return jsonTemplates
  }, [templatesData?.templates, editingTemplateFilename])

  const saveMutation = useMutation({
    mutationFn: async () => {
      const trimmedName = name.trim()
      const trimmedDescription = description.trim()
      const trimmedFilename = filename.trim()
      const trimmedShortCode = customShortCode.trim()
      const knownNodeIds = new Set(nodes.map((node) => node.id))
      const knownTags = new Set(availableTags.map((item) => item.tag))
      const sanitizedSelectedNodeIds =
        nodes.length > 0
          ? selectedNodeIds.filter((id) => knownNodeIds.has(id))
          : selectedNodeIds
      const sanitizedSelectedTags =
        availableTags.length > 0
          ? selectedTags.filter((tag) => knownTags.has(tag))
          : selectedTags
      const resolvedTemplate =
        templateFilename === NO_TEMPLATE_VALUE ||
        (!isEdit &&
          !isTemplatesPending &&
          !templates.includes(templateFilename))
          ? ''
          : templateFilename

      let expireAtISO = ''
      if (expireAtLocal.trim()) {
        const parsedDate = new Date(expireAtLocal)
        if (Number.isNaN(parsedDate.getTime())) {
          throw new Error('过期时间格式无效')
        }
        expireAtISO = parsedDate.toISOString()
      }

      const trimmedTrafficLimit = trafficLimit.trim()
      let parsedTrafficLimit: number | null = null
      if (trimmedTrafficLimit) {
        const num = Number(trimmedTrafficLimit)
        if (!Number.isFinite(num) || num <= 0) {
          throw new Error('流量限制必须为大于 0 的数字')
        }
        parsedTrafficLimit = num
      }

      if (isEdit && editingFile) {
        const payload: Record<string, unknown> = {
          name: trimmedName,
          description: trimmedDescription,
          template_filename: resolvedTemplate,
          expire_at: expireAtISO,
          custom_short_code: trimmedShortCode,
          raw_output: rawOutput,
        }
        if (trimmedTrafficLimit !== initialTrafficLimit.trim()) {
          payload.traffic_limit = parsedTrafficLimit
        }
        if (trimmedFilename) {
          payload.filename = trimmedFilename
        }
        if (selectionMode === 'all') {
          payload.all_nodes = true
          payload.selected_tags = []
          payload.selected_node_ids = []
        } else if (selectionMode === 'tags') {
          payload.all_nodes = false
          payload.selected_tags = selectedTags
          payload.selected_node_ids = []
        } else if (selectionMode === 'nodes') {
          payload.all_nodes = false
          payload.selected_tags = []
          payload.selected_node_ids = selectedNodeIds
        }

        const response = await api.put(
          `/api/admin/subscribe-files/${editingFile.id}`,
          payload
        )
        return response.data
      }

      const createPayload: Record<string, unknown> = {
        name: trimmedName,
        description: trimmedDescription,
        filename: trimmedFilename,
        all_nodes: selectionMode === 'all',
        selected_tags: selectionMode === 'tags' ? sanitizedSelectedTags : [],
        selected_node_ids:
          selectionMode === 'nodes' ? sanitizedSelectedNodeIds : [],
        template_filename: resolvedTemplate,
      }
      if (expireAtISO) {
        createPayload.expire_at = expireAtISO
      }
      if (parsedTrafficLimit !== null) {
        createPayload.traffic_limit = parsedTrafficLimit
      }
      if (trimmedShortCode) {
        createPayload.custom_short_code = trimmedShortCode
      }

      const response = await api.post(
        '/api/admin/subscribe-files/create-aggregate',
        createPayload
      )
      return response.data
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
      void queryClient.invalidateQueries({
        queryKey: ['admin-subscribe-files'],
      })
      toast.success(isEdit ? '订阅已更新' : '订阅创建成功')
      onForceClose()
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

  const isDirty = isSubscriptionFormDirty(
    {
      name,
      description,
      filename,
      selectionMode,
      selectedTags,
      selectedNodeIds,
      templateFilename,
      expireAtLocal,
      trafficLimit,
      customShortCode,
      rawOutput,
    },
    {
      name: initialName,
      description: initialDescription,
      filename: initialFilename,
      selectionMode: initialMode,
      selectedTags: initialSelectedTags,
      selectedNodeIds: initialSelectedNodeIds,
      templateFilename: initialTemplateFilename,
      expireAtLocal: initialExpireAtLocal,
      trafficLimit: initialTrafficLimit,
      customShortCode: initialCustomShortCode,
      rawOutput: initialRawOutput,
    }
  )

  const isSaveBlockedByLookupError = isSubscriptionFormSaveBlockedByLookupError(
    {
      selectionMode,
      isNodesError,
      isTemplatesError,
    }
  )

  useEffect(() => {
    onGuardStateChange({ isDirty, isPending: saveMutation.isPending })
    return () => {
      onGuardStateChange({ isDirty: false, isPending: false })
    }
  }, [isDirty, saveMutation.isPending, onGuardStateChange])

  const toggleTag = (tag: string) => {
    setFormError(null)
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    )
  }

  const toggleNodeId = (id: number) => {
    setFormError(null)
    setSelectedNodeIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    )
  }

  const handleSelectAllFilteredNodes = () => {
    setFormError(null)
    setSelectedNodeIds((prev) => {
      const next = new Set(prev)
      for (const node of filteredNodes) {
        next.add(node.id)
      }
      return Array.from(next)
    })
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError(null)

    if (isSaveBlockedByLookupError) {
      return
    }
    if (!name.trim()) {
      setFormError('请输入订阅名称')
      return
    }
    if (selectionMode === 'tags' && selectedTags.length === 0) {
      setFormError('请至少选择一个节点标签')
      return
    }
    if (selectionMode === 'nodes' && selectedNodeIds.length === 0) {
      setFormError('请至少选择一个节点')
      return
    }
    const trimmedTrafficLimit = trafficLimit.trim()
    if (trimmedTrafficLimit) {
      const parsedTrafficLimit = Number(trimmedTrafficLimit)
      if (!Number.isFinite(parsedTrafficLimit) || parsedTrafficLimit <= 0) {
        setFormError('流量限制必须为大于 0 的数字')
        return
      }
    }
    const trimmedShortCode = customShortCode.trim()
    if (trimmedShortCode && !SHORT_CODE_REGEX.test(trimmedShortCode)) {
      setFormError('自定义短链接码只能包含英文字母和数字')
      return
    }

    saveMutation.mutate()
  }

  const modeOptions: Array<{
    value: NodeSelectionMode
    label: string
    hint: string
  }> = [
    ...(initialMode === 'static'
      ? [
          {
            value: 'static' as const,
            label: '保持原配置',
            hint: '保留当前静态订阅文件，仅修改元信息或模板。',
          },
        ]
      : []),
    {
      value: 'all',
      label: '全部节点',
      hint: '自动包含全部已启用节点，节点增删改时实时生效。',
    },
    {
      value: 'tags',
      label: '按标签筛选',
      hint: '按所选标签动态聚合节点，源订阅更新时自动同步。',
    },
    {
      value: 'nodes',
      label: '指定节点',
      hint: '精确勾选需要包含的节点。',
    },
  ]

  const activeModeHint =
    modeOptions.find((option) => option.value === selectionMode)?.hint ?? ''

  return (
    <form onSubmit={handleSubmit} className='min-w-0 space-y-5'>
      <DialogHeader>
        <DialogTitle>{isEdit ? '编辑订阅' : '新建订阅'}</DialogTitle>
        <DialogDescription>
          {isEdit
            ? '修改订阅名称、节点范围、sing-box 模板、过期时间或自定义短链接。'
            : '创建新的聚合订阅，支持全部节点、按标签或指定节点，并可绑定 sing-box 模板。'}
        </DialogDescription>
      </DialogHeader>

      <div className='space-y-4'>
        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label htmlFor='sub-name'>
              订阅名称 <span className='text-destructive'>*</span>
            </Label>
            <Input
              id='sub-name'
              value={name}
              onChange={(e) => {
                setFormError(null)
                setName(e.target.value)
              }}
              placeholder='例如：主力订阅'
              disabled={saveMutation.isPending}
              autoFocus
            />
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='sub-filename'>文件名</Label>
            <Input
              id='sub-filename'
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              placeholder={
                isEdit
                  ? rawOutput
                    ? 'custom.conf（原始输出保留任意扩展名）'
                    : 'subscription.json（兼容 .yaml）'
                  : '留空将按订阅名称自动生成 (.json，兼容 .yaml)'
              }
              disabled={saveMutation.isPending}
            />
          </div>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='sub-description'>订阅描述</Label>
          <Textarea
            id='sub-description'
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder='可选，留空将根据节点选择模式自动生成描述'
            rows={2}
            disabled={saveMutation.isPending}
          />
        </div>

        <div className='space-y-2'>
          <Label>节点选择</Label>
          <div
            className='flex flex-wrap gap-1.5'
            role='radiogroup'
            aria-label='节点选择模式'
          >
            {modeOptions.map((option) => {
              const active = selectionMode === option.value
              return (
                <button
                  key={option.value}
                  type='button'
                  role='radio'
                  aria-checked={active}
                  disabled={saveMutation.isPending}
                  onClick={() => {
                    setFormError(null)
                    setSelectionMode(option.value)
                  }}
                  className={cn(
                    'cursor-pointer rounded-md border px-3 py-1.5 text-xs font-medium transition-colors',
                    active
                      ? 'border-primary bg-primary/10 text-primary'
                      : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'
                  )}
                >
                  {option.label}
                </button>
              )
            })}
          </div>
          {activeModeHint ? (
            <p className='text-muted-foreground text-xs'>{activeModeHint}</p>
          ) : null}

          {selectionMode === 'tags' ? (
            <div className='bg-muted/20 space-y-2 rounded-lg border p-3'>
              <div className='flex items-center justify-between text-xs'>
                <span className='text-muted-foreground'>
                  已选 {selectedTags.length} 个标签
                </span>
                {selectedTags.length > 0 ? (
                  <button
                    type='button'
                    onClick={() => setSelectedTags([])}
                    className='text-muted-foreground hover:text-foreground cursor-pointer underline-offset-2 hover:underline'
                  >
                    清空
                  </button>
                ) : null}
              </div>
              {isNodesPending ? (
                <p className='text-muted-foreground py-2 text-xs'>
                  正在加载标签...
                </p>
              ) : isNodesError ? (
                <Alert variant='destructive' className='py-2.5'>
                  <AlertCircle />
                  <AlertDescription className='flex flex-wrap items-center justify-between gap-2 text-xs'>
                    <span>无法加载节点标签，请重试后再保存。</span>
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      className='h-7 px-2 text-xs'
                      disabled={isNodesFetching}
                      onClick={() => void refetchNodes()}
                    >
                      <RefreshCw
                        className={cn(
                          'mr-1.5 size-3.5',
                          isNodesFetching && 'animate-spin'
                        )}
                      />
                      重试
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : availableTags.length === 0 ? (
                <div className='flex flex-wrap items-center justify-between gap-2 py-2 text-xs'>
                  <p className='text-muted-foreground'>
                    暂无可用节点标签，请先在节点管理中为节点添加标签或改用「全部节点」。
                  </p>
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='h-7 shrink-0 px-2.5 text-xs'
                    asChild
                    onClick={onRequestClose}
                  >
                    <Link to='/nodes'>
                      <ExternalLink className='mr-1.5 size-3' />
                      前往节点管理
                    </Link>
                  </Button>
                </div>
              ) : (
                <div className='flex max-h-40 flex-wrap gap-2 overflow-y-auto py-0.5'>
                  {availableTags.map(({ tag, enabled, total }) => {
                    const checked = selectedTags.includes(tag)
                    return (
                      <button
                        key={tag}
                        type='button'
                        onClick={() => toggleTag(tag)}
                        className={cn(
                          'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors',
                          checked
                            ? 'border-primary bg-primary/10 text-primary font-medium'
                            : 'border-border bg-background text-foreground hover:bg-muted'
                        )}
                      >
                        <span>{tag}</span>
                        <span className='text-muted-foreground text-[11px]'>
                          {enabled}/{total}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          ) : null}

          {selectionMode === 'nodes' ? (
            <div className='bg-muted/20 space-y-2 rounded-lg border p-3'>
              <div className='flex flex-wrap items-center gap-2'>
                <div className='relative min-w-0 flex-1'>
                  <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2' />
                  <Input
                    value={nodeSearch}
                    onChange={(e) => setNodeSearch(e.target.value)}
                    placeholder='搜索节点名称、协议或标签...'
                    className='h-8 pl-8 text-xs'
                  />
                </div>
                <div className='flex items-center gap-1.5 text-xs'>
                  <Badge variant='secondary' className='text-xs'>
                    已选 {selectedNodeIds.length}
                  </Badge>
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    className='h-7 px-2 text-xs'
                    disabled={filteredNodes.length === 0}
                    onClick={handleSelectAllFilteredNodes}
                  >
                    全选
                  </Button>
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    className='h-7 px-2 text-xs'
                    disabled={selectedNodeIds.length === 0}
                    onClick={() => setSelectedNodeIds([])}
                  >
                    清空
                  </Button>
                </div>
              </div>
              {isNodesPending ? (
                <p className='text-muted-foreground py-3 text-center text-xs'>
                  正在加载节点列表...
                </p>
              ) : isNodesError ? (
                <Alert variant='destructive' className='py-2.5'>
                  <AlertCircle />
                  <AlertDescription className='flex flex-wrap items-center justify-between gap-2 text-xs'>
                    <span>无法加载节点列表，请重试后再保存。</span>
                    <Button
                      type='button'
                      size='sm'
                      variant='outline'
                      className='h-7 px-2 text-xs'
                      disabled={isNodesFetching}
                      onClick={() => void refetchNodes()}
                    >
                      <RefreshCw
                        className={cn(
                          'mr-1.5 size-3.5',
                          isNodesFetching && 'animate-spin'
                        )}
                      />
                      重试
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : filteredNodes.length === 0 ? (
                <div className='flex flex-col items-center justify-center gap-2 py-3 text-center text-xs'>
                  <p className='text-muted-foreground'>
                    {nodes.length === 0
                      ? '暂无节点，请先前往节点管理导入节点。'
                      : '未找到匹配的节点。'}
                  </p>
                  {nodes.length === 0 ? (
                    <Button
                      type='button'
                      variant='outline'
                      size='sm'
                      className='h-7 px-2.5 text-xs'
                      asChild
                      onClick={onRequestClose}
                    >
                      <Link to='/nodes'>
                        <ExternalLink className='mr-1.5 size-3' />
                        前往节点管理
                      </Link>
                    </Button>
                  ) : null}
                </div>
              ) : (
                <div className='max-h-48 space-y-1 overflow-y-auto pr-1'>
                  {filteredNodes.map((node) => {
                    const checked = selectedNodeIds.includes(node.id)
                    const checkboxId = `sub-node-${node.id}`
                    return (
                      <label
                        key={node.id}
                        htmlFor={checkboxId}
                        className={cn(
                          'flex min-w-0 cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-xs transition-colors',
                          checked
                            ? 'bg-primary/10'
                            : 'hover:bg-muted/70 bg-transparent'
                        )}
                      >
                        <Checkbox
                          id={checkboxId}
                          checked={checked}
                          className='shrink-0'
                          onCheckedChange={() => toggleNodeId(node.id)}
                        />
                        <span className='min-w-0 flex-1 truncate font-medium'>
                          {node.node_name}
                        </span>
                        <Badge
                          variant='outline'
                          className='shrink-0 px-1.5 py-0 text-[10px] uppercase'
                        >
                          {node.protocol}
                        </Badge>
                        {!node.enabled ? (
                          <Badge
                            variant='secondary'
                            className='shrink-0 px-1.5 py-0 text-[10px]'
                          >
                            已禁用
                          </Badge>
                        ) : null}
                      </label>
                    )
                  })}
                </div>
              )}
            </div>
          ) : null}
        </div>

        <div className='space-y-1.5'>
          <div className='flex items-center justify-between gap-2'>
            <Label htmlFor='sub-template'>sing-box 模板</Label>
            <Link
              to='/templates'
              onClick={onRequestClose}
              className='text-primary inline-flex items-center gap-1 text-xs font-medium hover:underline'
            >
              <span>管理模板</span>
              <ExternalLink className='size-3' />
            </Link>
          </div>
          {isTemplatesError ? (
            <Alert variant='destructive' className='py-2.5'>
              <AlertCircle />
              <AlertDescription className='flex flex-wrap items-center justify-between gap-2 text-xs'>
                <span>无法加载 sing-box 模板列表，请重试后再保存。</span>
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  className='h-7 px-2 text-xs'
                  disabled={isTemplatesFetching}
                  onClick={() => void refetchTemplates()}
                >
                  <RefreshCw
                    className={cn(
                      'mr-1.5 size-3.5',
                      isTemplatesFetching && 'animate-spin'
                    )}
                  />
                  重试
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
          <Select
            value={templateFilename}
            onValueChange={setTemplateFilename}
            disabled={
              saveMutation.isPending || isTemplatesPending || isTemplatesError
            }
          >
            <SelectTrigger id='sub-template' className='w-full'>
              <SelectValue placeholder='选择 sing-box 模板（可选）' />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_TEMPLATE_VALUE}>
                不使用模板（内置默认配置）
              </SelectItem>
              {templates.map((tpl) => (
                <SelectItem key={tpl} value={tpl}>
                  {tpl}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
          <div className='space-y-1.5'>
            <Label htmlFor='sub-expire-at'>过期时间（可选）</Label>
            <div className='flex items-center gap-1.5'>
              <Input
                id='sub-expire-at'
                type='datetime-local'
                value={expireAtLocal}
                onChange={(e) => setExpireAtLocal(e.target.value)}
                disabled={saveMutation.isPending}
                className='min-w-0 flex-1'
              />
              {expireAtLocal ? (
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  className='size-9 shrink-0'
                  title='清除过期时间（设为永久有效）'
                  onClick={() => setExpireAtLocal('')}
                  disabled={saveMutation.isPending}
                >
                  <X className='size-4' />
                </Button>
              ) : null}
            </div>
            <p className='text-muted-foreground text-[11px]'>
              留空表示永久有效
            </p>
          </div>

          <div className='space-y-1.5'>
            <Label htmlFor='sub-traffic-limit'>流量限制 (GB)（可选）</Label>
            <div className='flex items-center gap-1.5'>
              <Input
                id='sub-traffic-limit'
                type='text'
                inputMode='decimal'
                value={trafficLimit}
                onChange={(e) => {
                  setFormError(null)
                  setTrafficLimit(e.target.value)
                }}
                placeholder='例如：500'
                disabled={saveMutation.isPending}
                className='min-w-0 flex-1'
              />
              {trafficLimit ? (
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                  className='size-9 shrink-0'
                  title='清除流量限制（设为不限流量）'
                  aria-label='清除流量限制'
                  onClick={() => {
                    setFormError(null)
                    setTrafficLimit('')
                  }}
                  disabled={saveMutation.isPending}
                >
                  <X className='size-4' />
                </Button>
              ) : null}
            </div>
            <p className='text-muted-foreground text-[11px]'>
              留空表示不限流量
            </p>
          </div>
        </div>

        <div className='space-y-1.5'>
          <Label htmlFor='sub-short-code'>自定义短链接码（可选）</Label>
          <Input
            id='sub-short-code'
            value={customShortCode}
            onChange={(e) => {
              setFormError(null)
              setCustomShortCode(e.target.value)
            }}
            placeholder='例如：vip01'
            disabled={saveMutation.isPending}
          />
          <p className='text-muted-foreground text-[11px]'>
            仅支持字母和数字，留空使用自动短码
          </p>
        </div>

        {isEdit ? (
          <div className='space-y-2 rounded-lg border p-3'>
            <div className='flex items-center justify-between gap-3'>
              <div className='space-y-0.5'>
                <Label htmlFor='sub-raw-output' className='cursor-pointer'>
                  原始输出
                </Label>
                <p className='text-muted-foreground text-xs'>
                  按磁盘文件原始内容直接下发，支持非 JSON/YAML
                  文本与自定义扩展名。
                </p>
              </div>
              <Switch
                id='sub-raw-output'
                checked={rawOutput}
                onCheckedChange={(checked) => {
                  setFormError(null)
                  setRawOutput(checked)
                }}
                disabled={saveMutation.isPending}
              />
            </div>
            {rawOutput ? (
              <div className='flex items-start gap-2 rounded-md border border-amber-300/80 bg-amber-50/80 px-2.5 py-2 text-xs text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/35 dark:text-amber-200'>
                <AlertTriangle className='mt-0.5 size-3.5 shrink-0 text-amber-700 dark:text-amber-400' />
                <span>
                  开启后将绕过动态节点规则、sing-box
                  模板与多客户端格式转换，客户端拉取时直接原样返回磁盘文件。
                </span>
              </div>
            ) : null}
          </div>
        ) : null}

        {formError ? (
          <p className='text-destructive text-xs font-medium'>{formError}</p>
        ) : null}
      </div>

      <DialogFooter>
        <Button
          type='button'
          variant='outline'
          onClick={onRequestClose}
          disabled={saveMutation.isPending}
        >
          取消
        </Button>
        <Button
          type='submit'
          disabled={saveMutation.isPending || isSaveBlockedByLookupError}
        >
          {saveMutation.isPending ? (
            <>
              <Loader2 className='mr-2 size-4 animate-spin' />
              {isEdit ? '保存中...' : '创建中...'}
            </>
          ) : isEdit ? (
            '保存修改'
          ) : (
            '创建订阅'
          )}
        </Button>
      </DialogFooter>
    </form>
  )
}
