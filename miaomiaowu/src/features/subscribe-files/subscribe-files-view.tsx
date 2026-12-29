import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { dump as dumpYAML, load as parseYAML } from 'js-yaml'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { api } from '@/lib/api'
import {
  removeProxyGroup,
  renameProxyGroup,
  renameRuleTargets,
  replaceMissingRuleNodes,
  validateRulesNodes,
} from '@/lib/clash-rules-utils'
import {
  formatValidationIssues,
  validateClashConfig,
} from '@/lib/clash-validator'
import { handleServerError } from '@/lib/handle-server-error'
import { translateOutbound } from '@/lib/sublink/translations'
import {
  convertV2RuleSourceToV3,
  resolveV2TemplateSelection,
  uploadV3Template,
  v2TemplateToV3Filename,
} from '@/lib/template-v2-to-v3'
import { useExternalSyncSelection } from '@/hooks/use-external-sync-selection'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useProxyGroupCategories } from '@/hooks/use-proxy-groups'
import {
  SUBSCRIPTION_QUERY_KEYS,
  useAdminNodesQuery,
  useCustomRulesQuery,
  useExternalSubscriptionsQuery,
  useOverrideScriptsQuery,
  useProbeConfigQuery,
  useProxyProviderConfigsQuery,
  useSubscribeFileContentQuery,
  useUserConfigQuery,
  useUserTokenQuery,
  useV2TemplatesQuery,
  useV3TemplatesQuery,
} from '@/hooks/use-subscription-queries'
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
import { ExternalSyncNodeDialog } from '@/components/external-sync-node-dialog'
import { MissingNodesDialog } from '@/components/missing-nodes-dialog'
import type {
  ConfigValidationError,
  InspectorTab,
  MetadataFieldErrors,
} from './dialogs/subscription-inspector-sheet'
import { ExternalSubscriptionsSection } from './external-subscriptions-section'
import { ProxyProvidersSection } from './proxy-providers-section'
import { SubscribeFilesSection } from './subscribe-files-section'
import {
  PROTOCOL_CONFIGS,
  REGION_CONFIGS,
  defaultOverrideForm,
  overrideFormToJSON,
  type AggregateFormState,
  type EditExternalSubFormState,
  type ExternalSubscription,
  type MetadataFormState,
  type ProxyProviderConfig,
  type ProxyProviderFormState,
  type SubscribeFile,
  type UploadFormState,
} from './types'

const EditNodesDialog = lazy(() =>
  import('@/components/edit-nodes-dialog').then((m) => ({
    default: m.EditNodesDialog,
  }))
)
const MobileEditNodesDialog = lazy(() =>
  import('@/components/mobile-edit-nodes-dialog').then((m) => ({
    default: m.MobileEditNodesDialog,
  }))
)
const UploadFileDialog = lazy(() =>
  import('./dialogs/upload-file-dialog').then((m) => ({
    default: m.UploadFileDialog,
  }))
)
const AggregateSubscribeDialog = lazy(() =>
  import('./dialogs/aggregate-subscribe-dialog').then((m) => ({
    default: m.AggregateSubscribeDialog,
  }))
)
const EditRuleFileDialog = lazy(() =>
  import('./dialogs/edit-rule-file-dialog').then((m) => ({
    default: m.EditRuleFileDialog,
  }))
)
const SubscriptionInspectorSheet = lazy(() =>
  import('./dialogs/subscription-inspector-sheet').then((m) => ({
    default: m.SubscriptionInspectorSheet,
  }))
)
const ProxyProviderDialog = lazy(() =>
  import('./dialogs/proxy-provider-dialog').then((m) => ({
    default: m.ProxyProviderDialog,
  }))
)
const ProxyProviderProDialog = lazy(() =>
  import('./dialogs/proxy-provider-pro-dialog').then((m) => ({
    default: m.ProxyProviderProDialog,
  }))
)
const ProxyProviderPreviewDialog = lazy(() =>
  import('./dialogs/proxy-provider-preview-dialog').then((m) => ({
    default: m.ProxyProviderPreviewDialog,
  }))
)
const EditExternalSubDialog = lazy(() =>
  import('./dialogs/edit-external-sub-dialog').then((m) => ({
    default: m.EditExternalSubDialog,
  }))
)

