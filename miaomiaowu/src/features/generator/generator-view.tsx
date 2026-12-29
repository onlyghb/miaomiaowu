import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import yaml from 'js-yaml'
import {
  Activity,
  AlertCircle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronsLeft,
  ChevronsRight,
  FileText,
  Infinity as InfinityIcon,
  Layers,
  Loader2,
  MapPin,
  RefreshCw,
  Save,
  Search,
  Settings,
  X,
} from 'lucide-react'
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
import {
  extractRegionFromNodeName,
  findRegionGroupName,
} from '@/lib/country-flag'
import { ClashConfigBuilder } from '@/lib/sublink/clash-builder'
import type {
  CustomRule,
  PredefinedRuleSetType,
  ProxyConfig,
} from '@/lib/sublink/types'
import {
  ALL_TEMPLATE_PRESETS,
  type ACL4SSRPreset,
} from '@/lib/template-presets'
import { getPageNumbers } from '@/lib/utils'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useProxyGroupCategories } from '@/hooks/use-proxy-groups'
import {
  SUBSCRIPTION_QUERY_KEYS,
  useAdminNodesQuery,
  useProbeConfigQuery,
  useProxyProviderConfigsQuery,
  useRuleTemplatesQuery,
  useUserConfigQuery,
  useUserTokenQuery,
  useV2TemplatesQuery,
  useV3TemplatesQuery,
} from '@/hooks/use-subscription-queries'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ButtonGroup } from '@/components/ui/button-group'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import type { ClashConfigViewerHandle } from '@/components/clash-config-viewer'
import { DataTable } from '@/components/data-table'
import type { DataTableColumn } from '@/components/data-table'
import { MissingNodesDialog } from '@/components/missing-nodes-dialog'
import { RuleSelector } from '@/components/rule-selector'
import { Twemoji } from '@/components/twemoji'
import {
  YAML_DUMP_OPTIONS,
  ensureShortIdAsString,
  fixShortIdInYaml,
  getProtocolColor,
  preprocessYaml,
  reorderProxyFields,
  type SavedNode,
} from './types'

const ClashConfigViewer = lazy(() =>
  import('@/components/clash-config-viewer').then((m) => ({
    default: m.ClashConfigViewer,
  }))
)
const CustomRulesEditor = lazy(() =>
  import('@/components/custom-rules-editor').then((m) => ({
    default: m.CustomRulesEditor,
  }))
)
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
const SaveSubscribeDialog = lazy(() =>
  import('./dialogs/save-subscribe-dialog').then((m) => ({
    default: m.SaveSubscribeDialog,
  }))
)
const V2TemplateDialogs = lazy(() =>
  import('./dialogs/v2-template-dialogs').then((m) => ({
    default: m.V2TemplateDialogs,
  }))
)
const LegacyTemplateDialogs = lazy(() =>
  import('./dialogs/legacy-template-dialogs').then((m) => ({
    default: m.LegacyTemplateDialogs,
  }))
)
const ConfigPreviewDialog = lazy(() =>
  import('./dialogs/config-preview-dialogs').then((m) => ({
    default: m.ConfigPreviewDialog,
  }))
)

const RULE_SET_LABELS: Record<PredefinedRuleSetType, string> = {
  custom: '自定义规则',
  minimal: '极简规则',
  balanced: '均衡规则',
  comprehensive: '完整规则',
}

function getQueryErrorMessage(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const maybeAxios = error as {
      response?: { data?: { error?: string; message?: string } }
      message?: string
    }
    if (maybeAxios.response?.data?.error) {
      return maybeAxios.response.data.error
    }
    if (maybeAxios.response?.data?.message) {
      return maybeAxios.response.data.message
    }
    if (maybeAxios.message) {
      return maybeAxios.message
    }
  }
  return fallback
}

function getNodeServerAddress(node: SavedNode): string {
  try {
    if (node.clash_config) {
      const parsed = JSON.parse(node.clash_config)
      if (parsed?.server) {
        const port = parsed.port ? `:${parsed.port}` : ''
        return `${parsed.server}${port}`
      }
    }
  } catch {
    // 解析失败，回退到 original_server
  }
  return node.original_server || '-'
}

export function GeneratorView() {
  const { auth } = useAuthStore()
  const queryClient = useQueryClient()
  const isMobile = useMediaQuery('(max-width: 640px)')
  const isAuthenticated = Boolean(auth.accessToken)
  const [ruleSet, setRuleSet] = useState<PredefinedRuleSetType>('balanced')
  const [selectedCategories, setSelectedCategories] = useState<string[]>([])
  const [customRules, setCustomRules] = useState<CustomRule[]>([])
  const [customRulesOpen, setCustomRulesOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [clashConfig, setClashConfig] = useState('')
  const [hasUncommittedYamlDraft, setHasUncommittedYamlDraft] = useState(false)
  const [inlineValidationMessage, setInlineValidationMessage] = useState<
    string | null
  >(null)
  const [subscribeNameError, setSubscribeNameError] = useState('')
  const [selectedNodeIds, setSelectedNodeIds] = useState<Set<number>>(new Set())
  const [nodeSearchQuery, setNodeSearchQuery] = useState('')
  const [nodeListPage, setNodeListPage] = useState(1)
  const [nodeListPageSize, setNodeListPageSize] = useState(50)
  const [selectedProtocols, setSelectedProtocols] = useState<Set<string>>(
    new Set()
  )
  const configViewerRef = useRef<ClashConfigViewerHandle>(null)
  const outputSectionRef = useRef<HTMLDivElement>(null)

  // Fetch proxy group categories for ClashConfigBuilder
  const { data: proxyGroupCategories } = useProxyGroupCategories()
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set())

  // 规则模式状态
  const [ruleMode, setRuleMode] = useState<'custom' | 'template'>('custom')
  const [selectedTemplateUrl, setSelectedTemplateUrl] = useState<string>('')
  const [hasManuallyGrouped, setHasManuallyGrouped] = useState(false)

  // 模板管理对话框状态
  const [templateManageDialogOpen, setTemplateManageDialogOpen] =
    useState(false)
  const [isSourcePreviewDialogOpen, setIsSourcePreviewDialogOpen] =
    useState(false)
  const [sourcePreviewContent, setSourcePreviewContent] = useState('')
  const [isSourcePreviewLoading, setIsSourcePreviewLoading] = useState(false)
  const [sourcePreviewTitle, setSourcePreviewTitle] = useState('')

  // 旧模板系统管理状态
  const [oldTemplateManageDialogOpen, setOldTemplateManageDialogOpen] =
    useState(false)
  const [directEditOldTemplate, setDirectEditOldTemplate] = useState<
    string | null
  >(null)

  // 保存订阅对话框状态
  const [saveDialogOpen, setSaveDialogOpen] = useState(false)
  const [isPermanentSubscribe, setIsPermanentSubscribe] = useState(false)
  const [subscribeName, setSubscribeName] = useState('')
  const [subscribeFilename, setSubscribeFilename] = useState('')
  const [subscribeDescription, setSubscribeDescription] = useState('')

  // 流量配置状态
  const [trafficLimit, setTrafficLimit] = useState('')
  const [statsServerIds, setStatsServerIds] = useState<string[]>([])

  // 手动分组对话框状态
  const [groupDialogOpen, setGroupDialogOpen] = useState(false)
  const [proxyGroups, setProxyGroups] = useState<
    Array<{
      name: string
      type: string
      proxies: string[]
      use?: string[]
      dialerProxyGroup?: string
    }>
  >([])
  const [allProxies, setAllProxies] = useState<string[]>([])
  const [showAllNodes, setShowAllNodes] = useState(false) // 默认隐藏已添加节点

  // 缺失节点替换对话框状态
  const [missingNodesDialogOpen, setMissingNodesDialogOpen] = useState(false)
  const [missingNodes, setMissingNodes] = useState<string[]>([])
  const [replacementChoice, setReplacementChoice] = useState<string>('DIRECT')
  const [pendingConfigAfterGrouping, setPendingConfigAfterGrouping] =
    useState<string>('')

  const missingNodesProxyGroupNames = useMemo(() => {
    if (!pendingConfigAfterGrouping) return []
    try {
      const parsedConfig = yaml.load(
        preprocessYaml(pendingConfigAfterGrouping)
      ) as any
      return (parsedConfig?.['proxy-groups']?.map((g: any) => g.name) ||
        []) as string[]
    } catch {
      return []
    }
  }, [pendingConfigAfterGrouping])

  // 获取用户配置（共享 5 分钟 staleTime 缓存）
  const {
    data: userConfig,
    isLoading: isUserConfigLoading,
    isError: isUserConfigError,
    error: userConfigError,
    refetch: refetchUserConfig,
  } = useUserConfigQuery(isAuthenticated)

  const enableProxyProvider = userConfig?.enable_proxy_provider ?? false
  const templateVersion = userConfig?.template_version || 'v2'
  const isV3Mode = templateVersion === 'v3'
  const isV1Mode = templateVersion === 'v1'
  // V1 使用旧模板系统，V2/V3 使用新模板系统
  const useNewTemplateSystem = !isV1Mode

  // 获取已保存的节点（统一 canonical ['nodes'] key）
  const {
    data: nodesData,
    isLoading: isNodesLoading,
    isError: isNodesError,
    error: nodesError,
    refetch: refetchNodes,
  } = useAdminNodesQuery(isAuthenticated)

  // 获取数据库模板列表（新模板系统）
  const {
    data: dbTemplatesData,
    isLoading: isDbTemplatesLoading,
    isError: isDbTemplatesError,
    error: dbTemplatesError,
    refetch: refetchDbTemplates,
  } = useV2TemplatesQuery(isAuthenticated && useNewTemplateSystem)
  const dbTemplates = dbTemplatesData?.templates ?? []

  // 获取旧模板列表（旧模板系统）
  const {
    data: oldTemplates = [],
    isLoading: isOldTemplatesLoading,
    isError: isOldTemplatesError,
    error: oldTemplatesError,
    refetch: refetchOldTemplates,
  } = useRuleTemplatesQuery(isAuthenticated && !useNewTemplateSystem)

  // 获取 V3 模板列表
  const {
    data: v3TemplatesData,
    isLoading: isV3TemplatesLoading,
    isError: isV3TemplatesError,
    error: v3TemplatesError,
    refetch: refetchV3Templates,
  } = useV3TemplatesQuery(isAuthenticated && isV3Mode)
  const v3Templates = v3TemplatesData?.templates ?? []

  // V3 模式下选择的模板和标签
  const [selectedV3Template, setSelectedV3Template] = useState<string>('')
  const [selectedV3Tags, setSelectedV3Tags] = useState<string[]>([])

  // 获取代理集合配置列表
  const {
    data: proxyProviderConfigsData,
    isLoading: isProxyProvidersLoading,
    isError: isProxyProvidersError,
    error: proxyProvidersError,
    refetch: refetchProxyProviders,
  } = useProxyProviderConfigsQuery(isAuthenticated && enableProxyProvider)
  const proxyProviderConfigs = proxyProviderConfigsData ?? []

  // 获取探针服务器配置（用于流量统计服务器选择）
  const {
    data: probeConfigData,
    isLoading: isProbeConfigLoading,
    isError: isProbeConfigError,
    error: probeConfigError,
    refetch: refetchProbeConfig,
  } = useProbeConfigQuery(isAuthenticated)
  const probeServers = probeConfigData?.config?.servers ?? []

  // 获取用户订阅 token（用于代理集合 URL）
  const {
    data: userTokenData,
    isLoading: isUserTokenLoading,
    isError: isUserTokenError,
    error: userTokenError,
    refetch: refetchUserToken,
  } = useUserTokenQuery(isAuthenticated)
  const userToken = userTokenData?.token ?? ''

  const flushClashConfigDraft = useCallback((): string => {
    const latest = configViewerRef.current?.flushEdit() ?? clashConfig
    if (latest !== clashConfig) {
      setClashConfig(latest)
    }
    setHasUncommittedYamlDraft(false)
    return latest
  }, [clashConfig])

  const scrollToOutput = useCallback(() => {
    requestAnimationFrame(() => {
      outputSectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      })
      outputSectionRef.current?.focus({ preventScroll: true })
    })
  }, [])

  const scrollToSection = useCallback((sectionId: string) => {
    const el = document.getElementById(sectionId)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [])

  const savedNodes = (nodesData?.nodes ?? []) as SavedNode[]
  const enabledNodes = savedNodes.filter((n) => n.enabled)

  // 按节点管理的排序顺序排列
  const sortedEnabledNodes = useMemo(() => {
    if (!userConfig?.node_order || userConfig.node_order.length === 0) {
      return enabledNodes
    }

    const orderMap = new Map<number, number>()
    userConfig.node_order.forEach((id, index) => orderMap.set(id, index))

    return [...enabledNodes].sort((a, b) => {
      const aOrder = orderMap.get(a.id) ?? Infinity
      const bOrder = orderMap.get(b.id) ?? Infinity
      return aOrder - bOrder
    })
  }, [enabledNodes, userConfig?.node_order])

  // 合并后台模板和预设模板（后台模板放在最前面）
  const allTemplates = useMemo(() => {
    if (useNewTemplateSystem) {
      const dbTemplateItems: ACL4SSRPreset[] = dbTemplates.map((t) => ({
        name: `db-${t.id}`,
        url: t.rule_source,
        label: t.name,
      }))
      return [...dbTemplateItems, ...ALL_TEMPLATE_PRESETS]
    } else {
      return oldTemplates.map((filename) => ({
        name: filename,
        url: `/api/admin/rule-templates/${filename}`,
        label: filename.replace(/\.(yaml|yml)$/, ''),
      }))
    }
  }, [dbTemplates, oldTemplates, useNewTemplateSystem])

  // 默认选择第一个模板
  useEffect(() => {
    if (
      ruleMode === 'template' &&
      allTemplates.length > 0 &&
      !selectedTemplateUrl
    ) {
      setSelectedTemplateUrl(allTemplates[0].url)
    }
  }, [ruleMode, selectedTemplateUrl, allTemplates])

  const handlePreviewSelectedSource = async () => {
    if (!selectedTemplateUrl) {
      toast.error('请先选择模板')
      return
    }

    const selectedTemplate = allTemplates.find(
      (t) => t.url === selectedTemplateUrl
    )
    const templateName = selectedTemplate?.label || '模板源文件'

    // 旧模板系统：直接打开编辑对话框
    if (!useNewTemplateSystem && selectedTemplate) {
      setDirectEditOldTemplate(selectedTemplate.name)
      return
    }

    // 新模板系统：打开只读预览
    setIsSourcePreviewLoading(true)
    setIsSourcePreviewDialogOpen(true)
    setSourcePreviewTitle(templateName)

    try {
      const response = await api.post('/api/admin/templates/fetch-source', {
        url: selectedTemplateUrl,
        use_proxy: false,
      })
      setSourcePreviewContent(response.data.content)
    } catch (error: any) {
      toast.error(error.response?.data?.error || '获取源文件时出错')
      setIsSourcePreviewDialogOpen(false)
    } finally {
      setIsSourcePreviewLoading(false)
    }
  }

  // 获取所有协议类型
  const protocols = Array.from(
    new Set(sortedEnabledNodes.map((n) => n.protocol.toLowerCase()))
  ).sort()

  // 获取所有标签类型
  const tags = Array.from(
    new Set(
      sortedEnabledNodes.flatMap((n) =>
        n.tags?.length ? n.tags : n.tag ? [n.tag] : []
      )
    )
  ).sort()

  // 节点列表根据搜索词、选中的协议和标签以 AND 逻辑组合筛选
  const filteredNodes = useMemo(() => {
    const query = nodeSearchQuery.trim().toLowerCase()
    if (!query && selectedProtocols.size === 0 && selectedTags.size === 0) {
      return sortedEnabledNodes
    }

    return sortedEnabledNodes.filter((node) => {
      if (
        selectedProtocols.size > 0 &&
        !selectedProtocols.has(node.protocol.toLowerCase())
      ) {
        return false
      }

      const nodeTags = node.tags?.length
        ? node.tags
        : node.tag
          ? [node.tag]
          : []

      if (selectedTags.size > 0 && !nodeTags.some((t) => selectedTags.has(t))) {
        return false
      }

      if (query) {
        const serverAddress = getNodeServerAddress(node).toLowerCase()
        const matchesName = node.node_name.toLowerCase().includes(query)
        const matchesProtocol = node.protocol.toLowerCase().includes(query)
        const matchesServer = serverAddress.includes(query)
        const matchesTag = nodeTags.some((t) => t.toLowerCase().includes(query))
        if (!matchesName && !matchesProtocol && !matchesServer && !matchesTag) {
          return false
        }
      }

      return true
    })
  }, [sortedEnabledNodes, nodeSearchQuery, selectedProtocols, selectedTags])

  // 节点列表分页
  useEffect(() => {
    setNodeListPage(1)
  }, [
    nodeSearchQuery,
    selectedProtocols,
    selectedTags,
    sortedEnabledNodes.length,
  ])

  const nodeListTotalPages = Math.max(
    1,
    Math.ceil(filteredNodes.length / nodeListPageSize) || 1
  )
  useEffect(() => {
    if (nodeListPage > nodeListTotalPages) setNodeListPage(nodeListTotalPages)
  }, [nodeListPage, nodeListTotalPages])

  const paginatedNodes = useMemo(() => {
    const start = (nodeListPage - 1) * nodeListPageSize
    return filteredNodes.slice(start, start + nodeListPageSize)
  }, [filteredNodes, nodeListPage, nodeListPageSize])

  const nodeListRangeLabel = useMemo(() => {
    if (filteredNodes.length === 0) return '0'
    const start = (nodeListPage - 1) * nodeListPageSize + 1
    const end = Math.min(nodeListPage * nodeListPageSize, filteredNodes.length)
    return `${start}-${end}`
  }, [filteredNodes.length, nodeListPage, nodeListPageSize])

  const handleToggleNode = (nodeId: number) => {
    const newSet = new Set(selectedNodeIds)
    if (newSet.has(nodeId)) {
      newSet.delete(nodeId)
    } else {
      newSet.add(nodeId)
    }
    setSelectedNodeIds(newSet)
  }

  const handleToggleAll = () => {
    const allFilteredSelected =
      filteredNodes.length > 0 &&
      filteredNodes.every((n) => selectedNodeIds.has(n.id))

    if (allFilteredSelected) {
      setSelectedNodeIds((prev) => {
        const next = new Set(prev)
        filteredNodes.forEach((n) => next.delete(n.id))
        return next
      })
    } else {
      setSelectedNodeIds((prev) => {
        const next = new Set(prev)
        filteredNodes.forEach((n) => next.add(n.id))
        return next
      })
    }
  }

  type ProxyGroup = {
    name: string
    type: string
    proxies: string[]
    use?: string[] // 代理集合引用
    url?: string
    interval?: number
    lazy?: boolean
    dialerProxyGroup?: string
  }

  // 计算可用节点（根据 showAllNodes 状态过滤）
  const availableProxies = useMemo(() => {
    if (showAllNodes) {
      return allProxies
    }

    // 收集所有已使用的节点
    const usedNodes = new Set<string>()
    proxyGroups.forEach((group) => {
      group.proxies.forEach((proxy) => {
        usedNodes.add(proxy)
      })
    })

    // 只返回未使用的节点
    return allProxies.filter((name) => !usedNodes.has(name))
  }, [allProxies, proxyGroups, showAllNodes])

  // 加载模板（根据模板系统选择不同的加载方式）
  const handleLoadTemplate = async () => {
    setInlineValidationMessage(null)

    // V3 模式下使用不同的验证逻辑
    if (isV3Mode) {
      if (!selectedV3Template) {
        setInlineValidationMessage('请先选择一个 V3 模板')
        return
      }
      // selectedV3Tags 为空表示选择全部节点，这是有效的
    } else {
      if (selectedNodeIds.size === 0) {
        setInlineValidationMessage('请先在步骤 1 选择至少一个节点')
        return
      }
      if (!selectedTemplateUrl) {
        setInlineValidationMessage('请先选择一个模板')
        return
      }
    }

    setLoading(true)
    try {
      // V3 模式：使用 V3 模板处理器
      if (isV3Mode) {
        const response = await api.post(
          '/api/admin/template-v3/preview-with-tags',
          {
            template_filename: selectedV3Template,
            selected_tags:
              selectedV3Tags.length > 0 ? selectedV3Tags : undefined,
          }
        )

        setClashConfig(response.data.content)
        setHasUncommittedYamlDraft(false)
        setHasManuallyGrouped(true) // V3 模式下不需要手动分组
        toast.success('成功加载 V3 模板')
        scrollToOutput()
        return
      }

      // 获取选中的节点并转换为ProxyConfig（使用排序后的节点列表）
      const selectedNodes = sortedEnabledNodes.filter((n) =>
        selectedNodeIds.has(n.id)
      )
      const proxies: ProxyConfig[] = selectedNodes
        .map((node) => {
          try {
            return JSON.parse(node.clash_config) as ProxyConfig
          } catch (e) {
            console.error(
              'Failed to parse clash config for node:',
              node.node_name,
              e
            )
            return null
          }
        })
        .filter((p): p is ProxyConfig => p !== null)

      if (proxies.length === 0) {
        toast.error('未能解析到任何有效节点')
        return
      }

      let finalConfig: string

      if (useNewTemplateSystem) {
        // 新模板系统：使用 ACL4SSR 模板转换功能
        const proxyNames = proxies.map((p) => p.name)

        const convertResponse = await api.post('/api/admin/templates/convert', {
          template_url: '', // 使用默认模板
          rule_source: selectedTemplateUrl,
          category: 'clash',
          use_proxy: false,
          enable_include_all: true,
          proxy_names: proxyNames,
        })

        // 解析生成的配置
        const templateConfig = yaml.load(convertResponse.data.content) as any

        // 插入代理节点，并重新排序字段
        templateConfig.proxies = proxies.map((proxy) =>
          reorderProxyFields(proxy)
        )

        // 确保 short-id 字段始终作为字符串
        const processedConfig = ensureShortIdAsString(templateConfig)

        // 转换回 YAML
        finalConfig = yaml.dump(processedConfig, YAML_DUMP_OPTIONS)

        // 修复 short-id 空值显示
        finalConfig = fixShortIdInYaml(finalConfig)
      } else {
        // 旧模板系统：直接读取 YAML 文件并填充 proxies
        const response = await api.get(selectedTemplateUrl)
        const templateContent = response.data.content as string

        // 解析模板
        const templateConfig = yaml.load(templateContent) as any

        // 插入代理节点，并重新排序字段
        templateConfig.proxies = proxies.map((proxy) =>
          reorderProxyFields(proxy)
        )

        // 确保 short-id 字段始终作为字符串
        const processedConfig = ensureShortIdAsString(templateConfig)

        // 转换回 YAML
        finalConfig = yaml.dump(processedConfig, YAML_DUMP_OPTIONS)

        // 修复 short-id 空值显示
        finalConfig = fixShortIdInYaml(finalConfig)
      }

      // 应用自定义规则
      try {
        const applyRulesResponse = await api.post(
          '/api/admin/apply-custom-rules',
          {
            yaml_content: finalConfig,
          }
        )
        finalConfig = applyRulesResponse.data.yaml_content
      } catch (error) {
        console.error('Apply custom rules error:', error)
        // 应用规则失败不影响主流程，继续使用原配置
      }

      // 校验配置有效性（只在使用新模板系统时校验）
      if (useNewTemplateSystem) {
        try {
          const parsedConfig = yaml.load(finalConfig) as any
          const validationResult = validateClashConfig(parsedConfig)

          if (!validationResult.valid) {
            // 有错误级别的问题，阻止保存
            const errorMessage = formatValidationIssues(validationResult.issues)
            toast.error('配置校验失败', {
              description: errorMessage,
              duration: 10000,
            })
            console.error('Clash配置校验失败:', validationResult.issues)
            return
          }

          // 如果有自动修复的内容，使用修复后的配置
          if (validationResult.fixedConfig) {
            finalConfig = yaml.dump(validationResult.fixedConfig, {
              indent: 2,
              lineWidth: -1,
              noRefs: true,
            })

            // 显示修复提示
            const warningIssues = validationResult.issues.filter(
              (i) => i.level === 'warning'
            )
            if (warningIssues.length > 0) {
              toast.warning('配置已自动修复', {
                description: formatValidationIssues(warningIssues),
                duration: 8000,
              })
            }
          }
        } catch (error) {
          console.error('配置校验异常:', error)
          toast.error(
            '配置校验时发生错误: ' +
              (error instanceof Error ? error.message : '未知错误')
          )
          return
        }
      } else {
        console.log('使用旧模板系统，跳过配置校验')
      }

      setClashConfig(finalConfig)
      setHasUncommittedYamlDraft(false)
      setHasManuallyGrouped(false) // 加载模板后重置手动分组状态
      toast.success(`成功加载模板并插入 ${proxies.length} 个节点`)
      scrollToOutput()
    } catch (error: any) {
      console.error('Load template error:', error)
      toast.error(error.response?.data?.error || '加载模板失败')
    } finally {
      setLoading(false)
    }
  }

  const handleGenerate = async () => {
    setInlineValidationMessage(null)
    if (selectedNodeIds.size === 0) {
      setInlineValidationMessage('请先在步骤 1 选择至少一个节点')
      return
    }

    setLoading(true)
    try {
      // 获取选中的节点并转换为ProxyConfig（使用排序后的节点列表）
      const selectedNodes = sortedEnabledNodes.filter((n) =>
        selectedNodeIds.has(n.id)
      )
      const proxies: ProxyConfig[] = selectedNodes
        .map((node) => {
          try {
            return JSON.parse(node.clash_config) as ProxyConfig
          } catch (e) {
            console.error(
              'Failed to parse clash config for node:',
              node.node_name,
              e
            )
            return null
          }
        })
        .filter((p): p is ProxyConfig => p !== null)

      if (proxies.length === 0) {
        setInlineValidationMessage('所选节点中未能解析到任何有效配置')
        return
      }

      // Validate custom rules
      const validCustomRules = customRules.filter(
        (rule) => rule.name.trim() !== ''
      )

      // Build Clash config using new builder with dynamic categories
      const clashBuilder = new ClashConfigBuilder(
        proxies,
        selectedCategories,
        validCustomRules,
        proxyGroupCategories
      )
      let generatedConfig = clashBuilder.build()

      // 应用自定义规则
      let addedProxyGroups: string[] = []
      try {
        const applyRulesResponse = await api.post(
          '/api/admin/apply-custom-rules',
          {
            yaml_content: generatedConfig,
          }
        )
        generatedConfig = applyRulesResponse.data.yaml_content
        addedProxyGroups = applyRulesResponse.data.added_proxy_groups || []
      } catch (error) {
        console.error('Apply custom rules error:', error)
        // 应用规则失败不影响主流程，继续使用原配置
      }

      // 校验配置有效性
      try {
        const parsedConfig = yaml.load(generatedConfig) as any
        const validationResult = validateClashConfig(parsedConfig)

        if (!validationResult.valid) {
          // 有错误级别的问题，阻止保存
          const errorMessage = formatValidationIssues(validationResult.issues)
          toast.error('配置校验失败', {
            description: errorMessage,
            duration: 10000,
          })
          console.error('Clash配置校验失败:', validationResult.issues)
          return
        }

        // 如果有自动修复的内容，使用修复后的配置
        if (validationResult.fixedConfig) {
          generatedConfig = yaml.dump(validationResult.fixedConfig, {
            indent: 2,
            lineWidth: -1,
            noRefs: true,
          })

          // 显示修复提示
          const warningIssues = validationResult.issues.filter(
            (i) => i.level === 'warning'
          )
          if (warningIssues.length > 0) {
            toast.warning('配置已自动修复', {
              description: formatValidationIssues(warningIssues),
              duration: 8000,
            })
          }
        }
      } catch (error) {
        console.error('配置校验异常:', error)
        toast.error(
          '配置校验时发生错误: ' +
            (error instanceof Error ? error.message : '未知错误')
        )
        return
      }

      setClashConfig(generatedConfig)
      setHasUncommittedYamlDraft(false)
      setHasManuallyGrouped(true) // 自定义规则模式生成后自动标记为已分组

      // 显示生成成功通知，如果有新增代理组则包含提示
      if (addedProxyGroups.length > 0) {
        toast.success(
          `Clash 配置生成成功！已应用自定义规则，新增了以下代理组：${addedProxyGroups.join('、')}，默认节点：🚀 节点选择、DIRECT`,
          { duration: 8000 }
        )
      } else {
        toast.success(`Clash 配置生成成功（已包含 ${proxies.length} 个节点）`)
      }
      scrollToOutput()
    } catch (error) {
      console.error('Generation error:', error)
      toast.error('生成订阅链接失败')
    } finally {
      setLoading(false)
    }
  }

  const handleClear = () => {
    setSelectedNodeIds(new Set())
    setNodeSearchQuery('')
    setSelectedProtocols(new Set())
    setSelectedTags(new Set())
    setSelectedCategories([])
    setCustomRules([])
    setClashConfig('')
    setHasUncommittedYamlDraft(false)
    setInlineValidationMessage(null)
  }

  // 保存订阅 mutation
  const saveSubscribeMutation = useMutation({
    mutationFn: async (data: {
      name: string
      filename: string
      description: string
      content: string
      template_filename?: string
      selected_tags?: string[]
      all_nodes?: boolean
      traffic_limit?: number | null
      stats_server_ids?: string
    }) => {
      const endpoint = data.all_nodes
        ? 'create-aggregate'
        : 'create-from-config'
      const response = await api.post(
        `/api/admin/subscribe-files/${endpoint}`,
        data
      )
      return response.data
    },
    onSuccess: () => {
      toast.success(
        isPermanentSubscribe
          ? '永久订阅创建成功！节点增删后更新订阅即可同步'
          : '订阅保存成功！'
      )
      toast.info('请前往"订阅管理"页面查看')
      setSaveDialogOpen(false)
      setSubscribeName('')
      setSubscribeFilename('')
      setSubscribeDescription('')
      queryClient.invalidateQueries({
        queryKey: SUBSCRIPTION_QUERY_KEYS.subscribeFiles,
      })
      queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
    },
    onError: (error: any) => {
      const message = error.response?.data?.error || '保存订阅失败'
      toast.error(message)
    },
  })

  const handleOpenSaveDialog = () => {
    setInlineValidationMessage(null)
    const latestConfig = flushClashConfigDraft()
    if (!latestConfig) {
      setInlineValidationMessage('请先生成或加载配置后再保存订阅')
      return
    }
    // V1 模式（旧模板系统）必须先手动分组
    if (ruleMode === 'template' && !hasManuallyGrouped && isV1Mode) {
      setInlineValidationMessage('V1 模板模式保存前请先执行手动分组')
      return
    }
    setSubscribeNameError('')
    setIsPermanentSubscribe(false)
    setSaveDialogOpen(true)
  }

  const handleSaveSubscribe = () => {
    if (!subscribeName.trim()) {
      setSubscribeNameError('请输入订阅名称')
      return
    }
    setSubscribeNameError('')

    const latestConfig = isPermanentSubscribe ? '' : flushClashConfigDraft()

    const data: {
      name: string
      filename: string
      description: string
      content: string
      template_filename?: string
      selected_tags?: string[]
      all_nodes?: boolean
      traffic_limit?: number | null
      stats_server_ids?: string
    } = {
      name: subscribeName.trim(),
      filename: subscribeFilename.trim(),
      description: subscribeDescription.trim(),
      content: latestConfig,
    }

    // V3 模式下传递模板和标签信息
    if (!isPermanentSubscribe && isV3Mode && selectedV3Template) {
      data.template_filename = selectedV3Template
      data.selected_tags =
        selectedV3Tags.length > 0 ? selectedV3Tags : undefined
    }

    if (isPermanentSubscribe) {
      data.all_nodes = true
    }

    // 流量配置
    if (trafficLimit) {
      data.traffic_limit = parseFloat(trafficLimit)
    }
    if (statsServerIds.length > 0) {
      data.stats_server_ids = statsServerIds.join(',')
    }

    saveSubscribeMutation.mutate(data)
  }

  // 手动分组功能
  const handleOpenGroupDialog = () => {
    setInlineValidationMessage(null)
    const latestConfig = flushClashConfigDraft()
    if (!latestConfig) {
      setInlineValidationMessage('请先生成或加载配置后再执行手动分组')
      return
    }

    try {
      // 解析当前的 Clash 配置
      const parsedConfig = yaml.load(preprocessYaml(latestConfig)) as any

      if (!parsedConfig['proxy-groups']) {
        toast.error('配置中没有找到代理组')
        return
      }

      // 获取所有代理组，确保每个组都有 proxies 数组
      const groups = (parsedConfig['proxy-groups'] as any[]).map((group) => ({
        ...group,
        proxies: group.proxies || [],
        dialerProxyGroup: group['dialer-proxy-group'] || undefined,
      })) as ProxyGroup[]

      // 获取用户选中的节点，添加默认的特殊节点（使用排序后的节点列表）
      const selectedNodes = sortedEnabledNodes.filter((n) =>
        selectedNodeIds.has(n.id)
      )
      const nodeNames = selectedNodes.map((n) => n.node_name)
      const specialNodes = ['♻️ 自动选择', '🚀 节点选择', 'DIRECT', 'REJECT']
      const availableNodes = [...specialNodes, ...nodeNames]

      setProxyGroups(groups)
      setAllProxies(availableNodes)
      setGroupDialogOpen(true)
    } catch (error) {
      console.error('解析配置失败:', error)
      toast.error('解析配置失败，请检查配置格式')
    }
  }

  const handleApplyGrouping = async () => {
    try {
      // 解析当前配置（确保已应用任何未提交 YAML 草稿）
      const latestConfig = flushClashConfigDraft()
      const parsedConfig = yaml.load(preprocessYaml(latestConfig)) as any

      // 获取所有 MMW 模式代理集合的名称（用于后续检查）
      const allMmwProviderNames = proxyProviderConfigs
        .filter((c) => c.process_mode === 'mmw')
        .map((c) => c.name)

      // 收集所有被使用的 provider 名称
      const usedProviders = new Set<string>()
      proxyGroups.forEach((group) => {
        // 从 use 属性收集（客户端模式）
        if (group.use) {
          group.use.forEach((provider) => usedProviders.add(provider))
        }
        // 从 proxies 属性收集 MMW 代理集合的引用（MMW 模式下代理集合名称作为代理组名称出现在 proxies 中）
        if (group.proxies) {
          group.proxies.forEach((proxy) => {
            if (proxy && allMmwProviderNames.includes(proxy)) {
              usedProviders.add(proxy)
            }
          })
        }
      })

      // 筛选 MMW 模式和非 MMW 模式的代理集合
      const mmwProviders = proxyProviderConfigs.filter(
        (c) => usedProviders.has(c.name) && c.process_mode === 'mmw'
      )
      const nonMmwProviders = proxyProviderConfigs.filter(
        (c) => usedProviders.has(c.name) && c.process_mode !== 'mmw'
      )

      // 找出不再被使用的 MMW 代理集合（需要清理其自动创建的代理组和节点）
      // allMmwProviderNames 已在函数开头定义
      const unusedMmwProviders = allMmwProviderNames.filter(
        (name) => !usedProviders.has(name)
      )

      // 获取 MMW 节点数据
      const mmwNodesMap: Record<string, { nodes: any[]; prefix: string }> = {}
      for (const config of mmwProviders) {
        try {
          const resp = await api.get(
            `/api/user/proxy-provider-nodes?id=${config.id}`
          )
          if (resp.data && resp.data.nodes) {
            mmwNodesMap[config.name] = resp.data
          }
        } catch (err) {
          console.error(`获取代理集合 ${config.name} 节点失败:`, err)
        }
      }

      // 1. 更新使用代理集合的代理组
      // 对于 MMW 模式：添加代理组名称到 proxies（而不是节点名称），移除 use 引用
      // 对于非 MMW 模式：保留 use 字段
      parsedConfig['proxy-groups'] = proxyGroups.map((group) => {
        const groupConfig: any = {
          ...group,
          proxies: group.proxies.filter((p): p is string => p !== undefined),
        }

        if (group.use && group.use.length > 0) {
          const newUse: string[] = []
          const mmwGroupNames: string[] = []

          group.use.forEach((providerName) => {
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
            groupConfig.proxies = [...groupConfig.proxies, ...mmwGroupNames]
          }

          // 只保留非 MMW 的 use 引用
          if (newUse.length > 0) {
            groupConfig.use = newUse
          } else {
            delete groupConfig.use
          }
        }

        // 保存中转代理组配置
        if (group.dialerProxyGroup) {
          groupConfig['dialer-proxy-group'] = group.dialerProxyGroup
        }
        delete groupConfig.dialerProxyGroup

        return groupConfig
      })

      // 2. 为每个 MMW 代理集合创建或更新对应的代理组（与获取订阅逻辑一致）
      const mmwGroupsToAdd: any[] = []
      for (const [providerName, data] of Object.entries(mmwNodesMap)) {
        const nodeNames = data.nodes.map((node: any) => data.prefix + node.name)

        // 检查是否已存在同名代理组（可能是用户手动创建的）
        const existingGroupIndex = parsedConfig['proxy-groups']?.findIndex(
          (g: any) => g.name === providerName
        )

        if (existingGroupIndex >= 0) {
          // 更新已存在的代理组的 proxies
          parsedConfig['proxy-groups'][existingGroupIndex].proxies = nodeNames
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
        parsedConfig['proxy-groups'] = [
          ...parsedConfig['proxy-groups'],
          ...mmwGroupsToAdd,
        ]
      }

      // 4. 清理不再使用的 MMW 代理集合的自动创建代理组
      if (unusedMmwProviders.length > 0 && parsedConfig['proxy-groups']) {
        // 删除自动创建的代理组（名称与代理集合相同的代理组）
        parsedConfig['proxy-groups'] = parsedConfig['proxy-groups'].filter(
          (group: any) => {
            if (unusedMmwProviders.includes(group.name)) {
              console.log(`[MMW清理] 删除不再使用的代理组: ${group.name}`)
              return false
            }
            return true
          }
        )
      }

      // 添加 MMW 节点到 proxies
      if (!parsedConfig.proxies) {
        parsedConfig.proxies = []
      }
      for (const [, data] of Object.entries(mmwNodesMap)) {
        data.nodes.forEach((node: any) => {
          const prefixedNode = { ...node, name: data.prefix + node.name }
          // 检查是否已存在同名节点，避免重复添加
          const existingIndex = parsedConfig.proxies.findIndex(
            (p: any) => p.name === prefixedNode.name
          )
          if (existingIndex >= 0) {
            parsedConfig.proxies[existingIndex] =
              reorderProxyFields(prefixedNode)
          } else {
            parsedConfig.proxies.push(reorderProxyFields(prefixedNode))
          }
        })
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
          parsedConfig['proxy-providers'] = providers
        }
      }

      // 收集所有代理组中使用的节点名称（包括 MMW 节点）
      const usedNodeNames = new Set<string>()
      const groupNames = new Set(
        parsedConfig['proxy-groups'].map((g: any) => g.name)
      )
      parsedConfig['proxy-groups'].forEach((group: any) => {
        if (group.proxies && Array.isArray(group.proxies)) {
          group.proxies.forEach((proxy: string) => {
            // 只添加实际节点（不是特殊节点，也不是其他代理组）
            if (
              ![
                'DIRECT',
                'REJECT',
                'REJECT-DROP',
                'PROXY',
                'no-resolve',
                '♻️ 自动选择',
                '🚀 节点选择',
              ].includes(proxy) &&
              !groupNames.has(proxy)
            ) {
              usedNodeNames.add(proxy)
            }
          })
        }
      })

      // 过滤 proxies，只保留被使用的节点
      if (parsedConfig.proxies && Array.isArray(parsedConfig.proxies)) {
        const originalCount = parsedConfig.proxies.length
        parsedConfig.proxies = parsedConfig.proxies.filter((proxy: any) =>
          usedNodeNames.has(proxy.name)
        )
        const removedCount = originalCount - parsedConfig.proxies.length
        if (removedCount > 0) {
          console.log(
            `[handleApplyGrouping] 已删除 ${removedCount} 个未使用的节点`
          )
        }
      }

      // 处理链式代理：根据代理组的 dialerProxyGroup 配置添加 dialer-proxy
      if (parsedConfig.proxies && Array.isArray(parsedConfig.proxies)) {
        const nodeProtocolMap = new Map<string, string>()
        const nodeIDToName = new Map<number, string>()
        const nodeNameToChainID = new Map<string, number | null | undefined>()
        savedNodes.forEach((node) => {
          nodeProtocolMap.set(node.node_name, node.protocol)
          nodeIDToName.set(node.id, node.node_name)
          nodeNameToChainID.set(node.node_name, node.chain_proxy_node_id)
        })

        // 先清除所有非链式节点的旧 dialer-proxy，防止残留
        parsedConfig.proxies.forEach((proxy: any) => {
          const protocol = nodeProtocolMap.get(proxy.name)
          if (!protocol || !protocol.includes('⇋')) {
            delete proxy['dialer-proxy']
          }
        })

        // 为有 chain_proxy_node_id 的链式代理节点注入 dialer-proxy
        parsedConfig.proxies.forEach((proxy: any) => {
          const chainID = nodeNameToChainID.get(proxy.name)
          if (chainID) {
            const targetName = nodeIDToName.get(chainID)
            if (targetName) {
              proxy['dialer-proxy'] = targetName
            }
          }
        })

        // 根据当前代理组配置重新设置 dialer-proxy
        for (const group of proxyGroups) {
          if (!group.dialerProxyGroup) continue
          if (!proxyGroups.some((g) => g.name === group.dialerProxyGroup))
            continue

          const nodeNames = new Set(
            group.proxies.filter((p): p is string => p !== undefined)
          )
          parsedConfig.proxies = parsedConfig.proxies.map((proxy: any) => {
            if (nodeNames.has(proxy.name)) {
              const protocol = nodeProtocolMap.get(proxy.name)
              if (protocol && protocol.includes('⇋')) return proxy
              return { ...proxy, 'dialer-proxy': group.dialerProxyGroup }
            }
            return proxy
          })
        }
      }

      // 重新排序 proxies 字段
      if (parsedConfig.proxies && Array.isArray(parsedConfig.proxies)) {
        parsedConfig.proxies = parsedConfig.proxies.map((proxy: any) =>
          reorderProxyFields(proxy)
        )
      }

      // 确保 short-id 字段始终作为字符串
      const processedConfig = ensureShortIdAsString(parsedConfig)

      // 转换回 YAML
      let newConfig = yaml.dump(processedConfig, YAML_DUMP_OPTIONS)

      // 修复 short-id 空值显示
      newConfig = fixShortIdInYaml(newConfig)

      // 验证 rules 中引用的节点是否都存在
      const validationResult = validateRulesNodes(parsedConfig, {
        entryFormat: 'rule',
        onInvalidRule: (rule, index) => {
          toast(
            `[validateRulesNodes] 规则 ${index} 不是字符串或对象格式:`,
            rule as Parameters<typeof toast>[1]
          )
        },
        onMissingNode: (nodeName) => {
          toast(`[validateRulesNodes] 发现缺失节点: "${nodeName}"`)
        },
      })

      if (validationResult.missingNodes.length > 0) {
        // 有缺失的节点，显示替换对话框
        setMissingNodes(validationResult.missingNodes)
        setPendingConfigAfterGrouping(newConfig)
        setMissingNodesDialogOpen(true)
      } else {
        // 没有缺失节点，直接应用
        setClashConfig(newConfig)
        setGroupDialogOpen(false)
        setHasManuallyGrouped(true)
        toast.success('分组已应用到配置')
      }
    } catch (error) {
      console.error('应用分组失败:', error)
      toast.error('应用分组失败，请检查配置')
    }
  }

  // 应用缺失节点替换
  const handleApplyReplacement = () => {
    try {
      const parsedConfig = yaml.load(
        preprocessYaml(pendingConfigAfterGrouping)
      ) as any

      // 替换 rules 中缺失的节点
      parsedConfig.rules = replaceMissingRuleNodes(
        parsedConfig,
        replacementChoice
      )

      // 重新排序 proxies 字段
      if (parsedConfig.proxies && Array.isArray(parsedConfig.proxies)) {
        parsedConfig.proxies = parsedConfig.proxies.map((proxy: any) =>
          reorderProxyFields(proxy)
        )
      }

      // 确保 short-id 字段始终作为字符串
      const processedConfigFinal = ensureShortIdAsString(parsedConfig)

      // 转换回 YAML
      let finalConfig = yaml.dump(processedConfigFinal, YAML_DUMP_OPTIONS)

      // 修复 short-id 空值显示
      finalConfig = fixShortIdInYaml(finalConfig)

      setClashConfig(finalConfig)
      setGroupDialogOpen(false)
      setMissingNodesDialogOpen(false)
      setHasManuallyGrouped(true)
      setPendingConfigAfterGrouping('')
      setMissingNodes([])
      toast.success(`已将缺失节点替换为 ${replacementChoice}`)
    } catch (error) {
      console.error('应用替换失败:', error)
      toast.error('应用替换失败，请检查配置')
    }
  }

  // 配置链式代理
  const handleConfigureChainProxy = () => {
    // 检查是否已存在这两个代理组
    const hasLandingNode = proxyGroups.some((g) => g.name === '🌄 落地节点')
    const hasRelayNode = proxyGroups.some((g) => g.name === '🌠 中转节点')

    const nodeIDToName = new Map<number, string>()
    sortedEnabledNodes.forEach((node) =>
      nodeIDToName.set(node.id, node.node_name)
    )

    const landingNodeNames = new Set<string>()
    const relayNodeNames = new Set<string>()

    sortedEnabledNodes.forEach((node) => {
      if (node.chain_proxy_node_id) {
        landingNodeNames.add(node.node_name)
        const relayName = nodeIDToName.get(node.chain_proxy_node_id)
        if (relayName) relayNodeNames.add(relayName)
      }
    })

    const newGroups: ProxyGroup[] = []

    if (!hasLandingNode) {
      newGroups.push({
        name: '🌄 落地节点',
        type: 'select',
        proxies: Array.from(landingNodeNames),
        dialerProxyGroup: '🌠 中转节点',
      })
    }

    if (!hasRelayNode) {
      newGroups.push({
        name: '🌠 中转节点',
        type: 'select',
        proxies: Array.from(relayNodeNames),
      })
    }

    if (newGroups.length > 0) {
      setProxyGroups((groups) => {
        const updatedGroups = [...newGroups, ...groups]

        // 如果添加了落地节点，将其添加到"🚀 节点选择"组的第一位
        if (newGroups.some((g) => g.name === '🌄 落地节点')) {
          return updatedGroups.map((group) => {
            if (group.name === '🚀 节点选择') {
              // 过滤掉已存在的"🌄 落地节点"（如果有的话）
              const filteredProxies = (group.proxies || []).filter(
                (p) => p !== '🌄 落地节点'
              )
              // 将"🌄 落地节点"添加到第一位
              return {
                ...group,
                proxies: ['🌄 落地节点', ...filteredProxies],
              }
            }
            return group
          })
        }

        return updatedGroups
      })
      toast.success(`已添加 ${newGroups.map((g) => g.name).join('、')}`)
    } else {
      toast.info('链式代理节点已存在')
    }
  }

  // 生成单个代理组的 YAML 字符串
  const generateProxyGroupYaml = (
    group: {
      name: string
      type: string
      url?: string
      interval?: number
      tolerance?: number
      proxies: string[]
    },
    indent: string = '  '
  ): string => {
    const lines: string[] = []
    lines.push(`${indent}- name: ${group.name}`)
    lines.push(`${indent}  type: ${group.type}`)
    if (group.url) {
      lines.push(`${indent}  url: ${group.url}`)
    }
    if (group.interval !== undefined) {
      lines.push(`${indent}  interval: ${group.interval}`)
    }
    if (group.tolerance !== undefined) {
      lines.push(`${indent}  tolerance: ${group.tolerance}`)
    }
    lines.push(`${indent}  proxies:`)
    for (const proxy of group.proxies) {
      lines.push(`${indent}    - ${proxy}`)
    }
    return lines.join('\n')
  }

  // 在指定代理组后插入节点（字符串操作）
  const insertProxiesIntoGroup = (
    yamlStr: string,
    groupName: string,
    newProxies: string[]
  ): string => {
    if (newProxies.length === 0) return yamlStr

    const lines = yamlStr.split('\n')
    const result: string[] = []
    let inTargetGroup = false
    let inProxiesSection = false
    let groupIndent = ''
    let proxiesInserted = false

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]

      // 检测代理组开始 "  - name: xxx"
      const groupMatch = line.match(/^(\s*)- name:\s*(.+)$/)
      if (groupMatch) {
        // 如果之前在目标组的 proxies 部分，现在遇到新组了，说明需要在这里插入
        if (inTargetGroup && inProxiesSection && !proxiesInserted) {
          for (const proxy of newProxies) {
            result.push(`${groupIndent}    - ${proxy}`)
          }
          proxiesInserted = true
        }

        inTargetGroup = groupMatch[2].trim() === groupName
        groupIndent = groupMatch[1]
        inProxiesSection = false
      }

      // 检测 proxies: 开始
      if (inTargetGroup && line.match(/^\s+proxies:\s*$/)) {
        inProxiesSection = true
        result.push(line)
        continue
      }

      // 在 proxies 部分检测是否到了末尾（遇到非 "    - xxx" 格式的行）
      if (inTargetGroup && inProxiesSection && !proxiesInserted) {
        const proxyItemMatch = line.match(/^(\s+)-\s+(.+)$/)
        if (
          !proxyItemMatch ||
          proxyItemMatch[1].length <= groupIndent.length + 2
        ) {
          // 不是 proxy 项，在这里插入新节点
          for (const proxy of newProxies) {
            result.push(`${groupIndent}    - ${proxy}`)
          }
          proxiesInserted = true
          inTargetGroup = false
          inProxiesSection = false
        }
      }

      result.push(line)
    }

    // 如果到文件末尾还没插入（目标组在最后）
    if (inTargetGroup && inProxiesSection && !proxiesInserted) {
      for (const proxy of newProxies) {
        result.push(`${groupIndent}    - ${proxy}`)
      }
    }

    return result.join('\n')
  }

  // 在指定代理组后插入新代理组（字符串操作）
  const insertNewGroupsAfter = (
    yamlStr: string,
    afterGroupName: string,
    newGroupsYaml: string
  ): string => {
    const lines = yamlStr.split('\n')
    const result: string[] = []
    let foundGroup = false
    let insertPosition = -1

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      result.push(line)

      // 检测代理组开始 "  - name: xxx"
      const groupMatch = line.match(/^(\s*)- name:\s*(.+)$/)
      if (groupMatch) {
        if (foundGroup && insertPosition === -1) {
          // 找到了下一个组，在这之前插入
          insertPosition = result.length - 1
        }
        if (groupMatch[2].trim() === afterGroupName) {
          foundGroup = true
        }
      }
    }

    if (foundGroup && insertPosition === -1) {
      // 目标组是最后一个，在文件末尾插入（在 proxy-groups 部分结束前）
      // 找到 rules: 或其他顶级 key 的位置
      for (let i = result.length - 1; i >= 0; i--) {
        if (result[i].match(/^[a-zA-Z]/) && !result[i].startsWith(' ')) {
          insertPosition = i
          break
        }
      }
      if (insertPosition === -1) {
        insertPosition = result.length
      }
    }

    if (insertPosition !== -1) {
      result.splice(insertPosition, 0, newGroupsYaml)
    }

    return result.join('\n')
  }

  // 自动按地区分组（保留原始格式）
  const handleAutoGroupByRegion = () => {
    setInlineValidationMessage(null)
    const latestConfig = flushClashConfigDraft()
    if (!latestConfig) {
      setInlineValidationMessage('请先生成或加载配置后再执行地域分组')
      return
    }

    try {
      // 用 yaml.load 只是为了获取结构信息，不用于输出
      const parsedConfig = yaml.load(preprocessYaml(latestConfig)) as any
      const groups = parsedConfig['proxy-groups'] as any[]

      if (!groups || groups.length === 0) {
        toast.error('配置中没有找到代理组')
        return
      }

      // 获取选中的节点名称（使用排序后的节点列表）
      const selectedNodes = sortedEnabledNodes.filter((n) =>
        selectedNodeIds.has(n.id)
      )
      const nodeNames = selectedNodes.map((n) => n.node_name)

      // 按地区分类节点
      const regionNodes: Record<string, string[]> = {}
      const otherNodes: string[] = []

      for (const nodeName of nodeNames) {
        const regionInfo = extractRegionFromNodeName(nodeName)
        if (regionInfo) {
          const groupName = findRegionGroupName(regionInfo.countryCode)
          if (groupName) {
            if (!regionNodes[groupName]) regionNodes[groupName] = []
            regionNodes[groupName].push(nodeName)
          } else {
            otherNodes.push(nodeName)
          }
        } else {
          otherNodes.push(nodeName)
        }
      }

      // 获取现有代理组名称和节点
      const existingGroupNames = new Set(groups.map((g) => g.name))

      // 获取"自动选择"组中已有的节点
      const autoSelectGroup = groups.find((g) => g.name === '♻️ 自动选择')
      const existingAutoSelectNodes = new Set(autoSelectGroup?.proxies || [])

      let newConfig = latestConfig

      // 1. 为已存在的地区代理组添加节点
      for (const [groupName, nodes] of Object.entries(regionNodes)) {
        if (existingGroupNames.has(groupName)) {
          // 获取该组已有的节点，只添加不存在的
          const existingGroup = groups.find((g) => g.name === groupName)
          const existingNodes = new Set(existingGroup?.proxies || [])
          const newNodes = nodes.filter((n) => !existingNodes.has(n))
          if (newNodes.length > 0) {
            newConfig = insertProxiesIntoGroup(newConfig, groupName, newNodes)
          }
        }
      }

      // 为"其他地区"组添加节点（如果存在）
      if (existingGroupNames.has('🌐 其他地区')) {
        const existingGroup = groups.find((g) => g.name === '🌐 其他地区')
        const existingNodes = new Set(existingGroup?.proxies || [])
        const newNodes = otherNodes.filter((n) => !existingNodes.has(n))
        if (newNodes.length > 0) {
          newConfig = insertProxiesIntoGroup(newConfig, '🌐 其他地区', newNodes)
        }
      }

      // 为"自动选择"组添加节点（只添加不存在的）
      if (existingGroupNames.has('♻️ 自动选择')) {
        const newNodes = nodeNames.filter(
          (n) => !existingAutoSelectNodes.has(n)
        )
        if (newNodes.length > 0) {
          newConfig = insertProxiesIntoGroup(newConfig, '♻️ 自动选择', newNodes)
        }
      }

      // 2. 创建缺失的地区代理组
      const newGroups: {
        name: string
        type: string
        url: string
        interval: number
        tolerance: number
        proxies: string[]
      }[] = []
      const createdGroupNames: string[] = []

      for (const [groupName, nodes] of Object.entries(regionNodes)) {
        if (!existingGroupNames.has(groupName) && nodes.length > 0) {
          newGroups.push({
            name: groupName,
            type: 'url-test',
            url: 'https://www.gstatic.com/generate_204',
            interval: 300,
            tolerance: 50,
            proxies: nodes,
          })
          createdGroupNames.push(groupName)
        }
      }

      // 如果有其他地区节点且不存在"其他地区"组，则创建
      if (otherNodes.length > 0 && !existingGroupNames.has('🌐 其他地区')) {
        newGroups.push({
          name: '🌐 其他地区',
          type: 'url-test',
          url: 'https://www.gstatic.com/generate_204',
          interval: 300,
          tolerance: 50,
          proxies: otherNodes,
        })
        createdGroupNames.push('🌐 其他地区')
      }

      // 插入新代理组
      if (newGroups.length > 0) {
        // 找到插入位置（在"自动选择"或"节点选择"之后）
        let insertAfterGroup = '♻️ 自动选择'
        if (!existingGroupNames.has(insertAfterGroup)) {
          insertAfterGroup = '🚀 节点选择'
        }
        if (!existingGroupNames.has(insertAfterGroup) && groups.length > 0) {
          insertAfterGroup = groups[0].name
        }

        const newGroupsYaml = newGroups
          .map((g) => generateProxyGroupYaml(g))
          .join('\n')
        newConfig = insertNewGroupsAfter(
          newConfig,
          insertAfterGroup,
          newGroupsYaml
        )
      }

      // 3. 把新创建的地区代理组添加到"🚀 节点选择"的 proxies 中
      if (
        createdGroupNames.length > 0 &&
        existingGroupNames.has('🚀 节点选择')
      ) {
        // 检查"节点选择"组中已有的 proxies，只添加不存在的
        const nodeSelectGroup = groups.find((g) => g.name === '🚀 节点选择')
        const existingNodeSelectProxies = new Set(
          nodeSelectGroup?.proxies || []
        )
        const newGroupsToAdd = createdGroupNames.filter(
          (name) => !existingNodeSelectProxies.has(name)
        )
        if (newGroupsToAdd.length > 0) {
          newConfig = insertProxiesIntoGroup(
            newConfig,
            '🚀 节点选择',
            newGroupsToAdd
          )
        }
      }

      setClashConfig(newConfig)
      setHasManuallyGrouped(true)

      // 统计分组结果
      const stats = Object.entries(regionNodes)
        .filter(([, nodes]) => nodes.length > 0)
        .map(([name, nodes]) => `${name}: ${nodes.length}`)
      if (otherNodes.length > 0) {
        stats.push(`🌐 其他地区: ${otherNodes.length}`)
      }

      // 显示结果
      if (createdGroupNames.length > 0) {
        toast.success(
          `自动分组完成，新建代理组：${createdGroupNames.join('、')}`
        )
      } else {
        toast.success(`自动分组完成：${stats.join('、')}`)
      }
    } catch (error) {
      console.error('自动分组失败:', error)
      toast.error('自动分组失败')
    }
  }

  // 删除节点
  const handleRemoveProxy = (groupName: string, proxyIndex: number) => {
    setProxyGroups((groups) =>
      groups.map((group) => {
        if (group.name === groupName) {
          return {
            ...group,
            proxies: group.proxies.filter((_, idx) => idx !== proxyIndex),
          }
        }
        return group
      })
    )
  }

  // 删除整个代理组
  const handleRemoveGroup = (groupName: string) => {
    setProxyGroups((groups) => removeProxyGroup(groups, groupName))
  }

  // 处理代理组改名
  const handleRenameGroup = (oldName: string, newName: string) => {
    setProxyGroups((groups) => renameProxyGroup(groups, oldName, newName))

    // 同时更新待处理的配置（如果存在）
    if (pendingConfigAfterGrouping) {
      try {
        const parsedConfig = yaml.load(
          preprocessYaml(pendingConfigAfterGrouping)
        ) as any
        if (parsedConfig && parsedConfig['proxy-groups']) {
          // 更新 proxy-groups 中的组名
          parsedConfig['proxy-groups'] = renameProxyGroup(
            parsedConfig['proxy-groups'],
            oldName,
            newName
          )
        }

        // 更新 rules 中的代理组引用
        if (
          parsedConfig &&
          parsedConfig['rules'] &&
          Array.isArray(parsedConfig['rules'])
        ) {
          parsedConfig['rules'] = renameRuleTargets(
            parsedConfig['rules'],
            oldName,
            newName
          )
        }

        // 确保 short-id 字段始终作为字符串
        const processedParsedConfig = ensureShortIdAsString(parsedConfig)

        // 转换回YAML并更新待处理配置
        let newConfig = yaml.dump(processedParsedConfig, YAML_DUMP_OPTIONS)

        // 修复 short-id 空值显示
        newConfig = fixShortIdInYaml(newConfig)

        setPendingConfigAfterGrouping(newConfig)
      } catch (error) {
        console.error('更新待处理配置中的代理组引用失败:', error)
      }
    }

    // 更新当前显示的配置（如果存在）
    if (clashConfig) {
      try {
        const parsedConfig = yaml.load(preprocessYaml(clashConfig)) as any
        if (parsedConfig && parsedConfig['proxy-groups']) {
          // 更新 proxy-groups 中的组名
          parsedConfig['proxy-groups'] = renameProxyGroup(
            parsedConfig['proxy-groups'],
            oldName,
            newName
          )
        }

        // 更新 rules 中的代理组引用
        if (
          parsedConfig &&
          parsedConfig['rules'] &&
          Array.isArray(parsedConfig['rules'])
        ) {
          parsedConfig['rules'] = renameRuleTargets(
            parsedConfig['rules'],
            oldName,
            newName
          )
        }

        // 确保 short-id 字段始终作为字符串
        const processedCurrentConfig = ensureShortIdAsString(parsedConfig)

        // 转换回YAML并更新当前配置
        let newConfig = yaml.dump(processedCurrentConfig, YAML_DUMP_OPTIONS)

        // 修复 short-id 空值显示
        newConfig = fixShortIdInYaml(newConfig)

        setClashConfig(newConfig)
      } catch (error) {
        console.error('更新当前配置中的代理组引用失败:', error)
      }
    }
  }

  // 处理手动分组对话框关闭
  const handleGroupDialogOpenChange = (open: boolean) => {
    if (!open) {
      // 先关闭对话框
      setGroupDialogOpen(false)

      // 延迟重置数据，避免用户看到复位动画
      setTimeout(() => {
        setProxyGroups([])
        setAllProxies([])
      }, 200)
    } else {
      setGroupDialogOpen(open)
    }
  }

  // 派生状态：步骤完成度与就绪检查
  const needsNodeSelection = !(ruleMode === 'template' && isV3Mode)
  const isStep1Complete = needsNodeSelection ? selectedNodeIds.size > 0 : true
  const isTemplateReady =
    ruleMode === 'custom'
      ? true
      : isV3Mode
        ? Boolean(selectedV3Template)
        : Boolean(selectedTemplateUrl)
  const canGenerateOrLoad = isStep1Complete && isTemplateReady
  const needsV1ManualGrouping =
    Boolean(clashConfig) &&
    ruleMode === 'template' &&
    isV1Mode &&
    !hasManuallyGrouped
  const canSaveSubscription = Boolean(clashConfig) && !needsV1ManualGrouping

  const hasActiveNodeFilters =
    nodeSearchQuery.trim().length > 0 ||
    selectedProtocols.size > 0 ||
    selectedTags.size > 0

  const allFilteredSelected =
    filteredNodes.length > 0 &&
    filteredNodes.every((n) => selectedNodeIds.has(n.id))

  const selectedNodesSummary = useMemo(() => {
    if (!needsNodeSelection) {
      return selectedV3Tags.length > 0
        ? `按标签：${selectedV3Tags.join('、')}`
        : '全部已启用节点'
    }
    if (selectedNodeIds.size === 0) {
      return '0 个'
    }
    const selectedNodes = sortedEnabledNodes.filter((n) =>
      selectedNodeIds.has(n.id)
    )
    const protoSummary = Array.from(
      new Set(selectedNodes.map((n) => n.protocol.toUpperCase()))
    ).slice(0, 2)
    return protoSummary.length > 0
      ? `${selectedNodeIds.size} 个 (${protoSummary.join(' · ')})`
      : `${selectedNodeIds.size} 个`
  }, [needsNodeSelection, selectedV3Tags, selectedNodeIds, sortedEnabledNodes])

  const ruleSummaryLabel = useMemo(() => {
    if (ruleMode === 'custom') {
      return `${RULE_SET_LABELS[ruleSet]}（${selectedCategories.length} 类）`
    }
    if (isV3Mode) {
      const matched = v3Templates.find((t) => t.filename === selectedV3Template)
      return matched ? matched.name : '未选择 V3 模板'
    }
    const matched = allTemplates.find((t) => t.url === selectedTemplateUrl)
    return matched ? matched.label : '未选择模板'
  }, [
    ruleMode,
    ruleSet,
    selectedCategories.length,
    isV3Mode,
    v3Templates,
    selectedV3Template,
    allTemplates,
    selectedTemplateUrl,
  ])

  const activeStep: 1 | 2 | 3 = clashConfig ? 3 : isStep1Complete ? 2 : 1

  const isTemplatesLoading = isV3Mode
    ? isV3TemplatesLoading
    : useNewTemplateSystem
      ? isDbTemplatesLoading
      : isOldTemplatesLoading
  const isTemplatesError = isV3Mode
    ? isV3TemplatesError
    : useNewTemplateSystem
      ? isDbTemplatesError
      : isOldTemplatesError
  const templatesError = isV3Mode
    ? v3TemplatesError
    : useNewTemplateSystem
      ? dbTemplatesError
      : oldTemplatesError
  const refetchActiveTemplates = isV3Mode
    ? refetchV3Templates
    : useNewTemplateSystem
      ? refetchDbTemplates
      : refetchOldTemplates

  const handlePrimaryGenerateOrLoad = () => {
    if (ruleMode === 'custom') {
      void handleGenerate()
    } else {
      void handleLoadTemplate()
    }
  }

  return (
    <div className='bg-background flex min-h-screen flex-col'>
      <main className='mx-auto w-full max-w-7xl px-4 py-8 pt-24 sm:px-6'>
        <div className='mx-auto space-y-6'>
          {/* 页头 */}
          <div className='flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between'>
            <div className='space-y-1'>
              <h1 className='text-2xl font-bold tracking-tight sm:text-3xl'>
                订阅链接生成器
              </h1>
              <p className='text-muted-foreground text-sm'>
                从节点管理中选择节点，快速生成 Clash 订阅配置
              </p>
            </div>
            <Button
              type='button'
              onClick={() => {
                setSubscribeNameError('')
                setIsPermanentSubscribe(true)
                setSaveDialogOpen(true)
              }}
            >
              <InfinityIcon className='mr-2 h-4 w-4' />
              生成永久订阅
            </Button>
          </div>

          {isUserConfigError && (
            <Alert variant='destructive'>
              <AlertCircle className='h-4 w-4' />
              <AlertTitle>加载用户配置失败</AlertTitle>
              <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
                <span>
                  {getQueryErrorMessage(
                    userConfigError,
                    '无法获取模板版本与节点排序设置，当前使用默认配置。'
                  )}
                </span>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() => void refetchUserConfig()}
                >
                  <RefreshCw className='mr-1.5 h-3.5 w-3.5' />
                  重试
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {/* 两栏工作台：桌面端左 8 列 / 右 4 列吸顶摘要栏，窄屏自然堆叠 */}
          <div className='grid grid-cols-1 items-start gap-6 lg:grid-cols-12'>
            {/* 左侧三步主工作区 */}
            <div className='space-y-5 lg:col-span-8'>
              {/* 三步进度导航 */}
              <nav
                aria-label='配置步骤'
                className='bg-card rounded-lg border px-4 py-3 shadow-xs'
              >
                <ol className='flex flex-wrap items-center justify-between gap-2 text-sm sm:flex-nowrap'>
                  <li>
                    <button
                      type='button'
                      onClick={() => scrollToSection('generator-step-nodes')}
                      className={`flex items-center gap-2 font-medium transition-colors ${
                        activeStep === 1
                          ? 'text-primary font-semibold'
                          : isStep1Complete
                            ? 'text-foreground'
                            : 'text-muted-foreground'
                      }`}
                    >
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                          isStep1Complete && activeStep !== 1
                            ? 'border border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-400'
                            : activeStep === 1
                              ? 'bg-primary text-primary-foreground'
                              : 'bg-muted text-muted-foreground border'
                        }`}
                      >
                        {isStep1Complete && activeStep !== 1 ? (
                          <Check className='h-3.5 w-3.5' />
                        ) : (
                          '1'
                        )}
                      </span>
                      <span>1. 选择节点</span>
                    </button>
                  </li>
                  <li
                    aria-hidden='true'
                    className='bg-border mx-2 hidden h-px flex-1 sm:block'
                  />
                  <li>
                    <button
                      type='button'
                      onClick={() => scrollToSection('generator-step-rules')}
                      className={`flex items-center gap-2 font-medium transition-colors ${
                        activeStep === 2
                          ? 'text-primary font-semibold'
                          : clashConfig
                            ? 'text-foreground'
                            : 'text-muted-foreground'
                      }`}
                    >
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                          clashConfig
                            ? 'border border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-400'
                            : activeStep === 2
                              ? 'bg-primary text-primary-foreground'
                              : 'bg-muted text-muted-foreground border'
                        }`}
                      >
                        {clashConfig ? <Check className='h-3.5 w-3.5' /> : '2'}
                      </span>
                      <span>2. 规则配置</span>
                    </button>
                  </li>
                  <li
                    aria-hidden='true'
                    className='bg-border mx-2 hidden h-px flex-1 sm:block'
                  />
                  <li>
                    <button
                      type='button'
                      onClick={() => scrollToSection('generator-step-output')}
                      className={`flex items-center gap-2 font-medium transition-colors ${
                        activeStep === 3
                          ? 'text-primary font-semibold'
                          : 'text-muted-foreground'
                      }`}
                    >
                      <span
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
                          activeStep === 3
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted text-muted-foreground border'
                        }`}
                      >
                        3
                      </span>
                      <span>3. 生成与保存</span>
                    </button>
                  </li>
                </ol>
              </nav>

              {/* 步骤 1：选择节点 */}
              <Card id='generator-step-nodes' className='scroll-mt-24'>
                <CardHeader className='pb-3'>
                  <div className='flex flex-wrap items-center justify-between gap-2'>
                    <div className='flex items-center gap-2.5'>
                      <CardTitle className='text-base'>选择节点</CardTitle>
                      <Badge variant='secondary' className='font-medium'>
                        已选择 {selectedNodeIds.size} 个
                      </Badge>
                    </div>
                    <div className='flex items-center gap-2'>
                      {filteredNodes.length > 0 && (
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='h-7 px-2 text-xs'
                          onClick={handleToggleAll}
                        >
                          {allFilteredSelected
                            ? '取消当前筛选'
                            : `全选当前 (${filteredNodes.length})`}
                        </Button>
                      )}
                      {selectedNodeIds.size > 0 && (
                        <Button
                          type='button'
                          variant='ghost'
                          size='sm'
                          className='text-muted-foreground hover:text-foreground h-7 px-2 text-xs'
                          onClick={() => setSelectedNodeIds(new Set())}
                        >
                          清空已选
                        </Button>
                      )}
                    </div>
                  </div>
                  <CardDescription>
                    支持按名称、地址、协议与标签组合筛选节点
                  </CardDescription>
                </CardHeader>
                <CardContent className='space-y-4'>
                  {isNodesLoading || (isUserConfigLoading && !nodesData) ? (
                    <div className='space-y-3' aria-busy='true'>
                      <Skeleton className='h-9 w-full' />
                      <div className='flex flex-wrap gap-2'>
                        <Skeleton className='h-7 w-20' />
                        <Skeleton className='h-7 w-20' />
                        <Skeleton className='h-7 w-24' />
                        <Skeleton className='h-7 w-16' />
                      </div>
                      <div className='space-y-2'>
                        <Skeleton className='h-11 w-full' />
                        <Skeleton className='h-11 w-full' />
                        <Skeleton className='h-11 w-full' />
                        <Skeleton className='h-11 w-full' />
                      </div>
                    </div>
                  ) : isNodesError ? (
                    <Alert variant='destructive'>
                      <AlertCircle className='h-4 w-4' />
                      <AlertTitle>加载节点列表失败</AlertTitle>
                      <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
                        <span>
                          {getQueryErrorMessage(
                            nodesError,
                            '请求节点数据时出错，请检查网络或服务状态后重试。'
                          )}
                        </span>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          onClick={() => void refetchNodes()}
                        >
                          <RefreshCw className='mr-1.5 h-3.5 w-3.5' />
                          重试
                        </Button>
                      </AlertDescription>
                    </Alert>
                  ) : sortedEnabledNodes.length === 0 ? (
                    <div className='text-muted-foreground rounded-lg border border-dashed py-8 text-center text-sm'>
                      暂无可用节点，请先在节点管理中添加并启用节点
                    </div>
                  ) : (
                    <>
                      {/* 节点搜索框 */}
                      <div className='relative'>
                        <Search className='text-muted-foreground pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2' />
                        <Input
                          type='text'
                          value={nodeSearchQuery}
                          onChange={(e) => setNodeSearchQuery(e.target.value)}
                          placeholder='搜索节点名称、服务器地址、协议或标签...'
                          aria-label='搜索节点'
                          className='pr-9 pl-9'
                        />
                        {nodeSearchQuery && (
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon'
                            className='absolute top-1/2 right-1 h-7 w-7 -translate-y-1/2'
                            onClick={() => setNodeSearchQuery('')}
                            aria-label='清除搜索关键词'
                          >
                            <X className='h-3.5 w-3.5' />
                          </Button>
                        )}
                      </div>

                      {/* 组合筛选栏（协议 AND 标签 AND 搜索词） */}
                      <div className='flex flex-wrap items-center gap-2 border-b pb-3.5'>
                        <span className='text-muted-foreground text-xs'>
                          筛选:
                        </span>
                        {protocols.map((protocol) => {
                          const count = sortedEnabledNodes.filter(
                            (n) => n.protocol.toLowerCase() === protocol
                          ).length
                          const isProtocolSelected =
                            selectedProtocols.has(protocol)
                          return (
                            <Button
                              key={protocol}
                              type='button'
                              variant={
                                isProtocolSelected ? 'default' : 'outline'
                              }
                              size='sm'
                              className='h-7 px-2.5 text-xs'
                              onClick={() => {
                                setSelectedProtocols((prev) => {
                                  const next = new Set(prev)
                                  if (next.has(protocol)) {
                                    next.delete(protocol)
                                  } else {
                                    next.add(protocol)
                                  }
                                  return next
                                })
                              }}
                            >
                              {protocol.toUpperCase()} ({count})
                            </Button>
                          )
                        })}

                        {tags.length > 0 && (
                          <>
                            <span
                              aria-hidden='true'
                              className='bg-border mx-0.5 h-4 w-px'
                            />
                            {tags.map((tag) => {
                              const count = sortedEnabledNodes.filter((n) =>
                                (n.tags?.length ? n.tags : [n.tag]).includes(
                                  tag
                                )
                              ).length
                              const isTagSelected = selectedTags.has(tag)
                              return (
                                <Button
                                  key={tag}
                                  type='button'
                                  variant={
                                    isTagSelected ? 'default' : 'outline'
                                  }
                                  size='sm'
                                  className='h-7 px-2.5 text-xs'
                                  onClick={() => {
                                    setSelectedTags((prev) => {
                                      const next = new Set(prev)
                                      if (next.has(tag)) {
                                        next.delete(tag)
                                      } else {
                                        next.add(tag)
                                      }
                                      return next
                                    })
                                  }}
                                >
                                  {tag} ({count})
                                </Button>
                              )
                            })}
                          </>
                        )}

                        {hasActiveNodeFilters && (
                          <Button
                            type='button'
                            variant='ghost'
                            size='sm'
                            className='text-muted-foreground hover:text-foreground ml-auto h-7 px-2 text-xs'
                            onClick={() => {
                              setNodeSearchQuery('')
                              setSelectedProtocols(new Set())
                              setSelectedTags(new Set())
                            }}
                          >
                            重置筛选
                          </Button>
                        )}
                      </div>

                      <div className='text-muted-foreground flex flex-col gap-3 text-sm sm:flex-row sm:items-center sm:justify-between'>
                        <span>
                          匹配 {filteredNodes.length} /{' '}
                          {sortedEnabledNodes.length} 个节点
                          {filteredNodes.length > 0 && (
                            <> · 显示 {nodeListRangeLabel}</>
                          )}
                          {filteredNodes.length > 0 && (
                            <>
                              {' '}
                              · 第 {nodeListPage}/{nodeListTotalPages} 页
                            </>
                          )}
                        </span>
                        <div className='flex flex-wrap items-center gap-2'>
                          <span>每页</span>
                          <Select
                            value={String(nodeListPageSize)}
                            onValueChange={(v) => {
                              setNodeListPageSize(Number(v))
                              setNodeListPage(1)
                            }}
                          >
                            <SelectTrigger className='h-8 w-[96px]'>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {[20, 50, 100, 200].map((size) => (
                                <SelectItem key={size} value={String(size)}>
                                  {size}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          {filteredNodes.length > 0 && (
                            <div className='flex flex-wrap items-center gap-1'>
                              <Button
                                type='button'
                                variant='outline'
                                size='icon'
                                className='h-8 w-8'
                                disabled={nodeListPage <= 1}
                                onClick={() => setNodeListPage(1)}
                                title='第一页'
                              >
                                <ChevronsLeft className='h-4 w-4' />
                              </Button>
                              <Button
                                type='button'
                                variant='outline'
                                size='icon'
                                className='h-8 w-8'
                                disabled={nodeListPage <= 1}
                                onClick={() =>
                                  setNodeListPage((p) => Math.max(1, p - 1))
                                }
                                title='上一页'
                              >
                                <ChevronLeft className='h-4 w-4' />
                              </Button>
                              {getPageNumbers(
                                nodeListPage,
                                nodeListTotalPages
                              ).map((page, idx) =>
                                page === '...' ? (
                                  <span
                                    key={`top-ellipsis-${idx}`}
                                    className='text-muted-foreground px-1'
                                  >
                                    ...
                                  </span>
                                ) : (
                                  <Button
                                    key={`top-${page}`}
                                    type='button'
                                    variant={
                                      page === nodeListPage
                                        ? 'default'
                                        : 'outline'
                                    }
                                    size='sm'
                                    className='h-8 min-w-8 px-2'
                                    onClick={() =>
                                      setNodeListPage(page as number)
                                    }
                                  >
                                    {page}
                                  </Button>
                                )
                              )}
                              <Button
                                type='button'
                                variant='outline'
                                size='icon'
                                className='h-8 w-8'
                                disabled={nodeListPage >= nodeListTotalPages}
                                onClick={() =>
                                  setNodeListPage((p) =>
                                    Math.min(nodeListTotalPages, p + 1)
                                  )
                                }
                                title='下一页'
                              >
                                <ChevronRight className='h-4 w-4' />
                              </Button>
                              <Button
                                type='button'
                                variant='outline'
                                size='icon'
                                className='h-8 w-8'
                                disabled={nodeListPage >= nodeListTotalPages}
                                onClick={() =>
                                  setNodeListPage(nodeListTotalPages)
                                }
                                title='最后一页'
                              >
                                <ChevronsRight className='h-4 w-4' />
                              </Button>
                            </div>
                          )}
                        </div>
                      </div>

                      <DataTable
                        data={paginatedNodes}
                        getRowKey={(node) => node.id}
                        emptyText='没有找到匹配的节点，请调整搜索词或筛选条件'
                        containerClassName='max-h-[420px] overflow-y-auto'
                        onRowClick={(node) => handleToggleNode(node.id)}
                        rowClassName={(node) =>
                          selectedNodeIds.has(node.id) ? 'bg-accent' : ''
                        }
                        columns={
                          [
                            {
                              header: (
                                <Checkbox
                                  aria-label='全选当前筛选节点'
                                  checked={allFilteredSelected}
                                  onCheckedChange={handleToggleAll}
                                />
                              ),
                              cell: (node) => (
                                <Checkbox
                                  aria-label={`选择节点 ${node.node_name}`}
                                  checked={selectedNodeIds.has(node.id)}
                                  onCheckedChange={() =>
                                    handleToggleNode(node.id)
                                  }
                                />
                              ),
                              width: '50px',
                            },
                            {
                              header: '节点名称',
                              cell: (node) => (
                                <Twemoji>{node.node_name}</Twemoji>
                              ),
                              cellClassName: 'font-medium',
                            },
                            {
                              header: '协议',
                              cell: (node) => (
                                <Badge
                                  variant='outline'
                                  className={getProtocolColor(node.protocol)}
                                >
                                  {node.protocol.toUpperCase()}
                                </Badge>
                              ),
                              width: '100px',
                            },
                            {
                              header: '服务器地址',
                              cell: (node) => (
                                <span className='font-mono text-sm'>
                                  {getNodeServerAddress(node)}
                                </span>
                              ),
                              headerClassName: 'min-w-[150px]',
                            },
                            {
                              header: '标签',
                              cell: (node) => (
                                <div className='flex flex-wrap gap-1'>
                                  {(node.tags?.length
                                    ? node.tags
                                    : node.tag
                                      ? [node.tag]
                                      : []
                                  ).map((t) => (
                                    <Badge
                                      key={t}
                                      variant='secondary'
                                      className='text-xs'
                                    >
                                      {t}
                                    </Badge>
                                  ))}
                                  {node.probe_server && (
                                    <Badge
                                      variant='secondary'
                                      className='flex items-center gap-1 text-xs'
                                    >
                                      <Activity className='size-3' />
                                      {node.probe_server}
                                    </Badge>
                                  )}
                                </div>
                              ),
                              width: '100px',
                            },
                          ] as DataTableColumn<SavedNode>[]
                        }
                        mobileCard={{
                          header: (node) => (
                            <div className='space-y-1'>
                              <div className='flex items-center gap-2'>
                                <Checkbox
                                  className='hidden shrink-0 md:flex'
                                  checked={selectedNodeIds.has(node.id)}
                                  onCheckedChange={() =>
                                    handleToggleNode(node.id)
                                  }
                                />
                                <Badge
                                  variant='outline'
                                  className={`shrink-0 ${getProtocolColor(node.protocol)}`}
                                >
                                  {node.protocol.toUpperCase()}
                                </Badge>
                                <div className='min-w-0 flex-1 truncate text-sm font-medium'>
                                  <Twemoji>{node.node_name}</Twemoji>
                                </div>
                              </div>
                              <div className='flex items-center gap-2 text-xs'>
                                {(node.tags?.length ||
                                  node.tag ||
                                  node.probe_server) && (
                                  <div className='flex shrink-0 items-center gap-1'>
                                    {(node.tags?.length
                                      ? node.tags
                                      : node.tag
                                        ? [node.tag]
                                        : []
                                    ).map((t) => (
                                      <Badge
                                        key={t}
                                        variant='secondary'
                                        className='text-xs'
                                      >
                                        {t}
                                      </Badge>
                                    ))}
                                    {node.probe_server && (
                                      <Badge
                                        variant='secondary'
                                        className='flex items-center gap-1 text-xs'
                                      >
                                        <Activity className='size-3' />
                                        {node.probe_server}
                                      </Badge>
                                    )}
                                  </div>
                                )}
                                <span className='text-muted-foreground min-w-0 flex-1 truncate font-mono'>
                                  {getNodeServerAddress(node)}
                                </span>
                              </div>
                            </div>
                          ),
                          fields: [],
                        }}
                      />

                      {filteredNodes.length > 0 && (
                        <div className='flex flex-col gap-3 border-t pt-3 sm:flex-row sm:items-center sm:justify-between'>
                          <span className='text-muted-foreground text-sm'>
                            第 {nodeListPage}/{nodeListTotalPages} 页 · 共{' '}
                            {filteredNodes.length} 个
                          </span>
                          <div className='flex flex-wrap items-center gap-1'>
                            <Button
                              type='button'
                              variant='outline'
                              size='icon'
                              className='h-8 w-8'
                              disabled={nodeListPage <= 1}
                              onClick={() => setNodeListPage(1)}
                              title='第一页'
                            >
                              <ChevronsLeft className='h-4 w-4' />
                            </Button>
                            <Button
                              type='button'
                              variant='outline'
                              size='icon'
                              className='h-8 w-8'
                              disabled={nodeListPage <= 1}
                              onClick={() =>
                                setNodeListPage((p) => Math.max(1, p - 1))
                              }
                              title='上一页'
                            >
                              <ChevronLeft className='h-4 w-4' />
                            </Button>
                            {getPageNumbers(
                              nodeListPage,
                              nodeListTotalPages
                            ).map((page, idx) =>
                              page === '...' ? (
                                <span
                                  key={`ellipsis-${idx}`}
                                  className='text-muted-foreground px-1'
                                >
                                  ...
                                </span>
                              ) : (
                                <Button
                                  key={page}
                                  type='button'
                                  variant={
                                    page === nodeListPage
                                      ? 'default'
                                      : 'outline'
                                  }
                                  size='sm'
                                  className='h-8 min-w-8 px-2'
                                  onClick={() =>
                                    setNodeListPage(page as number)
                                  }
                                >
                                  {page}
                                </Button>
                              )
                            )}
                            <Button
                              type='button'
                              variant='outline'
                              size='icon'
                              className='h-8 w-8'
                              disabled={nodeListPage >= nodeListTotalPages}
                              onClick={() =>
                                setNodeListPage((p) =>
                                  Math.min(nodeListTotalPages, p + 1)
                                )
                              }
                              title='下一页'
                            >
                              <ChevronRight className='h-4 w-4' />
                            </Button>
                            <Button
                              type='button'
                              variant='outline'
                              size='icon'
                              className='h-8 w-8'
                              disabled={nodeListPage >= nodeListTotalPages}
                              onClick={() =>
                                setNodeListPage(nodeListTotalPages)
                              }
                              title='最后一页'
                            >
                              <ChevronsRight className='h-4 w-4' />
                            </Button>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>

              {/* 步骤 2：规则配置 */}
              <Card id='generator-step-rules' className='scroll-mt-24'>
                <CardHeader className='pb-3'>
                  <CardTitle className='text-base'>规则配置</CardTitle>
                  <CardDescription>选择分流规则模式或预设模板</CardDescription>
                </CardHeader>
                <CardContent className='space-y-4'>
                  {/* 规则模式选择 */}
                  <div className='space-y-2'>
                    <Label>规则模式</Label>
                    <div className='grid grid-cols-2 gap-3'>
                      <Button
                        type='button'
                        variant={ruleMode === 'custom' ? 'default' : 'outline'}
                        onClick={() => {
                          setRuleMode('custom')
                          setInlineValidationMessage(null)
                        }}
                      >
                        自定义规则
                      </Button>
                      <Button
                        type='button'
                        variant={
                          ruleMode === 'template' ? 'default' : 'outline'
                        }
                        onClick={() => {
                          setRuleMode('template')
                          setInlineValidationMessage(null)
                        }}
                      >
                        使用模板
                      </Button>
                    </div>
                  </div>

                  {/* 自定义规则模式 */}
                  {ruleMode === 'custom' && (
                    <div className='space-y-3'>
                      <RuleSelector
                        ruleSet={ruleSet}
                        onRuleSetChange={setRuleSet}
                        selectedCategories={selectedCategories}
                        onCategoriesChange={setSelectedCategories}
                      />

                      <Collapsible
                        open={customRulesOpen}
                        onOpenChange={setCustomRulesOpen}
                      >
                        <div className='bg-muted/30 rounded-lg border'>
                          <CollapsibleTrigger asChild>
                            <Button
                              type='button'
                              variant='ghost'
                              className='flex h-auto w-full items-center justify-between px-3.5 py-2.5 text-sm font-medium'
                              aria-label={
                                customRulesOpen
                                  ? '收起自定义规则编辑器'
                                  : '展开自定义规则编辑器'
                              }
                            >
                              <span>自定义规则 ({customRules.length} 条)</span>
                              {customRulesOpen ? (
                                <ChevronUp className='text-muted-foreground h-4 w-4 shrink-0' />
                              ) : (
                                <ChevronDown className='text-muted-foreground h-4 w-4 shrink-0' />
                              )}
                            </Button>
                          </CollapsibleTrigger>
                          <CollapsibleContent className='border-t px-3.5 py-3'>
                            <Suspense
                              fallback={
                                <Skeleton className='h-12 w-full rounded-md' />
                              }
                            >
                              <CustomRulesEditor
                                rules={customRules}
                                onChange={setCustomRules}
                              />
                            </Suspense>
                            <p className='text-muted-foreground text-xs'>
                              系统级自定义分流规则会在生成配置时自动合并应用。
                            </p>
                          </CollapsibleContent>
                        </div>
                      </Collapsible>
                    </div>
                  )}

                  {/* 模板模式（V1 / V2） */}
                  {ruleMode === 'template' && !isV3Mode && (
                    <div className='space-y-4'>
                      <div className='space-y-1.5'>
                        <Label htmlFor='template-select'>选择模板</Label>
                        <p className='text-muted-foreground text-xs'>
                          使用 ACL4SSR 规则模板生成配置，自动解析代理组和规则。
                        </p>
                      </div>

                      {isTemplatesLoading ? (
                        <div className='space-y-2' aria-busy='true'>
                          <Skeleton className='h-9 w-full' />
                          <Skeleton className='h-9 w-full' />
                        </div>
                      ) : isTemplatesError ? (
                        <Alert variant='destructive'>
                          <AlertCircle className='h-4 w-4' />
                          <AlertTitle>加载模板列表失败</AlertTitle>
                          <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
                            <span>
                              {getQueryErrorMessage(
                                templatesError,
                                '无法获取模板列表，请稍后重试。'
                              )}
                            </span>
                            <Button
                              type='button'
                              variant='outline'
                              size='sm'
                              onClick={() => void refetchActiveTemplates()}
                            >
                              <RefreshCw className='mr-1.5 h-3.5 w-3.5' />
                              重试
                            </Button>
                          </AlertDescription>
                        </Alert>
                      ) : (
                        <div className='space-y-3'>
                          <div className='flex gap-2'>
                            <Select
                              value={selectedTemplateUrl}
                              onValueChange={(value) => {
                                setSelectedTemplateUrl(value)
                                setInlineValidationMessage(null)
                              }}
                            >
                              <SelectTrigger
                                id='template-select'
                                className='flex-1'
                              >
                                <SelectValue placeholder='请选择模板' />
                              </SelectTrigger>
                              <SelectContent>
                                {allTemplates.map((template) => (
                                  <SelectItem
                                    key={template.name}
                                    value={template.url}
                                  >
                                    {template.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <Button
                              type='button'
                              variant='outline'
                              size='icon'
                              onClick={handlePreviewSelectedSource}
                              disabled={!selectedTemplateUrl}
                              title='查看源文件'
                              aria-label='查看模板源文件'
                            >
                              <FileText className='h-4 w-4' />
                            </Button>
                            {useNewTemplateSystem ? (
                              <Button
                                type='button'
                                variant='outline'
                                size='icon'
                                onClick={() =>
                                  setTemplateManageDialogOpen(true)
                                }
                                title='模板管理'
                                aria-label='打开模板管理'
                              >
                                <Settings className='h-4 w-4' />
                              </Button>
                            ) : (
                              <Button
                                type='button'
                                variant='outline'
                                size='icon'
                                onClick={() =>
                                  setOldTemplateManageDialogOpen(true)
                                }
                                title='模板管理'
                                aria-label='打开模板管理'
                              >
                                <Settings className='h-4 w-4' />
                              </Button>
                            )}
                          </div>
                          {!canGenerateOrLoad && (
                            <p className='text-muted-foreground text-xs'>
                              {selectedNodeIds.size === 0
                                ? '请先在步骤 1 选择至少一个节点后再加载模板。'
                                : '请先选择一个规则模板。'}
                            </p>
                          )}
                          <Button
                            type='button'
                            className='w-full'
                            onClick={handleLoadTemplate}
                            disabled={loading || !canGenerateOrLoad}
                          >
                            {loading && (
                              <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                            )}
                            {loading ? '加载中...' : '加载模板'}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* V3 模板模式 */}
                  {ruleMode === 'template' && isV3Mode && (
                    <div className='space-y-4'>
                      <div className='space-y-1.5'>
                        <Label htmlFor='v3-template-select'>选择 V3 模板</Label>
                        <p className='text-muted-foreground text-xs'>
                          使用 V3 模板生成配置，支持按标签筛选节点。
                        </p>
                      </div>

                      {isV3TemplatesLoading ? (
                        <div className='space-y-2' aria-busy='true'>
                          <Skeleton className='h-9 w-full' />
                          <Skeleton className='h-9 w-full' />
                        </div>
                      ) : isV3TemplatesError ? (
                        <Alert variant='destructive'>
                          <AlertCircle className='h-4 w-4' />
                          <AlertTitle>加载 V3 模板列表失败</AlertTitle>
                          <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
                            <span>
                              {getQueryErrorMessage(
                                v3TemplatesError,
                                '无法获取 V3 模板列表，请稍后重试。'
                              )}
                            </span>
                            <Button
                              type='button'
                              variant='outline'
                              size='sm'
                              onClick={() => void refetchV3Templates()}
                            >
                              <RefreshCw className='mr-1.5 h-3.5 w-3.5' />
                              重试
                            </Button>
                          </AlertDescription>
                        </Alert>
                      ) : (
                        <>
                          <Select
                            value={selectedV3Template}
                            onValueChange={(value) => {
                              setSelectedV3Template(value)
                              setInlineValidationMessage(null)
                            }}
                          >
                            <SelectTrigger id='v3-template-select'>
                              <SelectValue placeholder='请选择 V3 模板' />
                            </SelectTrigger>
                            <SelectContent>
                              {v3Templates.map((template) => (
                                <SelectItem
                                  key={template.filename}
                                  value={template.filename}
                                >
                                  {template.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>

                          {/* 选择模板后显示标签选择 */}
                          {selectedV3Template && (
                            <div className='space-y-2'>
                              <Label>选择节点标签</Label>
                              <p className='text-muted-foreground text-xs'>
                                选择要包含在订阅中的节点标签（已选择{' '}
                                {selectedV3Tags.length} 个）
                              </p>
                              <div className='flex flex-wrap gap-2'>
                                <Button
                                  type='button'
                                  variant={
                                    selectedV3Tags.length === 0
                                      ? 'default'
                                      : 'outline'
                                  }
                                  size='sm'
                                  onClick={() => setSelectedV3Tags([])}
                                >
                                  全部节点
                                </Button>
                                {tags.map((tag) => {
                                  const isSelected =
                                    selectedV3Tags.includes(tag)
                                  const count = sortedEnabledNodes.filter((n) =>
                                    (n.tags?.length
                                      ? n.tags
                                      : [n.tag]
                                    ).includes(tag)
                                  ).length
                                  return (
                                    <Button
                                      key={tag}
                                      type='button'
                                      variant={
                                        isSelected ? 'default' : 'outline'
                                      }
                                      size='sm'
                                      onClick={() => {
                                        if (isSelected) {
                                          setSelectedV3Tags((prev) =>
                                            prev.filter((t) => t !== tag)
                                          )
                                        } else {
                                          setSelectedV3Tags((prev) => [
                                            ...prev,
                                            tag,
                                          ])
                                        }
                                      }}
                                    >
                                      {tag} ({count})
                                    </Button>
                                  )
                                })}
                              </div>
                            </div>
                          )}

                          {!selectedV3Template && (
                            <p className='text-muted-foreground text-xs'>
                              请先选择一个 V3 模板后再加载配置。
                            </p>
                          )}

                          <Button
                            type='button'
                            className='w-full'
                            onClick={handleLoadTemplate}
                            disabled={loading || !selectedV3Template}
                          >
                            {loading && (
                              <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                            )}
                            {loading ? '加载中...' : '加载模板'}
                          </Button>
                        </>
                      )}
                    </div>
                  )}

                  {ruleMode === 'custom' && (
                    <div className='space-y-2 pt-1'>
                      {selectedNodeIds.size === 0 && (
                        <p className='text-muted-foreground text-xs'>
                          请先在步骤 1 选择至少一个节点后再生成订阅文件。
                        </p>
                      )}
                      <div className='flex gap-2'>
                        <Button
                          type='button'
                          onClick={handleGenerate}
                          disabled={loading || selectedNodeIds.size === 0}
                          className='flex-1'
                        >
                          {loading && (
                            <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                          )}
                          {loading ? '生成中...' : '生成订阅文件'}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          onClick={handleClear}
                        >
                          清空
                        </Button>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* 步骤 3：生成与保存 */}
              <div
                id='generator-step-output'
                ref={outputSectionRef}
                tabIndex={-1}
                className='scroll-mt-24 space-y-5 outline-none'
              >
                {enableProxyProvider &&
                  (isProxyProvidersLoading ||
                    isProxyProvidersError ||
                    isUserTokenLoading ||
                    isUserTokenError) && (
                    <div className='space-y-2'>
                      {(isProxyProvidersLoading || isUserTokenLoading) && (
                        <Skeleton className='h-10 w-full rounded-lg' />
                      )}
                      {isProxyProvidersError && (
                        <Alert variant='destructive'>
                          <AlertCircle className='h-4 w-4' />
                          <AlertTitle>加载代理集合配置失败</AlertTitle>
                          <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
                            <span>
                              {getQueryErrorMessage(
                                proxyProvidersError,
                                '手动分组中的代理集合选项可能不完整。'
                              )}
                            </span>
                            <Button
                              type='button'
                              variant='outline'
                              size='sm'
                              onClick={() => void refetchProxyProviders()}
                            >
                              <RefreshCw className='mr-1.5 h-3.5 w-3.5' />
                              重试
                            </Button>
                          </AlertDescription>
                        </Alert>
                      )}
                      {isUserTokenError && (
                        <Alert variant='destructive'>
                          <AlertCircle className='h-4 w-4' />
                          <AlertTitle>加载订阅 Token 失败</AlertTitle>
                          <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
                            <span>
                              {getQueryErrorMessage(
                                userTokenError,
                                '无法获取用户订阅 Token，代理集合链接可能缺少认证参数。'
                              )}
                            </span>
                            <Button
                              type='button'
                              variant='outline'
                              size='sm'
                              onClick={() => void refetchUserToken()}
                            >
                              <RefreshCw className='mr-1.5 h-3.5 w-3.5' />
                              重试
                            </Button>
                          </AlertDescription>
                        </Alert>
                      )}
                    </div>
                  )}

                {clashConfig ? (
                  <>
                    <Card>
                      <CardHeader>
                        <div className='flex flex-col gap-2 md:flex-row md:items-center md:justify-between'>
                          <div>
                            <CardTitle className='text-base'>
                              生成的 Clash 配置
                            </CardTitle>
                            <CardDescription>
                              大配置默认虚拟滚动预览；编辑中的 YAML
                              会在保存或分组时自动应用
                            </CardDescription>
                          </div>
                          <ButtonGroup mode='responsive' hideIconOnMobile>
                            {(!isV3Mode || ruleMode === 'custom') && (
                              <>
                                <Button
                                  type='button'
                                  variant='outline'
                                  size='sm'
                                  onClick={handleAutoGroupByRegion}
                                >
                                  <MapPin className='h-4 w-4' />
                                  地域分组
                                </Button>
                                <Button
                                  type='button'
                                  variant='outline'
                                  size='sm'
                                  onClick={handleOpenGroupDialog}
                                >
                                  <Layers className='h-4 w-4' />
                                  手动分组
                                </Button>
                              </>
                            )}
                            <Button
                              type='button'
                              size='sm'
                              onClick={handleOpenSaveDialog}
                              disabled={!canSaveSubscription}
                            >
                              <Save className='h-4 w-4' />
                              保存订阅
                            </Button>
                          </ButtonGroup>
                        </div>
                      </CardHeader>
                      <CardContent>
                        <Suspense
                          fallback={
                            <div className='text-muted-foreground flex h-[400px] items-center justify-center rounded-md border text-sm'>
                              正在加载配置编辑器...
                            </div>
                          }
                        >
                          <ClashConfigViewer
                            ref={configViewerRef}
                            value={clashConfig}
                            onChange={setClashConfig}
                            onDirtyChange={setHasUncommittedYamlDraft}
                            height={400}
                          />
                        </Suspense>
                        <div className='mt-4 flex flex-wrap justify-end gap-2'>
                          {(!isV3Mode || ruleMode === 'custom') && (
                            <>
                              <Button
                                type='button'
                                variant='outline'
                                onClick={handleAutoGroupByRegion}
                              >
                                <MapPin className='mr-2 h-4 w-4' />
                                地域分组
                              </Button>
                              <Button
                                type='button'
                                variant='outline'
                                onClick={handleOpenGroupDialog}
                              >
                                <Layers className='mr-2 h-4 w-4' />
                                手动分组
                              </Button>
                            </>
                          )}
                          <Button
                            type='button'
                            onClick={handleOpenSaveDialog}
                            disabled={!canSaveSubscription}
                          >
                            <Save className='mr-2 h-4 w-4' />
                            保存订阅
                          </Button>
                        </div>
                        <div className='bg-muted/50 mt-4 rounded-lg border p-4'>
                          <h3 className='mb-2 text-sm font-semibold'>
                            使用说明
                          </h3>
                          <ul className='text-muted-foreground space-y-1 text-xs sm:text-sm'>
                            <li>
                              • 点击「保存订阅」将当前配置保存为 Clash YAML
                              订阅文件
                            </li>
                            <li>
                              • 在「订阅链接」页面将订阅地址导入 Clash
                              客户端即可使用
                            </li>
                            <li>• 支持 Clash、Clash Meta、Mihomo 等客户端</li>
                          </ul>
                        </div>
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader>
                        <CardTitle className='flex items-center gap-2 text-base'>
                          <Activity className='h-4 w-4' />
                          流量配置
                        </CardTitle>
                        <CardDescription>
                          设置订阅的总流量上限和统计服务器（可选，保存订阅时生效）
                        </CardDescription>
                      </CardHeader>
                      <CardContent className='space-y-4'>
                        <p className='text-destructive text-xs'>
                          请注意，妙妙屋不能管理节点的已用流量，已用流量来自探针的已用流量
                        </p>
                        <div className='space-y-2'>
                          <Label htmlFor='traffic-limit-input'>
                            总流量上限 (GB)
                          </Label>
                          <Input
                            id='traffic-limit-input'
                            type='number'
                            min='0'
                            step='0.01'
                            placeholder='留空则跟随探针总流量'
                            value={trafficLimit}
                            onChange={(e) => setTrafficLimit(e.target.value)}
                          />
                          <p className='text-muted-foreground text-xs'>
                            手动指定总流量上限，留空表示使用探针返回的总流量
                          </p>
                        </div>
                        {isProbeConfigLoading ? (
                          <div className='space-y-2' aria-busy='true'>
                            <Skeleton className='h-4 w-24' />
                            <div className='flex flex-wrap gap-2'>
                              <Skeleton className='h-8 w-24' />
                              <Skeleton className='h-8 w-24' />
                            </div>
                          </div>
                        ) : isProbeConfigError ? (
                          <Alert variant='destructive'>
                            <AlertCircle className='h-4 w-4' />
                            <AlertTitle>加载探针服务器列表失败</AlertTitle>
                            <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
                              <span>
                                {getQueryErrorMessage(
                                  probeConfigError,
                                  '无法获取探针统计服务器，请稍后重试。'
                                )}
                              </span>
                              <Button
                                type='button'
                                variant='outline'
                                size='sm'
                                onClick={() => void refetchProbeConfig()}
                              >
                                <RefreshCw className='mr-1.5 h-3.5 w-3.5' />
                                重试
                              </Button>
                            </AlertDescription>
                          </Alert>
                        ) : (
                          probeServers.length > 0 && (
                            <div className='space-y-2'>
                              <Label>统计服务器</Label>
                              <div className='flex flex-wrap gap-2'>
                                {probeServers.map((server) => {
                                  const isSelected = statsServerIds.includes(
                                    server.server_id
                                  )
                                  return (
                                    <Button
                                      key={server.server_id}
                                      type='button'
                                      variant={
                                        isSelected ? 'default' : 'outline'
                                      }
                                      size='sm'
                                      onClick={() => {
                                        setStatsServerIds((prev) =>
                                          isSelected
                                            ? prev.filter(
                                                (id) => id !== server.server_id
                                              )
                                            : [...prev, server.server_id]
                                        )
                                      }}
                                    >
                                      {server.name}
                                    </Button>
                                  )
                                })}
                              </div>
                              <p className='text-muted-foreground text-xs'>
                                选择用于统计已用流量的探针服务器，不选则使用所有服务器
                              </p>
                            </div>
                          )
                        )}
                      </CardContent>
                    </Card>
                  </>
                ) : (
                  <Card className='border-dashed'>
                    <CardHeader className='pb-3'>
                      <CardTitle className='text-base'>3. 生成与保存</CardTitle>
                      <CardDescription>
                        完成上方节点与规则配置后，点击「
                        {ruleMode === 'custom' ? '生成订阅文件' : '加载模板'}
                        」即可在此预览、编辑并保存 Clash 配置。
                      </CardDescription>
                    </CardHeader>
                  </Card>
                )}
              </div>
            </div>

            {/* 右侧吸顶摘要与操作栏 */}
            <aside
              aria-label='配置摘要与操作'
              className='lg:sticky lg:top-20 lg:col-span-4'
            >
              <Card>
                <CardHeader className='border-b pb-3'>
                  <CardTitle className='text-base'>配置摘要与操作</CardTitle>
                </CardHeader>
                <CardContent className='space-y-4 pt-4'>
                  {/* 摘要信息 */}
                  <div className='space-y-2.5 text-sm'>
                    <div className='flex items-center justify-between gap-2'>
                      <span className='text-muted-foreground'>已选节点:</span>
                      <span className='text-right font-medium'>
                        {selectedNodesSummary}
                      </span>
                    </div>
                    <div className='flex items-center justify-between gap-2'>
                      <span className='text-muted-foreground'>
                        {ruleMode === 'custom' ? '规则预设:' : '所选模板:'}
                      </span>
                      <span className='truncate text-right font-medium'>
                        {ruleSummaryLabel}
                      </span>
                    </div>
                    <div className='flex items-center justify-between gap-2'>
                      <span className='text-muted-foreground'>配置状态:</span>
                      <span className='font-medium'>
                        {clashConfig ? '已生成，可保存' : '待生成'}
                      </span>
                    </div>
                  </div>

                  {/* 内联就绪检查清单 */}
                  <div className='bg-muted/40 space-y-2 rounded-lg border p-3'>
                    <div className='flex items-center gap-2 text-xs font-medium'>
                      {isStep1Complete ? (
                        <Check className='h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400' />
                      ) : (
                        <AlertCircle className='h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400' />
                      )}
                      <span>
                        {needsNodeSelection
                          ? isStep1Complete
                            ? `已选择 ${selectedNodeIds.size} 个可用节点`
                            : '请先在步骤 1 选择至少一个节点'
                          : 'V3 模板将按所选标签自动匹配节点'}
                      </span>
                    </div>
                    <div className='flex items-center gap-2 text-xs font-medium'>
                      {isTemplateReady ? (
                        <Check className='h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400' />
                      ) : (
                        <AlertCircle className='h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400' />
                      )}
                      <span>
                        {isTemplateReady
                          ? '规则配置就绪'
                          : isV3Mode
                            ? '请先选择一个 V3 模板'
                            : '请先选择一个规则模板'}
                      </span>
                    </div>
                    {clashConfig && ruleMode === 'template' && isV1Mode && (
                      <div className='flex items-center gap-2 text-xs font-medium'>
                        {hasManuallyGrouped ? (
                          <Check className='h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400' />
                        ) : (
                          <AlertCircle className='h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400' />
                        )}
                        <span>
                          {hasManuallyGrouped
                            ? '已完成 V1 手动分组'
                            : '保存前需先执行手动分组'}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* 未提交 YAML 草稿提示 */}
                  {hasUncommittedYamlDraft && (
                    <div
                      role='status'
                      className='space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200'
                    >
                      <p className='leading-relaxed'>
                        YAML 编辑中有未提交更改，点击保存或分组将自动应用
                      </p>
                      <button
                        type='button'
                        onClick={scrollToOutput}
                        className='text-primary inline-flex items-center gap-1 font-medium hover:underline'
                      >
                        <span>预览 / 编辑 YAML</span>
                        <ChevronRight className='h-3 w-3' />
                      </button>
                    </div>
                  )}

                  {/* 内联校验提示 */}
                  {inlineValidationMessage && (
                    <Alert variant='destructive' className='py-2.5'>
                      <AlertCircle className='h-4 w-4' />
                      <AlertDescription className='text-xs'>
                        {inlineValidationMessage}
                      </AlertDescription>
                    </Alert>
                  )}

                  {/* 主操作按钮 */}
                  <div className='space-y-2.5 pt-1'>
                    <Button
                      type='button'
                      className='w-full'
                      onClick={handlePrimaryGenerateOrLoad}
                      disabled={loading || !canGenerateOrLoad}
                    >
                      {loading && (
                        <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                      )}
                      {loading
                        ? ruleMode === 'custom'
                          ? '生成中...'
                          : '加载中...'
                        : ruleMode === 'custom'
                          ? '生成订阅文件'
                          : '加载模板'}
                    </Button>
                    <Button
                      type='button'
                      variant='outline'
                      className='w-full'
                      onClick={handleOpenSaveDialog}
                      disabled={!canSaveSubscription}
                    >
                      <Save className='mr-2 h-4 w-4' />
                      保存订阅
                    </Button>

                    {clashConfig && (!isV3Mode || ruleMode === 'custom') && (
                      <div className='grid grid-cols-2 gap-2 pt-1'>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          onClick={handleAutoGroupByRegion}
                        >
                          <MapPin className='mr-1.5 h-3.5 w-3.5' />
                          地域分组
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          onClick={handleOpenGroupDialog}
                        >
                          <Layers className='mr-1.5 h-3.5 w-3.5' />
                          手动分组
                        </Button>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            </aside>
          </div>
        </div>
      </main>

      {/* 保存订阅对话框（懒加载） */}
      {saveDialogOpen && (
        <Suspense fallback={null}>
          <SaveSubscribeDialog
            open={saveDialogOpen}
            onOpenChange={(open) => {
              setSaveDialogOpen(open)
              if (!open) setSubscribeNameError('')
            }}
            isPermanentSubscribe={isPermanentSubscribe}
            subscribeName={subscribeName}
            onSubscribeNameChange={(value) => {
              setSubscribeName(value)
              if (subscribeNameError) setSubscribeNameError('')
            }}
            subscribeFilename={subscribeFilename}
            onSubscribeFilenameChange={setSubscribeFilename}
            subscribeDescription={subscribeDescription}
            onSubscribeDescriptionChange={setSubscribeDescription}
            nameError={subscribeNameError}
            isPending={saveSubscribeMutation.isPending}
            onSave={handleSaveSubscribe}
          />
        </Suspense>
      )}

      {/* 手动分组对话框（懒加载） */}
      {groupDialogOpen && (
        <Suspense fallback={null}>
          {!isMobile ? (
            <EditNodesDialog
              open={groupDialogOpen}
              onOpenChange={handleGroupDialogOpenChange}
              title='手动分组节点'
              proxyGroups={proxyGroups}
              availableNodes={availableProxies}
              allNodes={savedNodes.filter((n) => selectedNodeIds.has(n.id))}
              onProxyGroupsChange={setProxyGroups}
              onSave={handleApplyGrouping}
              onConfigureChainProxy={handleConfigureChainProxy}
              showAllNodes={showAllNodes}
              onShowAllNodesChange={setShowAllNodes}
              onRemoveNodeFromGroup={handleRemoveProxy}
              onRemoveGroup={handleRemoveGroup}
              onRenameGroup={handleRenameGroup}
              saveButtonText='确定'
              proxyProviderConfigs={proxyProviderConfigs}
            />
          ) : (
            <MobileEditNodesDialog
              open={groupDialogOpen}
              onOpenChange={handleGroupDialogOpenChange}
              proxyGroups={proxyGroups}
              availableNodes={availableProxies}
              allNodes={savedNodes.filter((n) => selectedNodeIds.has(n.id))}
              onProxyGroupsChange={setProxyGroups}
              onSave={handleApplyGrouping}
              onRemoveNodeFromGroup={handleRemoveProxy}
              onRemoveGroup={handleRemoveGroup}
              onRenameGroup={handleRenameGroup}
              proxyProviderConfigs={proxyProviderConfigs}
            />
          )}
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
        confirmLabel='确认替换'
      />

      {/* 新模板管理对话框集合（懒加载） */}
      {templateManageDialogOpen && (
        <Suspense fallback={null}>
          <V2TemplateDialogs
            open={templateManageDialogOpen}
            onOpenChange={setTemplateManageDialogOpen}
            dbTemplates={dbTemplates}
          />
        </Suspense>
      )}

      {/* 独立模板源文件预览对话框（懒加载） */}
      {isSourcePreviewDialogOpen && (
        <Suspense fallback={null}>
          <ConfigPreviewDialog
            open={isSourcePreviewDialogOpen}
            onOpenChange={setIsSourcePreviewDialogOpen}
            title={`源文件预览 - ${sourcePreviewTitle}`}
            content={sourcePreviewContent}
            isLoading={isSourcePreviewLoading}
            loadingText='正在获取源文件...'
            contentClassName='max-h-[80vh] sm:max-w-[75vw]'
          />
        </Suspense>
      )}

      {/* 旧模板管理对话框集合（懒加载） */}
      {(oldTemplateManageDialogOpen || directEditOldTemplate !== null) && (
        <Suspense fallback={null}>
          <LegacyTemplateDialogs
            manageOpen={oldTemplateManageDialogOpen}
            onManageOpenChange={setOldTemplateManageDialogOpen}
            oldTemplates={oldTemplates}
            directEditFilename={directEditOldTemplate}
            onDirectEditClose={() => setDirectEditOldTemplate(null)}
          />
        </Suspense>
      )}
    </div>
  )
}