export function SubscribeFilesView() {
  const EDIT_NODES_DRAFT_KEY_PREFIX = 'mmw_edit_nodes_draft_'
  const { auth } = useAuthStore()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const isMobile = useMediaQuery('(max-width: 640px)')
  const isAuthenticated = Boolean(auth.accessToken)
  const externalSyncSelection = useExternalSyncSelection()

  // 获取代理组配置
  const { data: proxyGroupCategories = [] } = useProxyGroupCategories()

  // 单一共享用户配置查询（5 分钟 staleTime，替代原有 3 次重复查询）
  const { data: userConfig } = useUserConfigQuery(isAuthenticated)
  const templateVersion = userConfig?.template_version || 'v2'
  const isV3Mode = templateVersion === 'v3'
  const enableProxyProvider = userConfig?.enable_proxy_provider ?? false

  // 日期格式化器
  const dateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat('zh-CN', {
        dateStyle: 'medium',
        timeStyle: 'short',
        hour12: false,
      }),
    []
  )

  // 对话框状态
  const [uploadDialogOpen, setUploadDialogOpen] = useState(false)
  const [aggregateDialogOpen, setAggregateDialogOpen] = useState(false)
  const [aggregateForm, setAggregateForm] = useState<AggregateFormState>({
    name: '',
    description: '',
    filename: '',
    selected_tags: [],
    template_filename: '',
  })
  const [isConvertingV2Template, setIsConvertingV2Template] = useState(false)
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [editingFile, setEditingFile] = useState<SubscribeFile | null>(null)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [inspectorFile, setInspectorFile] = useState<SubscribeFile | null>(null)
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('basic')
  const [metadataErrors, setMetadataErrors] = useState<MetadataFieldErrors>({})
  const [initialMetadataSnapshot, setInitialMetadataSnapshot] = useState<{
    form: MetadataFormState
    pickerMode: 'tag' | 'node'
  } | null>(null)
  const [initialConfigContent, setInitialConfigContent] = useState<
    string | null
  >(null)
  const [configValidationError, setConfigValidationError] =
    useState<ConfigValidationError | null>(null)
  const [isSavingNodes, setIsSavingNodes] = useState(false)

  // 覆写配置 Popover 状态（按需拉取 custom-rules 和 override-scripts）
  const [overridePopoverFileId, setOverridePopoverFileId] = useState<
    number | null
  >(null)

  // 过期时间 Popover 状态
  const [expirePopoverFileId, setExpirePopoverFileId] = useState<number | null>(
    null
  )
  const [customDateFileId, setCustomDateFileId] = useState<number | null>(null)
  const [mobileExpirePopoverFileId, setMobileExpirePopoverFileId] = useState<
    number | null
  >(null)
  const [mobileCustomDateFileId, setMobileCustomDateFileId] = useState<
    number | null
  >(null)

  // 自定义连接 Popover 状态
  const [customLinkFileId, setCustomLinkFileId] = useState<number | null>(null)
  const [customLinkInput, setCustomLinkInput] = useState('')
  const [userShortCodes, setUserShortCodes] = useState<Record<string, string>>(
    {}
  )

  // 编辑节点 Dialog 状态
  const [editNodesDialogOpen, setEditNodesDialogOpen] = useState(false)
  const [editingNodesFile, setEditingNodesFile] =
    useState<SubscribeFile | null>(null)
  const [proxyGroups, setProxyGroups] = useState<
    Array<{
      name: string
      type: string
      proxies: string[]
      use?: string[]
      dialerProxyGroup?: string
    }>
  >([])
  const [showAllNodes, setShowAllNodes] = useState(true)
  const [isNodesDraftRecoveryOpen, setIsNodesDraftRecoveryOpen] =
    useState(false)
  const pendingNodesDraftRef = useRef<any>(null)
  const proxyGroupsOriginalRef = useRef<string>('')

  // 编辑器状态
  const [editorValue, setEditorValue] = useState('')
  const [isDirty, setIsDirty] = useState(false)
  const [validationError, setValidationError] = useState<string | null>(null)

  // 编辑配置状态
  const [configContent, setConfigContent] = useState('')

  // 缺失节点替换对话框状态
  const [missingNodesDialogOpen, setMissingNodesDialogOpen] = useState(false)
  const [missingNodes, setMissingNodes] = useState<string[]>([])
  const [replacementChoice, setReplacementChoice] = useState<string>('DIRECT')
  const [pendingConfigAfterSave, setPendingConfigAfterSave] = useState('')

  const missingNodesProxyGroupNames = useMemo(() => {
    if (!pendingConfigAfterSave) return []
    try {
      const parsedConfig = parseYAML(pendingConfigAfterSave) as any
      return (parsedConfig?.['proxy-groups']?.map((g: any) => g.name) ||
        []) as string[]
    } catch {
      return []
    }
  }, [pendingConfigAfterSave])

  // 上传表单
  const [uploadForm, setUploadForm] = useState<UploadFormState>({
    name: '',
    description: '',
    filename: '',
    overwrite_id: 0,
    raw_output: false,
  })
  const [uploadFile, setUploadFile] = useState<File | null>(null)

  // 编辑元数据表单
  const [metadataForm, setMetadataForm] = useState<MetadataFormState>({
    name: '',
    description: '',
    filename: '',
    template_filename: '',
    selected_tags: [],
    selected_node_ids: [],
    expire: undefined,
    traffic_limit: '',
    stats_server_ids: '',
  })
  const [pickerMode, setPickerMode] = useState<'tag' | 'node'>('node')

  // 外部订阅卡片折叠状态 - 默认折叠
  const [isExternalSubsExpanded, setIsExternalSubsExpanded] = useState(false)

  // 编辑外部订阅对话框状态
  const [editExternalSubDialogOpen, setEditExternalSubDialogOpen] =
    useState(false)
  const [editingExternalSub, setEditingExternalSub] =
    useState<ExternalSubscription | null>(null)
  const [editExternalSubForm, setEditExternalSubForm] =
    useState<EditExternalSubFormState>({
      name: '',
      url: '',
      user_agent: '',
      traffic_mode: 'both',
      auto_update: false,
      update_interval_minutes: 60,
      name_prefix: '',
    })

  // 代理集合对话框状态
  const [proxyProviderDialogOpen, setProxyProviderDialogOpen] = useState(false)
  const [selectedExternalSub, setSelectedExternalSub] =
    useState<ExternalSubscription | null>(null)
  const [proxyProviderForm, setProxyProviderForm] =
    useState<ProxyProviderFormState>({
      name: '',
      type: 'http',
      interval: 3600,
      proxy: 'DIRECT',
      size_limit: 0,
      header_user_agent: 'Clash/v1.18.0',
      header_authorization: '',
      health_check_enabled: true,
      health_check_url: 'https://www.gstatic.com/generate_204',
      health_check_interval: 300,
      health_check_timeout: 5000,
      health_check_lazy: true,
      health_check_expected_status: 204,
      filter: '',
      exclude_filter: '',
      exclude_type: [],
      override: { ...defaultOverrideForm },
      process_mode: 'client',
    })
  const [editingProxyProvider, setEditingProxyProvider] =
    useState<ProxyProviderConfig | null>(null)
  const [isProxyProvidersExpanded, setIsProxyProvidersExpanded] =
    useState(false)

  // 代理集合 Pro 对话框状态
  const [proxyProviderProDialogOpen, setProxyProviderProDialogOpen] =
    useState(false)
  const [proSelectedExternalSub, setProSelectedExternalSub] =
    useState<ExternalSubscription | null>(null)
  const [proNamePrefix, setProNamePrefix] = useState('')
  const [proCreatingRegion, setProCreatingRegion] = useState(false)
  const [proCreatingProtocol, setProCreatingProtocol] = useState(false)
  const [proCreationResults, setProCreationResults] = useState<
    Array<{ name: string; success: boolean; error?: string }>
  >([])
  const [enableGeoIPMatching, setEnableGeoIPMatching] = useState(true)

  // 代理集合批量操作状态
  const [selectedProxyProviderIds, setSelectedProxyProviderIds] = useState<
    Set<number>
  >(new Set())
  const [proxyProviderFilterSubId, setProxyProviderFilterSubId] = useState<
    number | 'all'
  >('all')
  const [batchDeleteDialogOpen, setBatchDeleteDialogOpen] = useState(false)

  // 代理集合预览状态（MMW 模式）
  const [previewDialogOpen, setPreviewDialogOpen] = useState(false)
  const [previewContent, setPreviewContent] = useState('')
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewConfigName, setPreviewConfigName] = useState('')

  // 获取订阅文件列表
  const { data: filesData, isLoading } = useQuery({
    queryKey: SUBSCRIPTION_QUERY_KEYS.subscribeFiles,
    queryFn: async () => {
      const response = await api.get('/api/admin/subscribe-files')
      return response.data as { files: SubscribeFile[] }
    },
    enabled: isAuthenticated,
  })

  const files = filesData?.files ?? []

  // 获取订阅流量数据（含探针总流量）
  const { data: subscribeTrafficData } = useQuery({
    queryKey: SUBSCRIPTION_QUERY_KEYS.subscribeTraffic,
    queryFn: async () => {
      const response = await api.get('/api/traffic/subscribe')
      return response.data as {
        items: Array<{ id: number; limit_gb: number; used_gb: number }>
        probe_total?: { limit_gb: number; used_gb: number }
      }
    },
    enabled: isAuthenticated,
    refetchInterval: 5 * 60 * 1000,
  })
  const subscribeTrafficMap = useMemo(() => {
    const map = new Map<number, { limit_gb: number; used_gb: number }>()
    if (subscribeTrafficData?.items) {
      for (const item of subscribeTrafficData.items) {
        map.set(item.id, item)
      }
    }
    return map
  }, [subscribeTrafficData])
  const probeTotal = subscribeTrafficData?.probe_total

  // 获取 V3 模板列表
  const { data: templatesData } = useV3TemplatesQuery(isAuthenticated)
  const v3Templates = templatesData?.templates ?? []

  // 获取 V2 模板列表（仅在聚合订阅对话框打开时查询）
  const { data: v2TemplatesData } = useV2TemplatesQuery(
    isAuthenticated && aggregateDialogOpen
  )
  const v2UserTemplates = v2TemplatesData?.templates ?? []

  // 获取外部订阅列表（按需：仅当外部订阅卡片展开、代理集合展开或相关对话框打开时查询）
  const shouldFetchExternalSubs =
    isAuthenticated &&
    (isExternalSubsExpanded ||
      isProxyProvidersExpanded ||
      aggregateDialogOpen ||
      proxyProviderDialogOpen ||
      proxyProviderProDialogOpen)
  const { data: externalSubsData, isLoading: isExternalSubsLoading } =
    useExternalSubscriptionsQuery(shouldFetchExternalSubs)
  const externalSubs = (externalSubsData ?? []) as ExternalSubscription[]

  // 获取用户订阅 token（用于代理集合 MMW 模式）
  const { data: userTokenData } = useUserTokenQuery(isAuthenticated)
  const userToken = userTokenData?.token ?? ''

  // 获取代理集合配置列表（仅在启用时查询）
  const {
    data: proxyProviderConfigsData,
    isLoading: isProxyProviderConfigsLoading,
  } = useProxyProviderConfigsQuery(isAuthenticated && enableProxyProvider)
  const proxyProviderConfigs = (proxyProviderConfigsData ??
    []) as ProxyProviderConfig[]

  // 获取探针服务器列表（用于统计服务器选择）
  const { data: probeConfigData } = useProbeConfigQuery(isAuthenticated)
  const probeServers = probeConfigData?.config?.servers ?? []

  // 绑定 v3 模板
  const hasTemplateBindings = files.some((f) => f.template_filename)

  // 统一节点查询（canonical ['nodes'] key，合并原 all-nodes-with-tags 与 nodes）
  const shouldFetchNodes =
    isAuthenticated &&
    (isExternalSubsExpanded ||
      hasTemplateBindings ||
      aggregateDialogOpen ||
      editNodesDialogOpen ||
      inspectorOpen)
  const nodesQuery = useAdminNodesQuery(shouldFetchNodes, {
    refetchOnWindowFocus: false,
  })
  const allNodesData = nodesQuery.data

  // 按需查询自定义规则与覆写脚本（需登录且覆写配置 Popover 打开时触发）
  const shouldFetchOverrides = isAuthenticated && overridePopoverFileId !== null
  const { data: customRulesData } = useCustomRulesQuery(shouldFetchOverrides)
  const { data: overrideScriptsData } =
    useOverrideScriptsQuery(shouldFetchOverrides)

  const enabledCustomRules = useMemo(
    () => (customRulesData ?? []).filter((r) => r.enabled),
    [customRulesData]
  )

  const enabledOverrideScripts = useMemo(
    () => (overrideScriptsData ?? []).filter((s) => s.enabled),
    [overrideScriptsData]
  )

  // 按 tag 分组的节点名称
  const nodesByTag = useMemo(() => {
    const nodes = allNodesData?.nodes ?? []
    const grouped: Record<string, string[]> = {}
    for (const node of nodes) {
      const nodeTags = node.tags?.length
        ? node.tags
        : node.tag
          ? [node.tag]
          : ['手动输入']
      for (const t of nodeTags) {
        if (!grouped[t]) grouped[t] = []
        grouped[t].push(node.node_name)
      }
    }
    return grouped
  }, [allNodesData])

  // 获取所有唯一的节点标签
  const allNodeTags = useMemo(() => {
    const nodes = allNodesData?.nodes ?? []
    const tags = new Set<string>()
    for (const node of nodes) {
      const nodeTags = node.tags?.length
        ? node.tags
        : node.tag
          ? [node.tag]
          : ['手动输入']
      for (const t of nodeTags) tags.add(t)
    }
    return Array.from(tags).sort()
  }, [allNodesData])

  // 上传文件
  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!uploadFile) {
        throw new Error('请选择文件')
      }

      const formData = new FormData()
      formData.append('file', uploadFile)
      if (uploadForm.overwrite_id > 0) {
        formData.append('overwrite_id', String(uploadForm.overwrite_id))
      } else {
        formData.append('name', uploadForm.name || uploadFile.name)
        formData.append('description', uploadForm.description)
        formData.append('filename', uploadForm.filename || uploadFile.name)
      }
      if (uploadForm.raw_output) {
        formData.append('raw_output', 'true')
      }

      const response = await api.post(
        '/api/admin/subscribe-files/upload',
        formData,
        {
          headers: {
            'Content-Type': 'multipart/form-data',
          },
        }
      )
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['subscribe-files'] })
      queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
      toast.success(
        uploadForm.overwrite_id > 0 ? '文件覆盖成功' : '文件上传成功'
      )
      setUploadDialogOpen(false)
      setUploadForm({
        name: '',
        description: '',
        filename: '',
        overwrite_id: 0,
        raw_output: false,
      })
      setUploadFile(null)
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '上传失败')
    },
  })

  // 排序订阅
  const reorderMutation = useMutation({
    mutationFn: async (ids: number[]) => {
      await api.put('/api/admin/subscribe-files/reorder', { ids })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['subscribe-files'] })
      queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '排序失败')
    },
  })

  const handleMoveUp = (index: number) => {
    if (index === 0) return
    const newFiles = [...files]
    ;[newFiles[index - 1], newFiles[index]] = [
      newFiles[index],
      newFiles[index - 1],
    ]
    reorderMutation.mutate(newFiles.map((f) => f.id))
  }

  const handleMoveDown = (index: number) => {
    if (index >= files.length - 1) return
    const newFiles = [...files]
    ;[newFiles[index], newFiles[index + 1]] = [
      newFiles[index + 1],
      newFiles[index],
    ]
    reorderMutation.mutate(newFiles.map((f) => f.id))
  }

  // 删除订阅
  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/api/admin/subscribe-files/${id}`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['subscribe-files'] })
      queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
      toast.success('订阅已删除')
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '删除失败')
    },
  })

  // 创建聚合订阅
  const createAggregateMutation = useMutation({
    mutationFn: async (payload: {
      name: string
      description?: string
      filename?: string
      selected_tags: string[]
      template_filename?: string
    }) => {
      const response = await api.post(
        '/api/admin/subscribe-files/create-aggregate',
        payload
      )
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['subscribe-files'] })
      setAggregateDialogOpen(false)
      setAggregateForm({
        name: '',
        description: '',
        filename: '',
        selected_tags: [],
        template_filename: '',
      })
      toast.success('聚合订阅已创建，将随源订阅节点自动更新')
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '创建聚合订阅失败')
    },
  })

  // 更新订阅元数据
  const updateMetadataMutation = useMutation({
    mutationFn: async (payload: {
      id: number
      data: {
        name?: string
        description?: string
        filename?: string
        template_filename?: string | null
        selected_tags?: string[]
        selected_node_ids?: number[]
        expire_at?: string | null
        traffic_limit?: number | null
        stats_server_ids?: string
        auto_sync_custom_rules?: boolean
        selected_custom_rule_ids?: number[]
        selected_override_script_ids?: number[]
        custom_short_code?: string | null
      }
    }) => {
      const response = await api.put(
        `/api/admin/subscribe-files/${payload.id}`,
        payload.data
      )
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['subscribe-files'] })
      queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
      toast.success('订阅信息已更新')
      closeInspectorImmediately()
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '更新失败')
    },
  })

  // 查询订阅关联的用户短码
  const subscriptionUsersQuery = useQuery({
    queryKey: ['subscription-users', customLinkFileId],
    queryFn: async () => {
      const response = await api.get(
        `/api/admin/subscribe-files/${customLinkFileId}/users`
      )
      return response.data.users as Array<{
        username: string
        user_short_code: string
        custom_user_short_code: string
      }>
    },
    enabled: customLinkFileId !== null,
  })

  // 更新用户自定义短码
  const updateUserShortCodeMutation = useMutation({
    mutationFn: async (payload: {
      username: string
      custom_short_code: string
    }) => {
      await api.post('/api/admin/users/custom-short-code', payload)
    },
    onSuccess: (_data, variables) => {
      toast.success(`${variables.username} 短链接已更新`)
      queryClient.invalidateQueries({
        queryKey: ['subscription-users', customLinkFileId],
      })
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '更新失败')
    },
  })

  // 删除外部订阅
  const deleteExternalSubMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/api/user/external-subscriptions?id=${id}`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['external-subscriptions'] })
      queryClient.invalidateQueries({ queryKey: ['traffic-summary'] })
      toast.success('外部订阅已删除')
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '删除失败')
    },
  })

  // 更新外部订阅
  const updateExternalSubMutation = useMutation({
    mutationFn: async (data: {
      id: number
      name: string
      url: string
      user_agent: string
      traffic_mode: string
      auto_update?: boolean
      update_interval_minutes?: number
      name_prefix?: string
    }) => {
      await api.put(`/api/user/external-subscriptions?id=${data.id}`, {
        name: data.name,
        url: data.url,
        user_agent: data.user_agent,
        traffic_mode: data.traffic_mode,
        auto_update: data.auto_update,
        update_interval_minutes: data.update_interval_minutes,
        name_prefix: data.name_prefix,
      })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['external-subscriptions'] })
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      queryClient.invalidateQueries({ queryKey: ['traffic-summary'] })
      toast.success('外部订阅已更新')
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '更新失败')
    },
  })

  // 同步外部订阅
  const syncExternalSubsMutation = useMutation({
    mutationFn: async () => {
      const response = await api.post('/api/admin/sync-external-subscriptions')
      return response.data
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ['external-subscriptions'] })
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      queryClient.invalidateQueries({ queryKey: ['traffic-summary'] })
      if (!externalSyncSelection.present(data))
        toast.success('外部订阅同步成功')
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '同步失败')
    },
  })

  // 同步单个外部订阅
  const [syncingSingleId, setSyncingSingleId] = useState<number | null>(null)
  const syncSingleExternalSubMutation = useMutation({
    mutationFn: async (id: number) => {
      setSyncingSingleId(id)
      const response = await api.post(
        `/api/admin/sync-external-subscription?id=${id}`
      )
      return response.data
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ['external-subscriptions'] })
      queryClient.invalidateQueries({ queryKey: ['nodes'] })
      queryClient.invalidateQueries({ queryKey: ['traffic-summary'] })
      if (!externalSyncSelection.present(data))
        toast.success(data.message || '订阅同步成功')
      setSyncingSingleId(null)
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '同步失败')
      setSyncingSingleId(null)
    },
  })

  // 创建代理集合配置
  const createProxyProviderMutation = useMutation({
    mutationFn: async (data: {
      external_subscription_id: number
      name: string
      type: string
      interval: number
      proxy: string
      size_limit: number
      header: string
      health_check_enabled: boolean
      health_check_url: string
      health_check_interval: number
      health_check_timeout: number
      health_check_lazy: boolean
      health_check_expected_status: number
      filter: string
      exclude_filter: string
      exclude_type: string
      override: string
      process_mode: string
    }) => {
      const response = await api.post('/api/user/proxy-provider-configs', data)
      // 如果是 MMW 模式，触发缓存刷新
      if (data.process_mode === 'mmw' && response.data?.id) {
        try {
          await api.post(
            `/api/user/proxy-provider-cache/refresh?id=${response.data.id}`
          )
        } catch (e) {
          console.warn('缓存刷新失败:', e)
        }
      }
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['proxy-provider-configs'] })
      toast.success('代理集合配置创建成功')
      setProxyProviderDialogOpen(false)
      // 重置表单
      setProxyProviderForm({
        name: '',
        type: 'http',
        interval: 3600,
        proxy: 'DIRECT',
        size_limit: 0,
        header_user_agent: 'Clash/v1.18.0',
        header_authorization: '',
        health_check_enabled: true,
        health_check_url: 'https://www.gstatic.com/generate_204',
        health_check_interval: 300,
        health_check_timeout: 5000,
        health_check_lazy: true,
        health_check_expected_status: 204,
        filter: '',
        exclude_filter: '',
        exclude_type: [],
        override: { ...defaultOverrideForm },
        process_mode: 'client',
      })
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '创建失败')
    },
  })

  // 更新代理集合配置
  const updateProxyProviderMutation = useMutation({
    mutationFn: async (data: {
      id: number
      external_subscription_id?: number
      name: string
      type: string
      interval: number
      proxy: string
      size_limit: number
      header: string
      health_check_enabled: boolean
      health_check_url: string
      health_check_interval: number
      health_check_timeout: number
      health_check_lazy: boolean
      health_check_expected_status: number
      filter: string
      exclude_filter: string
      exclude_type: string
      override: string
      process_mode: string
    }) => {
      const response = await api.put(
        `/api/user/proxy-provider-configs?id=${data.id}`,
        data
      )
      // 如果是 MMW 模式，触发缓存刷新
      if (data.process_mode === 'mmw') {
        try {
          await api.post(`/api/user/proxy-provider-cache/refresh?id=${data.id}`)
        } catch (e) {
          console.warn('缓存刷新失败:', e)
        }
      }
      return response.data
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['proxy-provider-configs'] })
      toast.success('代理集合配置更新成功')
      setProxyProviderDialogOpen(false)
      setEditingProxyProvider(null)
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '更新失败')
    },
  })

  // 删除代理集合配置
  const deleteProxyProviderMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/api/user/proxy-provider-configs?id=${id}`)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['proxy-provider-configs'] })
      toast.success('代理集合配置已删除')
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '删除失败')
    },
  })

  // 批量删除代理集合配置
  const batchDeleteProxyProviderMutation = useMutation({
    mutationFn: async (ids: number[]) => {
      // 并行删除所有选中的配置
      const results = await Promise.allSettled(
        ids.map((id) => api.delete(`/api/user/proxy-provider-configs?id=${id}`))
      )
      const failed = results.filter((r) => r.status === 'rejected').length
      if (failed > 0) {
        throw new Error(`${failed} 个配置删除失败`)
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['proxy-provider-configs'] })
      setSelectedProxyProviderIds(new Set())
      setBatchDeleteDialogOpen(false)
      toast.success('批量删除成功')
    },
    onError: (error: any) => {
      queryClient.invalidateQueries({ queryKey: ['proxy-provider-configs'] })
      setSelectedProxyProviderIds(new Set())
      setBatchDeleteDialogOpen(false)
      toast.error(error.message || '批量删除失败')
    },
  })

  // 过滤后的代理集合配置列表
  const filteredProxyProviderConfigs = useMemo(() => {
    if (proxyProviderFilterSubId === 'all') {
      return proxyProviderConfigs
    }
    return proxyProviderConfigs.filter(
      (c) => c.external_subscription_id === proxyProviderFilterSubId
    )
  }, [proxyProviderConfigs, proxyProviderFilterSubId])

  // 处理全选/取消全选
  const handleSelectAllProxyProviders = (checked: boolean) => {
    if (checked) {
      setSelectedProxyProviderIds(
        new Set(filteredProxyProviderConfigs.map((c) => c.id))
      )
    } else {
      setSelectedProxyProviderIds(new Set())
    }
  }

  // 处理单个选中/取消选中
  const handleSelectProxyProvider = (id: number, checked: boolean) => {
    setSelectedProxyProviderIds((prev) => {
      const newSet = new Set(prev)
      if (checked) {
        newSet.add(id)
      } else {
        newSet.delete(id)
      }
      return newSet
    })
  }

  // 快速切换代理集合处理模式
  const toggleProcessModeMutation = useMutation({
    mutationFn: async (config: ProxyProviderConfig) => {
      const newMode = config.process_mode === 'mmw' ? 'client' : 'mmw'
      await api.put(`/api/user/proxy-provider-configs?id=${config.id}`, {
        ...config,
        process_mode: newMode,
      })
      return newMode
    },
    onSuccess: (newMode) => {
      queryClient.invalidateQueries({ queryKey: ['proxy-provider-configs'] })
      toast.success(
        `已切换为${newMode === 'mmw' ? '妙妙屋处理' : '客户端处理'}`
      )
    },
    onError: (error: any) => {
      toast.error(error.response?.data?.error || '切换失败')
    },
  })

  // 批量创建代理集合 - 按地域
  // 使用 MMW 模式以支持 GeoIP 匹配
  const handleBatchCreateByRegion = async () => {
    if (!proSelectedExternalSub) {
      toast.error('请先选择外部订阅')
      return
    }
    if (!proNamePrefix.trim()) {
      toast.error('请输入名称前缀')
      return
    }

    setProCreatingRegion(true)
    setProCreationResults([])
    const results: Array<{
      name: string
      success: boolean
      error?: string
      skipped?: boolean
    }> = []
    const prefix = proNamePrefix.trim()

    // 先获取外部订阅的节点名称列表（仅用于非 GeoIP 模式）
    let nodeNames: string[] = []
    if (!enableGeoIPMatching) {
      try {
        const response = await api.get(
          `/api/user/external-subscriptions/nodes?id=${proSelectedExternalSub.id}`
        )
        nodeNames = response.data.node_names || []
      } catch (error: any) {
        toast.error(
          '获取节点列表失败: ' + (error.response?.data?.error || error.message)
        )
        setProCreatingRegion(false)
        return
      }

      if (nodeNames.length === 0) {
        toast.error('订阅中没有节点')
        setProCreatingRegion(false)
        return
      }
    }

    // 检查每个地区是否有匹配的节点（仅用于非 GeoIP 模式的前端检查）
    const checkRegionHasNodesLocal = (
      filter: string,
      excludeFilter?: string
    ): boolean => {
      if (!filter && !excludeFilter) return true // 无过滤条件，认为有节点

      let matchedNodes = nodeNames

      // 应用 filter（包含过滤）- 区分大小写
      if (filter) {
        const filterRegex = new RegExp(filter)
        matchedNodes = matchedNodes.filter((name) => filterRegex.test(name))
      }

      // 应用 excludeFilter（排除过滤）- 区分大小写
      if (excludeFilter) {
        const excludeRegex = new RegExp(excludeFilter)
        matchedNodes = matchedNodes.filter((name) => !excludeRegex.test(name))
      }

      return matchedNodes.length > 0
    }

    // 检查是否有匹配的节点（GeoIP 模式使用后端 API）
    const checkRegionHasNodes = async (
      filter: string,
      excludeFilter?: string,
      geoIPFilter?: string
    ): Promise<boolean> => {
      // 如果开启 GeoIP 匹配，调用后端 API 检查（后端会同时检查正则和 IP 地域）
      if (enableGeoIPMatching) {
        try {
          const response = await api.post(
            '/api/user/external-subscriptions/check-filter',
            {
              subscription_id: proSelectedExternalSub.id,
              filter: filter || '',
              exclude_filter: excludeFilter || '',
              geo_ip_filter: geoIPFilter || '',
            }
          )
          return response.data.match_count > 0
        } catch (error) {
          // 如果 API 调用失败，默认不创建该地区（保守处理）
          console.error('检查过滤器失败:', error)
          return false
        }
      }

      // 非 GeoIP 模式，使用前端检查
      return checkRegionHasNodesLocal(filter, excludeFilter)
    }

    let skippedCount = 0
    for (const region of REGION_CONFIGS) {
      const providerName = `${prefix}-${region.emoji}${region.name}`

      // 检查该地区是否有匹配的节点
      const geoIPFilter = enableGeoIPMatching ? region.countryCode || '' : ''
      const hasNodes = await checkRegionHasNodes(
        region.filter,
        region.excludeFilter,
        geoIPFilter
      )
      if (!hasNodes) {
        results.push({
          name: providerName,
          success: false,
          skipped: true,
          error: '无匹配节点',
        })
        skippedCount++
        setProCreationResults([...results])
        continue
      }

      try {
        await api.post('/api/user/proxy-provider-configs', {
          external_subscription_id: proSelectedExternalSub.id,
          name: providerName,
          type: 'http',
          interval: 3600,
          proxy: 'DIRECT',
          size_limit: 0,
          header: JSON.stringify({ 'User-Agent': ['Clash/v1.18.0'] }),
          health_check_enabled: true,
          health_check_url: 'https://www.gstatic.com/generate_204',
          health_check_interval: 300,
          health_check_timeout: 5000,
          health_check_lazy: true,
          health_check_expected_status: 204,
          filter: region.filter || '',
          exclude_filter: region.excludeFilter || '',
          exclude_type: '',
          geo_ip_filter: enableGeoIPMatching ? region.countryCode || '' : '', // GeoIP 过滤（仅开启时生效）
          override: '',
          process_mode: 'mmw', // 使用 MMW 模式以支持 GeoIP 匹配
        })
        results.push({ name: providerName, success: true })
      } catch (error: any) {
        results.push({
          name: providerName,
          success: false,
          error: error.response?.data?.error || '创建失败',
        })
      }
      // 更新结果以显示进度
      setProCreationResults([...results])
    }

    setProCreatingRegion(false)
    queryClient.invalidateQueries({ queryKey: ['proxy-provider-configs'] })

    const successCount = results.filter((r) => r.success).length
    const failedCount = results.filter((r) => !r.success && !r.skipped).length
    if (skippedCount > 0) {
      toast.success(
        `创建完成: ${successCount} 个成功, ${skippedCount} 个跳过(无节点), ${failedCount} 个失败`
      )
    } else {
      toast.success(`创建完成: ${successCount}/${results.length} 个代理集合`)
    }
    // 清空名称前缀
    setProNamePrefix('')
  }

  // 批量创建代理集合 - 按协议
  // 使用 MMW 模式（妙妙屋处理）
  const handleBatchCreateByProtocol = async () => {
    if (!proSelectedExternalSub) {
      toast.error('请先选择外部订阅')
      return
    }
    if (!proNamePrefix.trim()) {
      toast.error('请输入名称前缀')
      return
    }

    setProCreatingProtocol(true)
    setProCreationResults([])
    const results: Array<{ name: string; success: boolean; error?: string }> =
      []
    const prefix = proNamePrefix.trim()

    for (const protocol of PROTOCOL_CONFIGS) {
      const providerName = `${prefix}-${protocol.name}`
      try {
        await api.post('/api/user/proxy-provider-configs', {
          external_subscription_id: proSelectedExternalSub.id,
          name: providerName,
          type: 'http',
          interval: 3600,
          proxy: 'DIRECT',
          size_limit: 0,
          header: JSON.stringify({ 'User-Agent': ['Clash/v1.18.0'] }),
          health_check_enabled: true,
          health_check_url: 'https://www.gstatic.com/generate_204',
          health_check_interval: 300,
          health_check_timeout: 5000,
          health_check_lazy: true,
          health_check_expected_status: 204,
          filter: '',
          exclude_filter: '',
          exclude_type: protocol.excludeType,
          override: '',
          process_mode: 'mmw', // 使用 MMW 模式（妙妙屋处理）
        })
        results.push({ name: providerName, success: true })
      } catch (error: any) {
        results.push({
          name: providerName,
          success: false,
          error: error.response?.data?.error || '创建失败',
        })
      }
      // 更新结果以显示进度
      setProCreationResults([...results])
    }

    setProCreatingProtocol(false)
    queryClient.invalidateQueries({ queryKey: ['proxy-provider-configs'] })

    const successCount = results.filter((r) => r.success).length
    toast.success(`创建完成: ${successCount}/${results.length} 个代理集合`)
    // 清空名称前缀
    setProNamePrefix('')
  }

  // 预览妙妙屋处理后的配置
  const handlePreviewProxyProvider = async (config: ProxyProviderConfig) => {
    if (config.process_mode !== 'mmw') {
      toast.error('仅妙妙屋处理模式支持预览')
      return
    }

    setPreviewConfigName(config.name)
    setPreviewContent('')
    setPreviewLoading(true)
    setPreviewDialogOpen(true)

    try {
      const response = await api.get(
        `/api/proxy-provider/${config.id}?token=${userToken}`,
        {
          responseType: 'text',
        }
      )
      setPreviewContent(response.data)
    } catch (error: any) {
      setPreviewContent(
        `# 预览失败\n# ${error.response?.data || error.message || '未知错误'}`
      )
      toast.error('预览失败')
    } finally {
      setPreviewLoading(false)
    }
  }

  // 生成代理集合YAML配置预览
  const generateProxyProviderYAML = () => {
    if (!selectedExternalSub) return ''

    const form = proxyProviderForm
    const isClientMode = form.process_mode === 'client'

    // 构建配置对象
    const config: Record<string, any> = {
      type: form.type,
      path: `./proxy_providers/${form.name}.yaml`,
      interval: form.interval,
    }

    // URL
    if (isClientMode) {
      config.url = selectedExternalSub.url
    } else {
      // 妙妙屋处理模式，URL 指向后端接口
      const baseUrl =
        typeof window !== 'undefined' ? window.location.origin : '{妙妙屋地址}'
      // 编辑模式使用实际 ID，新建模式使用占位符
      const configId = editingProxyProvider?.id || '{config_id}'
      config.url = `${baseUrl}/api/proxy-provider/${configId}?token=${userToken || '{user_token}'}`
    }

    // 下载代理
    if (form.proxy && form.proxy !== 'DIRECT') {
      config.proxy = form.proxy
    }

    // 文件大小限制
    if (form.size_limit > 0) {
      config['size-limit'] = form.size_limit
    }

    // 请求头
    if (form.header_user_agent || form.header_authorization) {
      config.header = {}
      if (form.header_user_agent) {
        config.header['User-Agent'] = form.header_user_agent
          .split(',')
          .map((s: string) => s.trim())
      }
      if (form.header_authorization) {
        config.header['Authorization'] = [form.header_authorization]
      }
    }

    // 健康检查
    if (form.health_check_enabled) {
      config['health-check'] = {
        enable: true,
        url: form.health_check_url,
        interval: form.health_check_interval,
        timeout: form.health_check_timeout,
        lazy: form.health_check_lazy,
        'expected-status': form.health_check_expected_status,
      }
    }

    // 高级配置（仅客户端模式输出）
    if (isClientMode) {
      if (form.filter) {
        config.filter = form.filter
      }
      if (form.exclude_filter) {
        config['exclude-filter'] = form.exclude_filter
      }
      if (form.exclude_type.length > 0) {
        config['exclude-type'] = form.exclude_type.join('|')
      }
      // 将 override 表单转换为 JSON，然后解析为对象
      const overrideJSON = overrideFormToJSON(form.override)
      if (overrideJSON) {
        try {
          config.override = JSON.parse(overrideJSON)
        } catch {
          // 忽略无效JSON
        }
      }
    }

    // 生成YAML
    const yamlObj: Record<string, any> = {}
    yamlObj[form.name] = config

    return dumpYAML(yamlObj, { indent: 2, lineWidth: -1 })
  }

  // 获取规则文件内容
  const fileContentQuery = useQuery({
    queryKey: SUBSCRIPTION_QUERY_KEYS.ruleFile(editingFile?.filename),
    queryFn: async () => {
      if (!editingFile) return null
      const response = await api.get(
        `/api/admin/rules/${encodeURIComponent(editingFile.filename)}`
      )
      return response.data as {
        name: string
        content: string
        latest_version: number
      }
    },
    enabled: Boolean(editingFile && isAuthenticated),
    refetchOnWindowFocus: false,
  })

  // 统一查询订阅配置文件内容（canonical ['subscribe-file-content', filename] key）
  const configFileContentQuery = useSubscribeFileContentQuery(
    inspectorOpen && inspectorTab === 'yaml'
      ? inspectorFile?.filename
      : undefined,
    isAuthenticated
  )
  const nodesConfigQuery = useSubscribeFileContentQuery(
    editingNodesFile?.filename,
    isAuthenticated
  )

  // 保存文件
  const saveMutation = useMutation({
    mutationFn: async (payload: { file: string; content: string }) => {
      const response = await api.put(
        `/api/admin/rules/${encodeURIComponent(payload.file)}`,
        {
          content: payload.content,
        }
      )
      return response.data as { version: number }
    },
    onSuccess: () => {
      toast.success('规则已保存')
      setIsDirty(false)
      setValidationError(null)
      queryClient.invalidateQueries({
        queryKey: ['rule-file', editingFile?.filename],
      })
      // 关闭编辑对话框
      setEditDialogOpen(false)
      setEditingFile(null)
      setEditorValue('')
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

  // 保存配置文件内容
  const saveConfigMutation = useMutation({
    mutationFn: async (payload: { filename: string; content: string }) => {
      const response = await api.put(
        `/api/admin/subscribe-files/${encodeURIComponent(payload.filename)}/content`,
        {
          content: payload.content,
        }
      )
      return response.data
    },
    onSuccess: () => {
      toast.success('配置已保存')
      queryClient.invalidateQueries({
        queryKey: SUBSCRIPTION_QUERY_KEYS.subscribeFileContent(
          inspectorFile?.filename
        ),
      })
      queryClient.invalidateQueries({ queryKey: ['subscribe-files'] })
      closeInspectorImmediately()
    },
    onError: (error) => {
      handleServerError(error)
    },
  })

  // 当文件内容加载完成时，更新编辑器
  useEffect(() => {
    if (!fileContentQuery.data) return
    setEditorValue(fileContentQuery.data.content ?? '')
    setIsDirty(false)
    setValidationError(null)
  }, [fileContentQuery.data])

  // YAML 验证
  useEffect(() => {
    if (!editingFile || fileContentQuery.isLoading) return

    const timer = setTimeout(() => {
      const trimmed = editorValue.trim()
      if (!trimmed) {
        setValidationError('内容不能为空')
        return
      }

      try {
        parseYAML(editorValue)
        setValidationError(null)
      } catch (error) {
        const message = error instanceof Error ? error.message : 'YAML 解析失败'
        setValidationError(message)
      }
    }, 300)

    return () => clearTimeout(timer)
  }, [editorValue, editingFile, fileContentQuery.isLoading])

  // 加载配置文件内容
  useEffect(() => {
    if (!inspectorOpen || inspectorTab !== 'yaml') return
    if (!configFileContentQuery.data) return
    const loadedContent = configFileContentQuery.data.content ?? ''
    setConfigContent(loadedContent)
    setInitialConfigContent(loadedContent)
    setConfigValidationError(null)
  }, [configFileContentQuery.data, inspectorOpen, inspectorTab])

  // 解析YAML配置并提取代理组（编辑节点用）
  useEffect(() => {
    if (!nodesConfigQuery.data?.content) return

    try {
      const parsed = parseYAML(nodesConfigQuery.data.content) as any
      if (parsed && parsed['proxy-groups']) {
        // 保留代理组的所有原始属性
        const groups = parsed['proxy-groups'].map((group: any) => ({
          ...group, // 保留所有原始属性
          name: group.name || '',
          type: group.type || '',
          proxies: Array.isArray(group.proxies) ? group.proxies : [],
          dialerProxyGroup: group['dialer-proxy-group'] || undefined,
        }))
        setProxyGroups(groups)
        proxyGroupsOriginalRef.current = JSON.stringify(groups)

        // Check for local draft — only when dialog is open
        if (editingNodesFile && editNodesDialogOpen) {
          const draftJson = localStorage.getItem(
            EDIT_NODES_DRAFT_KEY_PREFIX + editingNodesFile.id
          )
          if (draftJson) {
            try {
              const draft = JSON.parse(draftJson)
              // Compare only the meaningful fields to avoid false positives from property ordering
              const normalize = (gs: any[]) =>
                gs.map((g) => ({
                  name: g.name,
                  type: g.type,
                  proxies: g.proxies,
                  use: g.use,
                }))
              if (
                JSON.stringify(normalize(draft.proxyGroups)) !==
                JSON.stringify(normalize(groups))
              ) {
                pendingNodesDraftRef.current = draft
                setIsNodesDraftRecoveryOpen(true)
              } else {
                localStorage.removeItem(
                  EDIT_NODES_DRAFT_KEY_PREFIX + editingNodesFile.id
                )
              }
            } catch {
              localStorage.removeItem(
                EDIT_NODES_DRAFT_KEY_PREFIX + editingNodesFile.id
              )
            }
          }
        }
      }
    } catch (error) {
      console.error('解析YAML失败:', error)
      toast.error('解析配置文件失败')
    }
  }, [nodesConfigQuery.data, editNodesDialogOpen])

  // Write edit-nodes draft to localStorage when proxyGroups change
  useEffect(() => {
    if (!editNodesDialogOpen || !editingNodesFile) return
    const normalize = (gs: any[]) =>
      gs.map((g) => ({
        name: g.name,
        type: g.type,
        proxies: g.proxies,
        use: g.use,
      }))
    if (
      JSON.stringify(normalize(proxyGroups)) ===
      JSON.stringify(
        normalize(JSON.parse(proxyGroupsOriginalRef.current || '[]'))
      )
    )
      return
    localStorage.setItem(
      EDIT_NODES_DRAFT_KEY_PREFIX + editingNodesFile.id,
      JSON.stringify({ proxyGroups, savedAt: Date.now() })
    )
  }, [proxyGroups, editNodesDialogOpen, editingNodesFile])

  const handleRecoverNodesDraft = () => {
    const draft = pendingNodesDraftRef.current
    if (!draft) return
    setProxyGroups(draft.proxyGroups)
    setIsNodesDraftRecoveryOpen(false)
    pendingNodesDraftRef.current = null
  }

  const handleDiscardNodesDraft = () => {
    if (editingNodesFile) {
      localStorage.removeItem(EDIT_NODES_DRAFT_KEY_PREFIX + editingNodesFile.id)
    }
    setIsNodesDraftRecoveryOpen(false)
    pendingNodesDraftRef.current = null
  }

  const handleSave = () => {
    if (!editingFile) return
    try {
      parseYAML(editorValue || '')
      setValidationError(null)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'YAML 解析失败'
      setValidationError(message)
      toast.error('保存失败，YAML 格式错误')
      return
    }

    saveMutation.mutate({ file: editingFile.filename, content: editorValue })
  }

  const handleReset = () => {
    if (!fileContentQuery.data) return
    setEditorValue(fileContentQuery.data.content ?? '')
    setIsDirty(false)
    setValidationError(null)
  }

  const handleCreateAggregate = async () => {
    if (!aggregateForm.name.trim()) {
      toast.error('请输入订阅名称')
      return
    }
    if (aggregateForm.selected_tags.length === 0) {
      toast.error('请至少选择一个源订阅/标签')
      return
    }

    // 选中的是 V2 模板:转换为 V3 模板文件后绑定;同名 V3 文件已存在则直接复用
    let templateFilename = aggregateForm.template_filename
    const v2Selection = resolveV2TemplateSelection(
      templateFilename,
      v2UserTemplates
    )
    if (v2Selection) {
      const v3Filename = v2TemplateToV3Filename(v2Selection.baseName)
      if (v3Templates.some((t) => t.filename === v3Filename)) {
        templateFilename = v3Filename
      } else {
        setIsConvertingV2Template(true)
        try {
          const content = await convertV2RuleSourceToV3(
            v2Selection.ruleSourceUrl
          )
          templateFilename = await uploadV3Template(v3Filename, content)
          queryClient.invalidateQueries({ queryKey: ['template-v3-list'] })
          queryClient.invalidateQueries({ queryKey: ['rule-templates'] })
          toast.success(`已将 V2 模板转换为 V3 模板：${templateFilename}`)
        } catch (error: any) {
          toast.error(error.response?.data?.error || 'V2 模板转换失败')
          return
        } finally {
          setIsConvertingV2Template(false)
        }
      }
    }

    createAggregateMutation.mutate({
      name: aggregateForm.name.trim(),
      description: aggregateForm.description.trim() || undefined,
      filename: aggregateForm.filename.trim() || undefined,
      selected_tags: aggregateForm.selected_tags,
      template_filename: templateFilename || undefined,
    })
  }

  const handleUpload = () => {
    if (!uploadFile) {
      toast.error('请选择文件')
      return
    }
    if (uploadForm.overwrite_id === 0 && !uploadForm.name && !uploadFile.name) {
      toast.error('请填写订阅名称')
      return
    }
    uploadMutation.mutate()
  }

  const handleDelete = (id: number) => {
    deleteMutation.mutate(id)
  }

  const closeInspectorImmediately = () => {
    setInspectorOpen(false)
    setInspectorFile(null)
    setMetadataErrors({})
    setInitialMetadataSnapshot(null)
    setMetadataForm({
      name: '',
      description: '',
      filename: '',
      template_filename: '',
      selected_tags: [],
      selected_node_ids: [],
      expire: undefined,
      traffic_limit: '',
      stats_server_ids: '',
    })
    setConfigContent('')
    setInitialConfigContent(null)
    setConfigValidationError(null)
  }

  const openInspector = (file: SubscribeFile, tab: InspectorTab) => {
    const nodeIDs = file.selected_node_ids || []
    const tags = file.selected_tags || []
    const nextForm: MetadataFormState = {
      name: file.name,
      description: file.description,
      filename: file.filename,
      template_filename: file.template_filename || '',
      selected_tags: [...tags],
      selected_node_ids: [...nodeIDs],
      expire: file.expire_at ? new Date(file.expire_at) : undefined,
      traffic_limit:
        file.traffic_limit != null ? String(file.traffic_limit) : '',
      stats_server_ids: file.stats_server_ids || '',
    }
    // 自动判 mode:有 node_ids → node 模式;只有 tags → tag 模式(老数据)
    const nextPickerMode: 'tag' | 'node' =
      nodeIDs.length > 0 ? 'node' : tags.length > 0 ? 'tag' : 'node'

    setInspectorFile(file)
    setMetadataForm(nextForm)
    setPickerMode(nextPickerMode)
    setInitialMetadataSnapshot({
      form: {
        ...nextForm,
        selected_tags: [...nextForm.selected_tags],
        selected_node_ids: [...nextForm.selected_node_ids],
        expire: nextForm.expire ? new Date(nextForm.expire) : undefined,
      },
      pickerMode: nextPickerMode,
    })
    setMetadataErrors({})
    setConfigValidationError(null)
    if (inspectorFile?.id !== file.id) {
      setConfigContent('')
      setInitialConfigContent(null)
    }
    setInspectorTab(tab)
    setInspectorOpen(true)
  }

  const isMetadataDirty = useMemo(() => {
    if (!inspectorOpen || !initialMetadataSnapshot) return false
    const { form: initialForm, pickerMode: initialMode } =
      initialMetadataSnapshot
    if (pickerMode !== initialMode) return true
    if (
      metadataForm.name !== initialForm.name ||
      metadataForm.description !== initialForm.description ||
      metadataForm.filename !== initialForm.filename ||
      metadataForm.template_filename !== initialForm.template_filename ||
      metadataForm.traffic_limit !== initialForm.traffic_limit ||
      metadataForm.stats_server_ids !== initialForm.stats_server_ids
    ) {
      return true
    }
    const currentExpire = metadataForm.expire
      ? metadataForm.expire.getTime()
      : null
    const initialExpire = initialForm.expire
      ? initialForm.expire.getTime()
      : null
    if (currentExpire !== initialExpire) return true
    if (
      metadataForm.selected_tags.length !== initialForm.selected_tags.length ||
      metadataForm.selected_tags.some(
        (tag, i) => tag !== initialForm.selected_tags[i]
      )
    ) {
      return true
    }
    if (
      metadataForm.selected_node_ids.length !==
        initialForm.selected_node_ids.length ||
      metadataForm.selected_node_ids.some(
        (id, i) => id !== initialForm.selected_node_ids[i]
      )
    ) {
      return true
    }
    return false
  }, [inspectorOpen, initialMetadataSnapshot, metadataForm, pickerMode])

  const isYamlDirty =
    inspectorOpen &&
    initialConfigContent !== null &&
    configContent !== initialConfigContent

  const handleResetInspectorMetadata = () => {
    if (!initialMetadataSnapshot) return
    const { form, pickerMode: initialMode } = initialMetadataSnapshot
    setMetadataForm({
      ...form,
      selected_tags: [...form.selected_tags],
      selected_node_ids: [...form.selected_node_ids],
      expire: form.expire ? new Date(form.expire) : undefined,
    })
    setPickerMode(initialMode)
    setMetadataErrors({})
  }

  const handleResetInspectorConfig = () => {
    if (initialConfigContent !== null) {
      setConfigContent(initialConfigContent)
    }
    setConfigValidationError(null)
  }

  const handleEditMetadata = (file: SubscribeFile) => {
    openInspector(file, 'basic')
  }

  const handleUpdateMetadata = (): MetadataFieldErrors | null => {
    if (!inspectorFile) return null
    const errors: MetadataFieldErrors = {}
    if (!metadataForm.name.trim()) {
      errors.name = '请填写订阅名称'
    }
    if (!metadataForm.filename.trim()) {
      errors.filename = '请填写文件名'
    }
    if (errors.name || errors.filename) {
      setMetadataErrors(errors)
      return errors
    }
    setMetadataErrors({})
    updateMetadataMutation.mutate({
      id: inspectorFile.id,
      data: {
        name: metadataForm.name,
        description: metadataForm.description,
        filename: metadataForm.filename,
        template_filename: metadataForm.template_filename || null,
        // 节点 mode → 提交 node_ids 清空 tags;tag mode → 反之
        selected_tags: pickerMode === 'node' ? [] : metadataForm.selected_tags,
        selected_node_ids:
          pickerMode === 'node' ? metadataForm.selected_node_ids : [],
        expire_at: metadataForm.expire
          ? (() => {
              const endOfDay = new Date(metadataForm.expire)
              endOfDay.setHours(23, 59, 59, 999)
              return endOfDay.toISOString()
            })()
          : '',
        traffic_limit: metadataForm.traffic_limit
          ? parseFloat(metadataForm.traffic_limit)
          : null,
        stats_server_ids: metadataForm.stats_server_ids,
      },
    })
    return null
  }

  const handleEditConfig = (file: SubscribeFile) => {
    openInspector(file, 'yaml')
  }

  const handleSaveConfig = () => {
    if (!inspectorFile) return

    let parsed: any
    try {
      parsed = parseYAML(configContent || '')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'YAML 解析失败'
      setConfigValidationError({
        title: 'YAML 语法错误',
        message,
      })
      return
    }

    // 校验配置有效性
    const clashValidationResult = validateClashConfig(parsed)

    if (!clashValidationResult.valid) {
      // 有错误级别的问题，阻止保存并在内联 Alert 中展示
      const errorMessage = formatValidationIssues(clashValidationResult.issues)
      setConfigValidationError({
        title: '配置校验失败',
        message: errorMessage,
      })
      console.error('Clash配置校验失败:', clashValidationResult.issues)
      return
    }

    setConfigValidationError(null)

    // 准备保存的内容
    let contentToSave = configContent

    // 如果有自动修复的内容，使用修复后的配置
    if (clashValidationResult.fixedConfig) {
      contentToSave = dumpYAML(clashValidationResult.fixedConfig, {
        lineWidth: -1,
        noRefs: true,
      })

      // 显示修复提示
      const warningIssues = clashValidationResult.issues.filter(
        (i) => i.level === 'warning'
      )
      if (warningIssues.length > 0) {
        toast.warning('配置已自动修复', {
          description: formatValidationIssues(warningIssues),
          duration: 8000,
        })
      }
    }

    saveConfigMutation.mutate({
      filename: inspectorFile.filename,
      content: contentToSave,
    })
  }

  const handleEditNodes = (file: SubscribeFile) => {
    setEditingNodesFile(file)
    setEditNodesDialogOpen(true)
    setShowAllNodes(false)
  }

  // 应用缺失节点替换
  const handleApplyReplacement = async () => {
    try {
      const parsedConfig = parseYAML(pendingConfigAfterSave) as any

      // 替换 rules 中缺失的节点
      parsedConfig.rules = replaceMissingRuleNodes(
        parsedConfig,
        replacementChoice
      )

      // 转换回YAML
      const finalConfig = dumpYAML(parsedConfig, {
        lineWidth: -1,
        noRefs: true,
      })

      // 保存到文件
      if (editingNodesFile) {
        await api.put(
          `/api/admin/subscribe-files/${encodeURIComponent(editingNodesFile.filename)}/content`,
          {
            content: finalConfig,
          }
        )
      }

      setConfigContent(finalConfig)

      // 更新查询缓存
      queryClient.setQueryData(
        SUBSCRIPTION_QUERY_KEYS.subscribeFileContent(
          editingNodesFile?.filename
        ),
        {
          content: finalConfig,
        }
      )
      queryClient.invalidateQueries({ queryKey: ['subscribe-files'] })

      // 关闭替换对话框和编辑节点对话框
      setMissingNodesDialogOpen(false)
      setEditNodesDialogOpen(false)
      if (editingNodesFile) {
        localStorage.removeItem(
          EDIT_NODES_DRAFT_KEY_PREFIX + editingNodesFile.id
        )
      }
      toast.success(`已保存节点配置（缺失节点已替换为 ${replacementChoice}）`)
    } catch (error) {
      const message = error instanceof Error ? error.message : '应用替换失败'
      toast.error(message)
      console.error('应用替换失败:', error)
    }
  }

  const handleSaveNodes = async () => {
    if (!editingNodesFile || isSavingNodes) return

    // 使用当前的 configContent（可能已经被 handleRenameGroup 修改过），如果没有则使用查询数据
    const currentContent = configContent || nodesConfigQuery.data?.content
    if (!currentContent) return

    setIsSavingNodes(true)

    // 辅助函数：重新排序节点属性，确保 name, type, server, port 在前4位
    const reorderProxyProperties = (proxy: any) => {
      const orderedProxy: any = {}
      // 前4个属性按顺序添加
      if ('name' in proxy) orderedProxy.name = proxy.name
      if ('type' in proxy) orderedProxy.type = proxy.type
      if ('server' in proxy) orderedProxy.server = proxy.server
      // 确保 port 是数字类型，而不是字符串
      if ('port' in proxy) {
        orderedProxy.port =
          typeof proxy.port === 'string' ? parseInt(proxy.port, 10) : proxy.port
      }
      // 添加其他所有属性
      Object.keys(proxy).forEach((key) => {
        if (!['name', 'type', 'server', 'port'].includes(key)) {
          orderedProxy[key] = proxy[key]
        }
      })
      return orderedProxy
    }

    try {
      let parsed = parseYAML(currentContent) as any

      // 获取所有 MMW 模式代理集合的名称（用于后续检查）
      const allMmwProviderNames = proxyProviderConfigs
        .filter((c) => c.process_mode === 'mmw')
        .map((c) => c.name)

      // 先收集所有被使用的代理集合，提前获取它们的节点名称
      // 这样在过滤 proxies 时可以保留这些节点
      const usedProviderNames = new Set<string>()
      proxyGroups.forEach((group) => {
        // 从 use 属性收集（客户端模式）
        if (group.use) {
          group.use.forEach((provider) => usedProviderNames.add(provider))
        }
        // 从 proxies 属性收集 MMW 代理集合的引用（MMW 模式下代理集合名称作为代理组名称出现在 proxies 中）
        if (group.proxies) {
          group.proxies.forEach((proxy) => {
            if (allMmwProviderNames.includes(proxy)) {
              usedProviderNames.add(proxy)
            }
          })
        }
      })

      // 筛选 MMW 模式的代理集合
      const mmwProviderConfigs = proxyProviderConfigs.filter(
        (c) => usedProviderNames.has(c.name) && c.process_mode === 'mmw'
      )

      // 获取 MMW 节点数据（提前获取，用于保留已有节点）
      const mmwNodesMap: Record<string, { nodes: any[]; prefix: string }> = {}
      const mmwNodeNames = new Set<string>() // 所有 MMW 节点名称
      for (const config of mmwProviderConfigs) {
        try {
          const resp = await api.get(
            `/api/user/proxy-provider-nodes?id=${config.id}`
          )
          if (resp.data && resp.data.nodes) {
            mmwNodesMap[config.name] = resp.data
            // 收集所有 MMW 节点名称（带前缀）
            resp.data.nodes.forEach((node: any) => {
              mmwNodeNames.add(resp.data.prefix + node.name)
            })
          }
        } catch (err) {
          console.error(`获取代理集合 ${config.name} 节点失败:`, err)
        }
      }

      // 收集所有代理组中使用的节点名称
      const usedNodeNames = new Set<string>()
      proxyGroups.forEach((group) => {
        group.proxies.forEach((proxy) => {
          // 只添加实际节点（不是DIRECT、REJECT等特殊节点，也不是其他代理组）
          if (
            ![
              'DIRECT',
              'REJECT',
              'REJECT-DROP',
              'PROXY',
              'no-resolve',
            ].includes(proxy) &&
            !proxyGroups.some((g) => g.name === proxy)
          ) {
            usedNodeNames.add(proxy)
          }
        })
      })

      // 如果有使用的节点，从nodesQuery获取它们的配置
      if (usedNodeNames.size > 0 && nodesQuery.data?.nodes) {
        // 获取使用的节点的Clash配置
        const nodeConfigs: any[] = []
        // 创建节点名称到节点ID的映射（用于后续排序）
        const nodeNameToIdMap = new Map<string, number>()

        nodesQuery.data.nodes.forEach((node: any) => {
          if (usedNodeNames.has(node.node_name) && node.clash_config) {
            try {
              const clashConfig =
                typeof node.clash_config === 'string'
                  ? JSON.parse(node.clash_config)
                  : node.clash_config
              // 重新排序属性，确保 name, type, server, port 在前4位
              const orderedConfig = reorderProxyProperties(clashConfig)
              nodeConfigs.push(orderedConfig)
              // 记录节点名称到ID的映射
              nodeNameToIdMap.set(node.node_name, node.id)
            } catch (e) {
              console.error(`解析节点 ${node.node_name} 的配置失败:`, e)
            }
          }
        })

        // 应用节点排序：根据用户配置的 node_order 对节点进行排序
        if (nodeConfigs.length > 0 && userConfig?.node_order) {
          const nodeOrder = userConfig.node_order
          // 创建节点ID到排序位置的映射
          const orderMap = new Map<number, number>()
          nodeOrder.forEach((id: number, index: number) =>
            orderMap.set(id, index)
          )

          // 按照 node_order 排序节点配置
          nodeConfigs.sort((a, b) => {
            const aId = nodeNameToIdMap.get(a.name)
            const bId = nodeNameToIdMap.get(b.name)

            const aOrder =
              aId !== undefined ? (orderMap.get(aId) ?? Infinity) : Infinity
            const bOrder =
              bId !== undefined ? (orderMap.get(bId) ?? Infinity) : Infinity

            return aOrder - bOrder
          })
        }

        // 更新proxies部分
        if (nodeConfigs.length > 0) {
          // 保留现有的proxies中不在usedNodeNames中的节点
          const existingProxies = parsed.proxies || []

          // 合并：使用新的节点配置，添加现有但未使用的节点
          const updatedProxies = [...nodeConfigs]

          // 只保留 MMW 代理集合的节点，移除其他未使用的节点
          existingProxies.forEach((proxy: any) => {
            if (
              !usedNodeNames.has(proxy.name) &&
              !updatedProxies.some((p) => p.name === proxy.name)
            ) {
              // 只有 MMW 节点才保留（因为它们是通过代理集合同步的）
              if (mmwNodeNames.has(proxy.name)) {
                updatedProxies.push(reorderProxyProperties(proxy))
              }
              // 其他未使用的节点不再保留，会从 proxies 列表中移除
            }
          })

          parsed.proxies = updatedProxies
        }
      } else {
        // 如果没有使用的节点，保留原有的proxies或设置为空数组
        if (!parsed.proxies) {
          parsed.proxies = []
        }
      }

      // 处理链式代理：根据代理组的 dialerProxyGroup 配置添加 dialer-proxy
      if (parsed.proxies && Array.isArray(parsed.proxies)) {
        const nodeProtocolMap = new Map<string, string>()
        const nodeIDToName = new Map<number, string>()
        const nodeNameToChainID = new Map<string, number | null | undefined>()
        if (nodesQuery.data?.nodes) {
          nodesQuery.data.nodes.forEach((node: any) => {
            nodeProtocolMap.set(node.node_name, node.protocol)
            nodeIDToName.set(node.id, node.node_name)
            nodeNameToChainID.set(node.node_name, node.chain_proxy_node_id)
          })
        }

        // 为有 chain_proxy_node_id 的链式代理节点注入 dialer-proxy
        parsed.proxies.forEach((proxy: any) => {
          const chainID = nodeNameToChainID.get(proxy.name)
          if (chainID) {
            const targetName = nodeIDToName.get(chainID)
            if (targetName) {
              proxy['dialer-proxy'] = targetName
            }
          }
        })

        // 中转组：为有 relay_group_node_ids 的节点注入 dialer-proxy，按组名去重生成代理组
        if (nodesQuery.data?.nodes) {
          const relayGroupMap = new Map<
            string,
            { name: string; proxies: string[] }
          >()
          nodesQuery.data.nodes.forEach((node: any) => {
            if (
              node.relay_group_name &&
              node.relay_group_node_ids?.length > 0
            ) {
              const proxy = parsed.proxies.find(
                (p: any) => p.name === node.node_name
              )
              if (proxy && !proxy['dialer-proxy']) {
                proxy['dialer-proxy'] = node.relay_group_name
              }
              if (!relayGroupMap.has(node.relay_group_name)) {
                const groupProxies = node.relay_group_node_ids
                  .map((id: number) => nodeIDToName.get(id))
                  .filter(Boolean) as string[]
                if (groupProxies.length > 0) {
                  relayGroupMap.set(node.relay_group_name, {
                    name: node.relay_group_name,
                    proxies: groupProxies,
                  })
                }
              }
            }
          })
          if (relayGroupMap.size > 0) {
            if (!parsed['proxy-groups']) parsed['proxy-groups'] = []
            relayGroupMap.forEach((rg) => {
              parsed['proxy-groups'].push({
                name: rg.name,
                type: 'url-test',
                proxies: rg.proxies,
                url: 'http://www.gstatic.com/generate_204',
                interval: 300,
                tolerance: 50,
              })
            })
          }
        }

        for (const group of proxyGroups) {
          if (!group.dialerProxyGroup) continue
          if (!proxyGroups.some((g) => g.name === group.dialerProxyGroup))
            continue

          const nodeNames = new Set(
            group.proxies.filter((p): p is string => p !== undefined)
          )
          parsed.proxies = parsed.proxies.map((proxy: any) => {
            if (nodeNames.has(proxy.name)) {
              const protocol = nodeProtocolMap.get(proxy.name)
              if (protocol && protocol.includes('⇋')) return proxy
              return { ...proxy, 'dialer-proxy': group.dialerProxyGroup }
            }
            return proxy
          })
        }
      }

      // 更新代理组，保留 use 字段
      if (parsed && parsed['proxy-groups']) {
        parsed['proxy-groups'] = proxyGroups.map((group) => {
          const groupConfig: any = {
            ...group, // 保留所有原始属性（如 url, interval, strategy 等）
            proxies: group.proxies, // 更新 proxies
          }
          // 保留 use 字段（代理集合引用）
          if (group.use && group.use.length > 0) {
            groupConfig.use = group.use
          }
          // 保存中转代理组配置
          if (group.dialerProxyGroup) {
            groupConfig['dialer-proxy-group'] = group.dialerProxyGroup
          }
          delete groupConfig.dialerProxyGroup
          return groupConfig
        })
      }

      // 为预置代理组添加 rules 和 rule-providers
      if (proxyGroupCategories.length > 0 && proxyGroups.length > 0) {
        // 创建代理组名称到分类的映射
        const categoryMap = new Map(
          proxyGroupCategories.map((cat) => [cat.group_label, cat])
        )

        // 收集需要添加的分类（只包含用户添加的预置代理组）
        const selectedCategories: string[] = []
        proxyGroups.forEach((group) => {
          const category = categoryMap.get(group.name)
          if (category) {
            selectedCategories.push(category.name)
          }
        })

        if (selectedCategories.length > 0) {
          // 构建 rule-providers
          const ruleProviders: Record<string, any> =
            parsed['rule-providers'] || {}

          for (const categoryName of selectedCategories) {
            const category = proxyGroupCategories.find(
              (c) => c.name === categoryName
            )
            if (!category) continue

            // 添加 site rule providers
            for (const provider of category.site_rules) {
              if (!ruleProviders[provider.key]) {
                ruleProviders[provider.key] = {
                  type: provider.type,
                  format: provider.format,
                  behavior: provider.behavior,
                  url: provider.url,
                  path: provider.path,
                  interval: provider.interval,
                }
              }
            }

            // 添加 IP rule providers
            for (const provider of category.ip_rules) {
              if (!ruleProviders[provider.key]) {
                ruleProviders[provider.key] = {
                  type: provider.type,
                  format: provider.format,
                  behavior: provider.behavior,
                  url: provider.url,
                  path: provider.path,
                  interval: provider.interval,
                }
              }
            }
          }

          parsed['rule-providers'] = ruleProviders

          // 构建 rules（domain-based 规则在前，IP-based 规则在后）
          const existingRules: string[] = parsed.rules || []
          const newRules: string[] = []

          // 先添加 site rules（domain-based）
          for (const categoryName of selectedCategories) {
            const category = proxyGroupCategories.find(
              (c) => c.name === categoryName
            )
            if (!category || !category.rule_name) continue

            const outbound =
              category.group_label || translateOutbound(category.rule_name)

            // Site rules
            for (const provider of category.site_rules) {
              const ruleStr = `RULE-SET,${provider.key},${outbound}`
              if (
                !existingRules.includes(ruleStr) &&
                !newRules.includes(ruleStr)
              ) {
                newRules.push(ruleStr)
              }
            }
          }

          // 再添加 IP rules
          for (const categoryName of selectedCategories) {
            const category = proxyGroupCategories.find(
              (c) => c.name === categoryName
            )
            if (!category || !category.rule_name) continue

            const outbound =
              category.group_label || translateOutbound(category.rule_name)

            // IP rules
            for (const provider of category.ip_rules) {
              const ruleStr = `RULE-SET,${provider.key},${outbound},no-resolve`
              if (
                !existingRules.includes(ruleStr) &&
                !newRules.includes(ruleStr)
              ) {
                newRules.push(ruleStr)
              }
            }
          }

          // 合并新规则到现有规则中（插入到 MATCH 规则之前）
          const matchRuleIndex = existingRules.findIndex((r) =>
            r.startsWith('MATCH,')
          )
          if (matchRuleIndex >= 0) {
            // 在 MATCH 规则之前插入新规则
            parsed.rules = [
              ...existingRules.slice(0, matchRuleIndex),
              ...newRules,
              ...existingRules.slice(matchRuleIndex),
            ]
          } else {
            // 如果没有 MATCH 规则，追加到末尾
            parsed.rules = [...existingRules, ...newRules]
          }
        }
      }

      // 筛选非 MMW 模式的代理集合（MMW 相关数据已在函数开头获取）
      const nonMmwProviders = proxyProviderConfigs.filter(
        (c) => usedProviderNames.has(c.name) && c.process_mode !== 'mmw'
      )

      // 找出不再被使用的 MMW 代理集合（需要清理其自动创建的代理组和节点）
      // allMmwProviderNames 已在函数开头定义
      const unusedMmwProviders = allMmwProviderNames.filter(
        (name) => !usedProviderNames.has(name)
      )

      // 清理不再使用的 MMW 代理集合的自动创建代理组和节点
      if (unusedMmwProviders.length > 0 && parsed['proxy-groups']) {
        // 删除自动创建的代理组（名称与代理集合相同的代理组）
        parsed['proxy-groups'] = parsed['proxy-groups'].filter((group: any) => {
          if (unusedMmwProviders.includes(group.name)) {
            console.log(`[MMW清理] 删除不再使用的代理组: ${group.name}`)
            return false
          }
          return true
        })

        // 删除这些代理集合的节点（根据前缀匹配）
        if (parsed.proxies && Array.isArray(parsed.proxies)) {
          // 构建需要清理的节点前缀列表
          const prefixesToRemove: string[] = []
          for (const providerName of unusedMmwProviders) {
            // 根据代理集合名称计算前缀
            let namePrefix = providerName
            if (providerName.includes('-')) {
              namePrefix = providerName.substring(0, providerName.indexOf('-'))
            }
            const prefix = `〖${namePrefix}〗`
            prefixesToRemove.push(prefix)
          }

          // 过滤掉匹配这些前缀的节点
          const beforeCount = parsed.proxies.length
          parsed.proxies = parsed.proxies.filter((proxy: any) => {
            const proxyName = proxy.name || ''
            for (const prefix of prefixesToRemove) {
              if (proxyName.startsWith(prefix)) {
                console.log(`[MMW清理] 删除节点: ${proxyName}`)
                return false
              }
            }
            return true
          })
          const removedCount = beforeCount - parsed.proxies.length
          if (removedCount > 0) {
            console.log(`[MMW清理] 共删除 ${removedCount} 个节点`)
          }
        }
      }

      // 处理 MMW 模式的代理集合（与获取订阅逻辑一致）
      if (Object.keys(mmwNodesMap).length > 0) {
        // 1. 更新使用 MMW 代理集合的代理组
        parsed['proxy-groups'] = parsed['proxy-groups'].map((group: any) => {
          const groupConfig: any = { ...group }

          if (group.use && group.use.length > 0) {
            const newUse: string[] = []
            const mmwGroupNames: string[] = []

            group.use.forEach((providerName: string) => {
              if (mmwNodesMap[providerName]) {
                // MMW 模式：添加代理组名称（而非节点名称）
                mmwGroupNames.push(providerName)
              } else {
                // 非 MMW 模式：保留 use 引用
                newUse.push(providerName)
              }
            })

            // 添加 MMW 代理组名称到 proxies
            if (mmwGroupNames.length > 0) {
              groupConfig.proxies = [
                ...(groupConfig.proxies || []),
                ...mmwGroupNames,
              ]
            }

            // 只保留非 MMW 的 use 引用
            if (newUse.length > 0) {
              groupConfig.use = newUse
            } else {
              delete groupConfig.use
            }
          }

          return groupConfig
        })

        // 2. 为每个 MMW 代理集合创建或更新对应的代理组
        const mmwGroupsToAdd: any[] = []
        for (const [providerName, data] of Object.entries(mmwNodesMap)) {
          const nodeNames = data.nodes.map(
            (node: any) => data.prefix + node.name
          )

          // 检查是否已存在同名代理组
          const existingGroupIndex = parsed['proxy-groups']?.findIndex(
            (g: any) => g.name === providerName
          )

          if (existingGroupIndex >= 0) {
            // 更新已存在的代理组的 proxies
            parsed['proxy-groups'][existingGroupIndex].proxies = nodeNames
          } else {
            // 创建新代理组（类型为 url-test）
            mmwGroupsToAdd.push({
              name: providerName,
              type: 'url-test',
              url: 'http://www.gstatic.com/generate_204',
              interval: 300,
              tolerance: 50,
              proxies: nodeNames,
            })
          }
        }

        // 3. 将新创建的 MMW 代理组追加到 proxy-groups 末尾
        if (mmwGroupsToAdd.length > 0) {
          parsed['proxy-groups'] = [
            ...parsed['proxy-groups'],
            ...mmwGroupsToAdd,
          ]
        }

        // 4. 添加 MMW 节点到 proxies
        for (const [, data] of Object.entries(mmwNodesMap)) {
          data.nodes.forEach((node: any) => {
            const prefixedNode = reorderProxyProperties({
              ...node,
              name: data.prefix + node.name,
            })
            // 检查是否已存在同名节点
            const existingIndex = parsed.proxies?.findIndex(
              (p: any) => p.name === prefixedNode.name
            )
            if (existingIndex >= 0) {
              parsed.proxies[existingIndex] = prefixedNode
            } else {
              parsed.proxies.push(prefixedNode)
            }
          })
        }
      }

      // 只为非 MMW 代理集合生成 proxy-providers 配置
      if (nonMmwProviders.length > 0) {
        const providers: Record<string, any> = {}
        nonMmwProviders.forEach((config) => {
          const baseUrl = window.location.origin
          const providerConfig: Record<string, any> = {
            type: config.type || 'http',
            path: `./proxy_providers/${config.name}.yaml`,
            url: `${baseUrl}/api/proxy-provider/${config.id}?token=${userToken}`,
            interval: config.interval || 3600,
          }
          if (config.health_check_enabled) {
            providerConfig['health-check'] = {
              enable: true,
              url:
                config.health_check_url ||
                'http://www.gstatic.com/generate_204',
              interval: config.health_check_interval || 300,
            }
          }
          providers[config.name] = providerConfig
        })
        if (Object.keys(providers).length > 0) {
          parsed['proxy-providers'] = providers
        }
      }

      // 校验配置有效性
      const clashValidationResult = validateClashConfig(parsed)

      if (!clashValidationResult.valid) {
        // 有错误级别的问题，阻止保存
        const errorMessage = formatValidationIssues(
          clashValidationResult.issues
        )
        toast.error('配置校验失败', {
          description: errorMessage,
          duration: 10000,
        })
        console.error('Clash配置校验失败:', clashValidationResult.issues)
        return
      }

      // 如果有自动修复的内容，使用修复后的配置
      if (clashValidationResult.fixedConfig) {
        parsed = clashValidationResult.fixedConfig

        // 显示修复提示
        const warningIssues = clashValidationResult.issues.filter(
          (i) => i.level === 'warning'
        )
        if (warningIssues.length > 0) {
          toast.warning('配置已自动修复', {
            description: formatValidationIssues(warningIssues),
            duration: 8000,
          })
        }
      }

      // 转换回YAML
      const newContent = dumpYAML(parsed, { lineWidth: -1, noRefs: true })

      // 验证 rules 中引用的节点是否都存在
      const validationResult = validateRulesNodes(parsed, {
        entryFormat: 'nodeName',
        onMissingNode: (nodeName) => {
          console.log(`[validateRulesNodes] 发现缺失节点: "${nodeName}"`)
        },
      })
      if (validationResult.missingNodes.length > 0) {
        // 有缺失的节点，显示替换对话框
        setMissingNodes(validationResult.missingNodes)
        setPendingConfigAfterSave(newContent)
        setMissingNodesDialogOpen(true)
      } else {
        // 没有缺失节点，直接保存到文件
        await api.put(
          `/api/admin/subscribe-files/${encodeURIComponent(editingNodesFile.filename)}/content`,
          {
            content: newContent,
          }
        )
        setConfigContent(newContent)
        queryClient.setQueryData(
          SUBSCRIPTION_QUERY_KEYS.subscribeFileContent(
            editingNodesFile?.filename
          ),
          {
            content: newContent,
          }
        )
        queryClient.invalidateQueries({ queryKey: ['subscribe-files'] })
        setEditNodesDialogOpen(false)
        if (editingNodesFile) {
          localStorage.removeItem(
            EDIT_NODES_DRAFT_KEY_PREFIX + editingNodesFile.id
          )
        }
        toast.success('已保存节点配置')
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : '应用配置失败'
      toast.error(message)
      console.error('应用节点配置失败:', error)
    } finally {
      setIsSavingNodes(false)
    }
  }

  const handleRemoveNodeFromGroup = (groupName: string, nodeIndex: number) => {
    const updatedGroups = proxyGroups.map((group) => {
      if (group.name === groupName) {
        return {
          ...group,
          proxies: group.proxies.filter((_, idx) => idx !== nodeIndex),
        }
      }
      return group
    })
    setProxyGroups(updatedGroups)
  }

  // 删除整个代理组
  const handleRemoveGroup = (groupName: string) => {
    setProxyGroups((groups) => removeProxyGroup(groups, groupName))
  }

  // 处理代理组改名
  const handleRenameGroup = (oldName: string, newName: string) => {
    setProxyGroups((groups) => renameProxyGroup(groups, oldName, newName))

    // 同时更新配置文件内容中的 rules 部分
    if (nodesConfigQuery.data?.content) {
      try {
        const parsed = parseYAML(nodesConfigQuery.data.content) as any
        if (parsed && parsed['rules'] && Array.isArray(parsed['rules'])) {
          // 更新 rules 中的代理组引用
          parsed['rules'] = renameRuleTargets(parsed['rules'], oldName, newName)

          // 转换回YAML并更新配置内容
          const newContent = dumpYAML(parsed, { lineWidth: -1, noRefs: true })
          setConfigContent(newContent)

          // 更新 nodesConfigQuery 的缓存
          queryClient.setQueryData(
            SUBSCRIPTION_QUERY_KEYS.subscribeFileContent(
              editingNodesFile?.filename
            ),
            {
              content: newContent,
            }
          )
        }
      } catch (error) {
        console.error('更新配置文件中的代理组引用失败:', error)
      }
    }
  }

  // 计算可用节点（按节点管理的排序顺序）
  const availableNodes = useMemo(() => {
    if (!nodesQuery.data?.nodes) return []

    // 先按 node_order 排序节点
    const nodeOrder = userConfig?.node_order || []
    const orderMap = new Map<number, number>()
    nodeOrder.forEach((id, index) => orderMap.set(id, index))

    const sortedNodes = [...nodesQuery.data.nodes].sort((a, b) => {
      const aOrder = orderMap.get(a.id) ?? Infinity
      const bOrder = orderMap.get(b.id) ?? Infinity
      return aOrder - bOrder
    })

    const allNodeNames = sortedNodes.map((n) => n.node_name)

    if (showAllNodes) {
      return allNodeNames
    }

    // 获取所有代理组中已使用的节点
    const usedNodes = new Set<string>()
    proxyGroups.forEach((group) => {
      group.proxies.forEach((proxy) => usedNodes.add(proxy))
    })

    // 只返回未使用的节点
    return allNodeNames.filter((name) => !usedNodes.has(name))
  }, [nodesQuery.data, proxyGroups, showAllNodes, userConfig?.node_order])

  // 处理编辑节点对话框关闭
  const handleEditNodesDialogOpenChange = (open: boolean) => {
    if (!open) {
      // 先关闭对话框
      setEditNodesDialogOpen(false)

      // 延迟重置数据，避免用户看到复位动画
      setTimeout(() => {
        // 关闭时重新加载原始数据
        if (nodesConfigQuery.data?.content) {
          try {
            const parsed = parseYAML(nodesConfigQuery.data.content) as any
            if (parsed && parsed['proxy-groups']) {
              // 保留代理组的所有原始属性
              const groups = parsed['proxy-groups'].map((group: any) => ({
                ...group, // 保留所有原始属性
                name: group.name || '',
                type: group.type || '',
                proxies: Array.isArray(group.proxies) ? group.proxies : [],
              }))
              setProxyGroups(groups)
            }
          } catch (error) {
            console.error('重新加载配置失败:', error)
          }
        }
        setEditingNodesFile(null)
        setShowAllNodes(false)
      }, 200)
    } else {
      setEditNodesDialogOpen(open)
    }
  }

  return (
    <main className='mx-auto w-full max-w-7xl px-4 py-8 pt-24 sm:px-6'>
      <section className='space-y-4'>
        <div className='flex flex-col gap-3 sm:gap-4'>
          <h1 className='text-3xl font-semibold tracking-tight'>订阅管理</h1>

          <div className='flex gap-2'>
            <p className='text-muted-foreground mt-2'>
              从Clash订阅链接导入或上传本地文件
            </p>
          </div>
        </div>

        <SubscribeFilesSection
          files={files}
          isLoading={isLoading}
          isV3Mode={isV3Mode}
          v3Templates={v3Templates}
          allNodeTags={allNodeTags}
          probeServers={probeServers}
          dateFormatter={dateFormatter}
          subscribeTrafficMap={subscribeTrafficMap}
          probeTotal={probeTotal}
          enabledCustomRules={enabledCustomRules}
          enabledOverrideScripts={enabledOverrideScripts}
          overridePopoverFileId={overridePopoverFileId}
          onOverridePopoverOpenChange={setOverridePopoverFileId}
          expirePopoverFileId={expirePopoverFileId}
          setExpirePopoverFileId={setExpirePopoverFileId}
          customDateFileId={customDateFileId}
          setCustomDateFileId={setCustomDateFileId}
          mobileExpirePopoverFileId={mobileExpirePopoverFileId}
          setMobileExpirePopoverFileId={setMobileExpirePopoverFileId}
          mobileCustomDateFileId={mobileCustomDateFileId}
          setMobileCustomDateFileId={setMobileCustomDateFileId}
          customLinkFileId={customLinkFileId}
          setCustomLinkFileId={setCustomLinkFileId}
          customLinkInput={customLinkInput}
          setCustomLinkInput={setCustomLinkInput}
          userShortCodes={userShortCodes}
          setUserShortCodes={setUserShortCodes}
          subscriptionUsersData={subscriptionUsersQuery.data}
          isSubscriptionUsersLoading={subscriptionUsersQuery.isLoading}
          isUpdatingMetadata={updateMetadataMutation.isPending}
          onUpdateMetadata={(vars, opts) =>
            updateMetadataMutation.mutate(vars, opts)
          }
          isUpdatingUserShortCode={updateUserShortCodeMutation.isPending}
          onUpdateUserShortCode={(vars) =>
            updateUserShortCodeMutation.mutate(vars)
          }
          isReordering={reorderMutation.isPending}
          onMoveUp={handleMoveUp}
          onMoveDown={handleMoveDown}
          isDeleting={deleteMutation.isPending}
          onDelete={handleDelete}
          onEditMetadata={handleEditMetadata}
          onEditConfig={handleEditConfig}
          onOpenUploadDialog={() => setUploadDialogOpen(true)}
          onOpenAggregateDialog={() => setAggregateDialogOpen(true)}
          onNavigateGenerator={() => navigate({ to: '/generator' })}
        />

        <ExternalSubscriptionsSection
          isExpanded={isExternalSubsExpanded}
          onExpandedChange={setIsExternalSubsExpanded}
          externalSubs={externalSubs}
          hasLoadedExternalSubs={externalSubsData !== undefined}
          isLoading={isExternalSubsLoading}
          hasAllNodesData={Boolean(allNodesData)}
          nodesByTag={nodesByTag}
          dateFormatter={dateFormatter}
          syncingSingleId={syncingSingleId}
          isSyncingAll={syncExternalSubsMutation.isPending}
          isDeleting={deleteExternalSubMutation.isPending}
          isUpdating={updateExternalSubMutation.isPending}
          onSyncAll={() => syncExternalSubsMutation.mutate()}
          onSyncSingle={(id) => syncSingleExternalSubMutation.mutate(id)}
          onDelete={(id) => deleteExternalSubMutation.mutate(id)}
          onUpdate={(payload) => updateExternalSubMutation.mutate(payload)}
          onNavigateNodes={() =>
            navigate({
              to: '/nodes',
              search: { openExternalImport: true } as any,
            })
          }
          onEditExternalSub={(sub, form) => {
            setEditingExternalSub(sub)
            setEditExternalSubForm(form)
            setEditExternalSubDialogOpen(true)
          }}
        />

        <ProxyProvidersSection
          enableProxyProvider={enableProxyProvider}
          isExpanded={isProxyProvidersExpanded}
          onExpandedChange={setIsProxyProvidersExpanded}
          isLoading={isProxyProviderConfigsLoading}
          proxyProviderConfigs={proxyProviderConfigs}
          filteredProxyProviderConfigs={filteredProxyProviderConfigs}
          externalSubs={externalSubs}
          userToken={userToken}
          selectedProxyProviderIds={selectedProxyProviderIds}
          proxyProviderFilterSubId={proxyProviderFilterSubId}
          setProxyProviderFilterSubId={setProxyProviderFilterSubId}
          setSelectedProxyProviderIds={setSelectedProxyProviderIds}
          batchDeleteDialogOpen={batchDeleteDialogOpen}
          setBatchDeleteDialogOpen={setBatchDeleteDialogOpen}
          isBatchDeleting={batchDeleteProxyProviderMutation.isPending}
          isDeleting={deleteProxyProviderMutation.isPending}
          isTogglingProcessMode={toggleProcessModeMutation.isPending}
          onSelectAllProxyProviders={handleSelectAllProxyProviders}
          onSelectProxyProvider={handleSelectProxyProvider}
          onToggleProcessMode={(config) =>
            toggleProcessModeMutation.mutate(config)
          }
          onPreviewProxyProvider={handlePreviewProxyProvider}
          onDeleteProxyProvider={(id) => deleteProxyProviderMutation.mutate(id)}
          onBatchDeleteProxyProviders={(ids) =>
            batchDeleteProxyProviderMutation.mutate(ids)
          }
          onOpenCreateProxyProvider={(form) => {
            setEditingProxyProvider(null)
            setSelectedExternalSub(null)
            setProxyProviderForm(form)
            setProxyProviderDialogOpen(true)
          }}
          onOpenEditProxyProvider={(config, sub, form) => {
            setEditingProxyProvider(config)
            setSelectedExternalSub(sub)
            setProxyProviderForm(form)
            setProxyProviderDialogOpen(true)
          }}
          onOpenProDialog={() => {
            setProSelectedExternalSub(null)
            setProNamePrefix('')
            setProCreationResults([])
            setProxyProviderProDialogOpen(true)
          }}
        />
      </section>

      {/* 上传文件 Dialog（懒加载） */}
      {uploadDialogOpen && (
        <Suspense fallback={null}>
          <UploadFileDialog
            open={uploadDialogOpen}
            onOpenChange={setUploadDialogOpen}
            files={files}
            uploadForm={uploadForm}
            onUploadFormChange={setUploadForm}
            onUploadFileChange={setUploadFile}
            isPending={uploadMutation.isPending}
            onUpload={handleUpload}
          />
        </Suspense>
      )}

      {/* 聚合订阅 Dialog（懒加载） */}
      {aggregateDialogOpen && (
        <Suspense fallback={null}>
          <AggregateSubscribeDialog
            open={aggregateDialogOpen}
            onOpenChange={(open) => {
              setAggregateDialogOpen(open)
              if (!open) {
                setAggregateForm({
                  name: '',
                  description: '',
                  filename: '',
                  selected_tags: [],
                  template_filename: '',
                })
              }
            }}
            aggregateForm={aggregateForm}
            onAggregateFormChange={setAggregateForm}
            externalSubs={externalSubs}
            allNodeTags={allNodeTags}
            v3Templates={v3Templates}
            v2UserTemplates={v2UserTemplates}
            isConvertingV2Template={isConvertingV2Template}
            isPending={createAggregateMutation.isPending}
            onCreateAggregate={handleCreateAggregate}
          />
        </Suspense>
      )}

      {/* 编辑文件 Dialog（懒加载） */}
      {editDialogOpen && (
        <Suspense fallback={null}>
          <EditRuleFileDialog
            open={editDialogOpen}
            onOpenChange={(open) => {
              setEditDialogOpen(open)
              if (!open) {
                setEditingFile(null)
                setEditorValue('')
                setIsDirty(false)
                setValidationError(null)
              }
            }}
            editingFile={editingFile}
            editorValue={editorValue}
            onEditorValueChange={(nextValue) => {
              setEditorValue(nextValue)
              setIsDirty(nextValue !== (fileContentQuery.data?.content ?? ''))
              if (validationError) {
                setValidationError(null)
              }
            }}
            isDirty={isDirty}
            validationError={validationError}
            isLoading={fileContentQuery.isLoading}
            isSaving={saveMutation.isPending}
            latestVersion={fileContentQuery.data?.latest_version}
            onSave={handleSave}
            onReset={handleReset}
          />
        </Suspense>
      )}

      {/* 订阅检视器抽屉（懒加载） */}
      {inspectorOpen && (
        <Suspense fallback={null}>
          <SubscriptionInspectorSheet
            open={inspectorOpen}
            onClose={closeInspectorImmediately}
            activeTab={inspectorTab}
            onTabChange={setInspectorTab}
            file={inspectorFile}
            metadataForm={metadataForm}
            setMetadataForm={setMetadataForm}
            metadataErrors={metadataErrors}
            onClearMetadataError={(field) =>
              setMetadataErrors((prev) => {
                if (!prev[field]) return prev
                const next = { ...prev }
                delete next[field]
                return next
              })
            }
            pickerMode={pickerMode}
            setPickerMode={setPickerMode}
            v3Templates={v3Templates}
            allNodeTags={allNodeTags}
            allNodes={allNodesData?.nodes ?? []}
            probeServers={probeServers}
            isMetadataDirty={isMetadataDirty}
            isSavingMetadata={updateMetadataMutation.isPending}
            onSaveMetadata={handleUpdateMetadata}
            onResetMetadata={handleResetInspectorMetadata}
            configContent={configContent}
            onConfigContentChange={(nextValue) => {
              setConfigContent(nextValue)
              if (configValidationError) {
                setConfigValidationError(null)
              }
            }}
            isLoadingConfig={configFileContentQuery.isLoading}
            isYamlDirty={isYamlDirty}
            isSavingConfig={saveConfigMutation.isPending}
            configValidationError={configValidationError}
            onSaveConfig={handleSaveConfig}
            onResetConfig={handleResetInspectorConfig}
            onEditNodes={handleEditNodes}
          />
        </Suspense>
      )}

      {/* 编辑节点对话框（懒加载） */}
      {editNodesDialogOpen && (
        <Suspense fallback={null}>
          {!isMobile ? (
            <EditNodesDialog
              open={editNodesDialogOpen}
              onOpenChange={handleEditNodesDialogOpenChange}
              title={`编辑节点 - ${editingNodesFile?.name}`}
              proxyGroups={proxyGroups}
              availableNodes={availableNodes}
              allNodes={nodesQuery.data?.nodes || []}
              onProxyGroupsChange={setProxyGroups}
              onSave={handleSaveNodes}
              isSaving={isSavingNodes || saveConfigMutation.isPending}
              showAllNodes={showAllNodes}
              onShowAllNodesChange={setShowAllNodes}
              onRemoveNodeFromGroup={handleRemoveNodeFromGroup}
              onRemoveGroup={handleRemoveGroup}
              onRenameGroup={handleRenameGroup}
              saveButtonText='应用并保存'
              showSpecialNodesAtBottom={true}
              proxyProviderConfigs={
                enableProxyProvider ? proxyProviderConfigs : []
              }
            />
          ) : (
            <MobileEditNodesDialog
              open={editNodesDialogOpen}
              onOpenChange={handleEditNodesDialogOpenChange}
              title={`编辑节点 - ${editingNodesFile?.name}`}
              proxyGroups={proxyGroups}
              availableNodes={availableNodes}
              allNodes={nodesQuery.data?.nodes || []}
              onProxyGroupsChange={setProxyGroups}
              onSave={handleSaveNodes}
              isSaving={isSavingNodes || saveConfigMutation.isPending}
              showAllNodes={showAllNodes}
              onShowAllNodesChange={setShowAllNodes}
              onRemoveNodeFromGroup={handleRemoveNodeFromGroup}
              onRemoveGroup={handleRemoveGroup}
              onRenameGroup={handleRenameGroup}
              saveButtonText='应用并保存'
              showSpecialNodesAtBottom={true}
              proxyProviderConfigs={
                enableProxyProvider ? proxyProviderConfigs : []
              }
            />
          )}
        </Suspense>
      )}

      {/* 编辑节点草稿恢复对话框 */}
      <AlertDialog
        open={isNodesDraftRecoveryOpen}
        onOpenChange={setIsNodesDraftRecoveryOpen}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>恢复本地缓存</AlertDialogTitle>
            <AlertDialogDescription>
              检测到上次编辑的未保存草稿，是否恢复？
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={handleDiscardNodesDraft}>
              放弃
            </AlertDialogCancel>
            <AlertDialogAction onClick={handleRecoverNodesDraft}>
              恢复
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 代理集合配置对话框（懒加载） */}
      {proxyProviderDialogOpen && (
        <Suspense fallback={null}>
          <ProxyProviderDialog
            open={proxyProviderDialogOpen}
            onOpenChange={(open) => {
              setProxyProviderDialogOpen(open)
              if (!open) {
                setEditingProxyProvider(null)
                setSelectedExternalSub(null)
              }
            }}
            editingProxyProvider={editingProxyProvider}
            selectedExternalSub={selectedExternalSub}
            setSelectedExternalSub={setSelectedExternalSub}
            externalSubs={externalSubs}
            userToken={userToken}
            proxyProviderForm={proxyProviderForm}
            setProxyProviderForm={setProxyProviderForm}
            generateProxyProviderYAML={generateProxyProviderYAML}
            isCreating={createProxyProviderMutation.isPending}
            isUpdating={updateProxyProviderMutation.isPending}
            onCreate={(payload) => createProxyProviderMutation.mutate(payload)}
            onUpdate={(payload) => updateProxyProviderMutation.mutate(payload)}
          />
        </Suspense>
      )}

      {/* 缺失节点替换对话框 */}
      <MissingNodesDialog
        open={missingNodesDialogOpen}
        onOpenChange={setMissingNodesDialogOpen}
        missingNodes={missingNodes}
        proxyGroupNames={missingNodesProxyGroupNames}
        replacementChoice={replacementChoice}
        onReplacementChoiceChange={setReplacementChoice}
        onConfirm={handleApplyReplacement}
        confirmLabel='确认替换并保存'
      />

      {/* 代理集合 Pro 对话框（懒加载） */}
      {proxyProviderProDialogOpen && (
        <Suspense fallback={null}>
          <ProxyProviderProDialog
            open={proxyProviderProDialogOpen}
            onOpenChange={setProxyProviderProDialogOpen}
            externalSubs={externalSubs}
            selectedExternalSub={proSelectedExternalSub}
            onSelectExternalSub={(sub) => {
              setProSelectedExternalSub(sub)
              setProNamePrefix(sub?.name || '')
              setProCreationResults([])
            }}
            namePrefix={proNamePrefix}
            onNamePrefixChange={setProNamePrefix}
            enableGeoIPMatching={enableGeoIPMatching}
            onEnableGeoIPMatchingChange={setEnableGeoIPMatching}
            creatingRegion={proCreatingRegion}
            creatingProtocol={proCreatingProtocol}
            creationResults={proCreationResults}
            onBatchCreateByRegion={handleBatchCreateByRegion}
            onBatchCreateByProtocol={handleBatchCreateByProtocol}
          />
        </Suspense>
      )}

      {/* 代理集合预览对话框（懒加载） */}
      {previewDialogOpen && (
        <Suspense fallback={null}>
          <ProxyProviderPreviewDialog
            open={previewDialogOpen}
            onOpenChange={setPreviewDialogOpen}
            configName={previewConfigName}
            content={previewContent}
            isLoading={previewLoading}
          />
        </Suspense>
      )}

      {/* 编辑外部订阅对话框（懒加载） */}
      {editExternalSubDialogOpen && (
        <Suspense fallback={null}>
          <EditExternalSubDialog
            open={editExternalSubDialogOpen}
            onOpenChange={(open) => {
              setEditExternalSubDialogOpen(open)
              if (!open) {
                setEditingExternalSub(null)
              }
            }}
            editingExternalSub={editingExternalSub}
            form={editExternalSubForm}
            onFormChange={setEditExternalSubForm}
            isPending={updateExternalSubMutation.isPending}
            onSave={() => {
              if (editingExternalSub) {
                updateExternalSubMutation.mutate({
                  id: editingExternalSub.id,
                  name: editingExternalSub.name,
                  url: editExternalSubForm.url,
                  user_agent: editingExternalSub.user_agent,
                  traffic_mode: editExternalSubForm.traffic_mode,
                  auto_update: editExternalSubForm.auto_update,
                  update_interval_minutes:
                    editExternalSubForm.update_interval_minutes,
                  name_prefix: editExternalSubForm.name_prefix,
                })
                setEditExternalSubDialogOpen(false)
                setEditingExternalSub(null)
              }
            }}
          />
        </Suspense>
      )}

      <ExternalSyncNodeDialog
        selection={externalSyncSelection.selection}
        saving={externalSyncSelection.confirming}
        onSelectionChange={externalSyncSelection.setSelectedIds}
        onCancel={externalSyncSelection.cancel}
        onConfirm={externalSyncSelection.confirm}
      />
    </main>
  )
}
