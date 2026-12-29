import { useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { dump as dumpYAML } from 'js-yaml'
import {
  ChevronDown,
  ChevronUp,
  Copy,
  Edit,
  Eye,
  Settings,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { DataTable, type DataTableColumn } from '@/components/data-table'
import {
  defaultOverrideForm,
  jsonToOverrideForm,
  type ExternalSubscription,
  type ProxyProviderConfig,
  type ProxyProviderFormState,
} from './types'

interface ProxyProvidersSectionProps {
  enableProxyProvider: boolean
  isExpanded: boolean
  onExpandedChange: (open: boolean) => void
  isLoading: boolean
  proxyProviderConfigs: ProxyProviderConfig[]
  filteredProxyProviderConfigs: ProxyProviderConfig[]
  externalSubs: ExternalSubscription[]
  userToken: string
  selectedProxyProviderIds: Set<number>
  proxyProviderFilterSubId: number | 'all'
  setProxyProviderFilterSubId: Dispatch<SetStateAction<number | 'all'>>
  setSelectedProxyProviderIds: Dispatch<SetStateAction<Set<number>>>
  batchDeleteDialogOpen: boolean
  setBatchDeleteDialogOpen: Dispatch<SetStateAction<boolean>>
  isBatchDeleting: boolean
  isDeleting: boolean
  isTogglingProcessMode: boolean
  onSelectAllProxyProviders: (checked: boolean) => void
  onSelectProxyProvider: (id: number, checked: boolean) => void
  onToggleProcessMode: (config: ProxyProviderConfig) => void
  onPreviewProxyProvider: (config: ProxyProviderConfig) => void
  onDeleteProxyProvider: (id: number) => void
  onBatchDeleteProxyProviders: (ids: number[]) => void
  onOpenCreateProxyProvider: (form: ProxyProviderFormState) => void
  onOpenEditProxyProvider: (
    config: ProxyProviderConfig,
    sub: ExternalSubscription | null,
    form: ProxyProviderFormState
  ) => void
  onOpenProDialog: () => void
}

export function ProxyProvidersSection({
  enableProxyProvider,
  isExpanded: isProxyProvidersExpanded,
  onExpandedChange: setIsProxyProvidersExpanded,
  isLoading: isProxyProviderConfigsLoading,
  proxyProviderConfigs,
  filteredProxyProviderConfigs,
  externalSubs,
  userToken,
  selectedProxyProviderIds,
  proxyProviderFilterSubId,
  setProxyProviderFilterSubId,
  setSelectedProxyProviderIds,
  batchDeleteDialogOpen,
  setBatchDeleteDialogOpen,
  isBatchDeleting,
  isDeleting,
  isTogglingProcessMode,
  onSelectAllProxyProviders: handleSelectAllProxyProviders,
  onSelectProxyProvider: handleSelectProxyProvider,
  onToggleProcessMode,
  onPreviewProxyProvider: handlePreviewProxyProvider,
  onDeleteProxyProvider,
  onBatchDeleteProxyProviders,
  onOpenCreateProxyProvider,
  onOpenEditProxyProvider,
  onOpenProDialog,
}: ProxyProvidersSectionProps) {
  const [deletingProxyProvider, setDeletingProxyProvider] =
    useState<ProxyProviderConfig | null>(null)

  const toggleProcessModeMutation = {
    isPending: isTogglingProcessMode,
    mutate: onToggleProcessMode,
  }
  const batchDeleteProxyProviderMutation = {
    isPending: isBatchDeleting,
    mutate: onBatchDeleteProxyProviders,
  }

  const pendingEditingConfigRef = useRef<ProxyProviderConfig | null>(null)
  const pendingSelectedSubRef = useRef<ExternalSubscription | null>(null)
  const pendingFormRef = useRef<ProxyProviderFormState | null>(null)

  const setEditingProxyProvider = (config: ProxyProviderConfig | null) => {
    pendingEditingConfigRef.current = config
  }
  const setSelectedExternalSub = (sub: ExternalSubscription | null) => {
    pendingSelectedSubRef.current = sub
  }
  const setProxyProviderForm = (form: ProxyProviderFormState) => {
    pendingFormRef.current = form
  }
  const setProxyProviderDialogOpen = (open: boolean) => {
    if (!open || !pendingFormRef.current) return
    if (pendingEditingConfigRef.current) {
      onOpenEditProxyProvider(
        pendingEditingConfigRef.current,
        pendingSelectedSubRef.current,
        pendingFormRef.current
      )
    } else {
      onOpenCreateProxyProvider(pendingFormRef.current)
    }
  }
  const setProSelectedExternalSub = (_sub: ExternalSubscription | null) => {}
  const setProCreationResults = (_results: any[]) => {}
  const setProxyProviderProDialogOpen = (open: boolean) => {
    if (open) onOpenProDialog()
  }

  return (
    <>
      {/* 代理集合配置 - 仅在启用时显示 */}
      {enableProxyProvider && (
        <Collapsible
          open={isProxyProvidersExpanded}
          onOpenChange={setIsProxyProvidersExpanded}
        >
          <Card>
            <CollapsibleTrigger asChild>
              <CardHeader className='hover:bg-muted/50 cursor-pointer transition-colors'>
                <div className='flex items-center justify-between'>
                  <div>
                    <CardTitle className='text-base'>代理集合配置</CardTitle>
                    <CardDescription>
                      管理 Clash Meta proxy-providers 配置，用于按需加载代理节点
                    </CardDescription>
                  </div>
                  <div className='flex items-center gap-2'>
                    <Badge variant='secondary'>
                      {proxyProviderConfigs.length} 个配置
                    </Badge>
                    {isProxyProvidersExpanded ? (
                      <ChevronUp className='h-4 w-4' />
                    ) : (
                      <ChevronDown className='h-4 w-4' />
                    )}
                  </div>
                </div>
              </CardHeader>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <CardContent className='pt-0'>
                {/* 操作栏 */}
                <div className='mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between'>
                  {/* 左侧：选中状态 */}
                  <div className='flex items-center gap-2'>
                    {selectedProxyProviderIds.size > 0 && (
                      <>
                        <Badge variant='secondary'>
                          {selectedProxyProviderIds.size} 项已选
                        </Badge>
                        <Button
                          size='sm'
                          variant='destructive'
                          onClick={() => setBatchDeleteDialogOpen(true)}
                        >
                          <Trash2 className='mr-1 h-4 w-4' />
                          批量删除
                        </Button>
                      </>
                    )}
                  </div>
                  {/* 右侧：创建按钮 */}
                  <div className='flex flex-col gap-2 sm:flex-row'>
                    <Button
                      size='sm'
                      variant='outline'
                      className='w-full sm:w-auto'
                      onClick={() => {
                        setProSelectedExternalSub(null)
                        setProCreationResults([])
                        setProxyProviderProDialogOpen(true)
                      }}
                    >
                      <Settings className='mr-2 h-4 w-4' />
                      创建代理集合(初级)
                    </Button>
                    <Button
                      size='sm'
                      className='w-full sm:w-auto'
                      onClick={() => {
                        setEditingProxyProvider(null)
                        setSelectedExternalSub(null)
                        setProxyProviderForm({
                          name: '',
                          type: 'http',
                          interval: 3600,
                          proxy: 'DIRECT',
                          size_limit: 0,
                          header_user_agent: 'Clash/v1.18.0',
                          header_authorization: '',
                          health_check_enabled: true,
                          health_check_url:
                            'https://www.gstatic.com/generate_204',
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
                        setProxyProviderDialogOpen(true)
                      }}
                    >
                      <Settings className='mr-2 h-4 w-4' />
                      创建代理集合(高级)
                    </Button>
                  </div>
                </div>
                {/* 订阅筛选按钮 - 点击自动选中/反选该订阅下的所有代理集合 */}
                {externalSubs.length > 0 && (
                  <div className='mb-4 flex flex-wrap gap-2'>
                    <Button
                      size='sm'
                      variant={
                        proxyProviderFilterSubId === 'all'
                          ? 'default'
                          : 'outline'
                      }
                      onClick={() => {
                        setProxyProviderFilterSubId('all')
                        // 切换逻辑：如果已全选则取消，否则选中所有
                        const allIds = new Set(
                          proxyProviderConfigs.map((c) => c.id)
                        )
                        const isAllSelected =
                          proxyProviderConfigs.length > 0 &&
                          proxyProviderConfigs.every((c) =>
                            selectedProxyProviderIds.has(c.id)
                          )
                        if (isAllSelected) {
                          setSelectedProxyProviderIds(new Set())
                        } else {
                          setSelectedProxyProviderIds(allIds)
                        }
                      }}
                    >
                      全部 ({proxyProviderConfigs.length})
                    </Button>
                    {externalSubs.map((sub) => {
                      const subConfigs = proxyProviderConfigs.filter(
                        (c) => c.external_subscription_id === sub.id
                      )
                      if (subConfigs.length === 0) return null
                      const subConfigIds = new Set(subConfigs.map((c) => c.id))
                      // 检查是否已全选该订阅下的配置
                      const isAllSelected =
                        subConfigs.length > 0 &&
                        subConfigs.every((c) =>
                          selectedProxyProviderIds.has(c.id)
                        )
                      return (
                        <Button
                          key={sub.id}
                          size='sm'
                          variant={
                            proxyProviderFilterSubId === sub.id
                              ? 'default'
                              : 'outline'
                          }
                          onClick={() => {
                            setProxyProviderFilterSubId(sub.id)
                            if (isAllSelected) {
                              // 已全选，则取消选中
                              setSelectedProxyProviderIds(new Set())
                            } else {
                              // 未全选，则选中该订阅下的所有配置
                              setSelectedProxyProviderIds(subConfigIds)
                            }
                          }}
                        >
                          {sub.name} ({subConfigs.length})
                        </Button>
                      )
                    })}
                  </div>
                )}
                {isProxyProviderConfigsLoading ? (
                  <div className='text-muted-foreground py-4 text-center'>
                    加载中...
                  </div>
                ) : filteredProxyProviderConfigs.length === 0 ? (
                  <div className='text-muted-foreground py-8 text-center'>
                    <p>暂无代理集合配置</p>
                    <p className='mt-1 text-sm'>
                      点击上方按钮创建你的第一个代理集合
                    </p>
                  </div>
                ) : (
                  <DataTable
                    data={filteredProxyProviderConfigs}
                    getRowKey={(config) => config.id}
                    columns={
                      [
                        {
                          header: (
                            <Checkbox
                              checked={
                                filteredProxyProviderConfigs.length > 0 &&
                                filteredProxyProviderConfigs.every((c) =>
                                  selectedProxyProviderIds.has(c.id)
                                )
                              }
                              onCheckedChange={handleSelectAllProxyProviders}
                              aria-label='全选'
                            />
                          ),
                          cell: (config) => (
                            <Checkbox
                              checked={selectedProxyProviderIds.has(config.id)}
                              onCheckedChange={(checked) =>
                                handleSelectProxyProvider(
                                  config.id,
                                  checked as boolean
                                )
                              }
                              aria-label={`选择 ${config.name}`}
                            />
                          ),
                          width: '40px',
                          cellClassName: 'text-center',
                          headerClassName: 'text-center',
                        },
                        {
                          header: '名称',
                          cell: (config) => (
                            <div className='font-medium'>{config.name}</div>
                          ),
                        },
                        {
                          header: '关联订阅',
                          cell: (config) => {
                            const sub = externalSubs.find(
                              (s) => s.id === config.external_subscription_id
                            )
                            return sub ? (
                              <Badge variant='outline'>{sub.name}</Badge>
                            ) : (
                              <span className='text-muted-foreground'>
                                未知
                              </span>
                            )
                          },
                        },
                        {
                          header: '处理模式',
                          cell: (config) => (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant='ghost'
                                  size='sm'
                                  className='h-auto p-0.5'
                                  onClick={() =>
                                    toggleProcessModeMutation.mutate(config)
                                  }
                                  disabled={toggleProcessModeMutation.isPending}
                                >
                                  <Badge
                                    variant={
                                      config.process_mode === 'mmw'
                                        ? 'default'
                                        : 'secondary'
                                    }
                                    className='cursor-pointer hover:opacity-80'
                                  >
                                    {config.process_mode === 'mmw'
                                      ? '妙妙屋处理'
                                      : '客户端处理'}
                                  </Badge>
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>
                                点击切换为
                                {config.process_mode === 'mmw'
                                  ? '客户端处理'
                                  : '妙妙屋处理'}
                              </TooltipContent>
                            </Tooltip>
                          ),
                          headerClassName: 'text-center',
                          cellClassName: 'text-center',
                        },
                        {
                          header: '过滤规则',
                          cell: (config) => (
                            <div className='text-muted-foreground max-w-[150px] truncate text-xs'>
                              {config.filter ||
                              config.exclude_filter ||
                              config.exclude_type ? (
                                <span>
                                  {config.filter && `保留: ${config.filter}`}
                                  {config.exclude_filter &&
                                    ` 排除: ${config.exclude_filter}`}
                                  {config.exclude_type &&
                                    ` 类型: ${config.exclude_type}`}
                                </span>
                              ) : (
                                '-'
                              )}
                            </div>
                          ),
                        },
                        {
                          header: '操作',
                          cell: (config) => (
                            <div className='flex items-center gap-1'>
                              {config.process_mode === 'mmw' && (
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button
                                      variant='ghost'
                                      size='sm'
                                      aria-label={`预览 ${config.name} 处理结果`}
                                      onClick={() =>
                                        handlePreviewProxyProvider(config)
                                      }
                                    >
                                      <Eye className='h-4 w-4' />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent>预览处理结果</TooltipContent>
                                </Tooltip>
                              )}
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant='ghost'
                                    size='sm'
                                    aria-label={`编辑代理集合 ${config.name}`}
                                    onClick={() => {
                                      // 编辑配置
                                      setEditingProxyProvider(config)
                                      const sub = externalSubs.find(
                                        (s) =>
                                          s.id ===
                                          config.external_subscription_id
                                      )
                                      setSelectedExternalSub(sub || null)
                                      // 解析 header JSON
                                      let headerUserAgent = 'Clash/v1.18.0'
                                      let headerAuthorization = ''
                                      if (config.header) {
                                        try {
                                          const headerObj = JSON.parse(
                                            config.header
                                          )
                                          if (headerObj['User-Agent']) {
                                            headerUserAgent = Array.isArray(
                                              headerObj['User-Agent']
                                            )
                                              ? headerObj['User-Agent'].join(
                                                  ', '
                                                )
                                              : headerObj['User-Agent']
                                          }
                                          if (headerObj['Authorization']) {
                                            headerAuthorization = Array.isArray(
                                              headerObj['Authorization']
                                            )
                                              ? headerObj['Authorization'][0]
                                              : headerObj['Authorization']
                                          }
                                        } catch {
                                          // Ignore invalid JSON header
                                        }
                                      }
                                      setProxyProviderForm({
                                        name: config.name,
                                        type: config.type,
                                        interval: config.interval,
                                        proxy: config.proxy,
                                        size_limit: config.size_limit,
                                        header_user_agent: headerUserAgent,
                                        header_authorization:
                                          headerAuthorization,
                                        health_check_enabled:
                                          config.health_check_enabled,
                                        health_check_url:
                                          config.health_check_url,
                                        health_check_interval:
                                          config.health_check_interval,
                                        health_check_timeout:
                                          config.health_check_timeout,
                                        health_check_lazy:
                                          config.health_check_lazy,
                                        health_check_expected_status:
                                          config.health_check_expected_status,
                                        filter: config.filter,
                                        exclude_filter: config.exclude_filter,
                                        exclude_type: config.exclude_type
                                          ? config.exclude_type
                                              .split(',')
                                              .map((s) => s.trim())
                                          : [],
                                        override: jsonToOverrideForm(
                                          config.override
                                        ),
                                        process_mode: config.process_mode as
                                          | 'client'
                                          | 'mmw',
                                      })
                                      setProxyProviderDialogOpen(true)
                                    }}
                                  >
                                    <Edit className='h-4 w-4' />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>编辑配置</TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant='ghost'
                                    size='sm'
                                    aria-label={`复制代理集合 ${config.name} 配置`}
                                    onClick={() => {
                                      // 复制 YAML 配置
                                      const sub = externalSubs.find(
                                        (s) =>
                                          s.id ===
                                          config.external_subscription_id
                                      )
                                      if (!sub) return
                                      setSelectedExternalSub(sub)
                                      // 解析 header
                                      let headerUserAgent = ''
                                      let headerAuthorization = ''
                                      if (config.header) {
                                        try {
                                          const headerObj = JSON.parse(
                                            config.header
                                          )
                                          if (headerObj['User-Agent']) {
                                            headerUserAgent = Array.isArray(
                                              headerObj['User-Agent']
                                            )
                                              ? headerObj['User-Agent'].join(
                                                  ', '
                                                )
                                              : headerObj['User-Agent']
                                          }
                                          if (headerObj['Authorization']) {
                                            headerAuthorization = Array.isArray(
                                              headerObj['Authorization']
                                            )
                                              ? headerObj['Authorization'][0]
                                              : headerObj['Authorization']
                                          }
                                        } catch {
                                          // Ignore invalid JSON header
                                        }
                                      }
                                      // 生成 YAML
                                      const isClientMode =
                                        config.process_mode === 'client'
                                      const yamlConfig: Record<string, any> = {
                                        type: config.type,
                                        path: `./proxy_providers/${config.name}.yaml`,
                                        interval: config.interval,
                                      }
                                      if (isClientMode) {
                                        yamlConfig.url = sub.url
                                      } else {
                                        const baseUrl =
                                          typeof window !== 'undefined'
                                            ? window.location.origin
                                            : ''
                                        yamlConfig.url = `${baseUrl}/api/proxy-provider/${config.id}?token=${userToken}`
                                      }
                                      if (
                                        config.proxy &&
                                        config.proxy !== 'DIRECT'
                                      ) {
                                        yamlConfig.proxy = config.proxy
                                      }
                                      if (config.size_limit > 0) {
                                        yamlConfig['size-limit'] =
                                          config.size_limit
                                      }
                                      if (
                                        headerUserAgent ||
                                        headerAuthorization
                                      ) {
                                        yamlConfig.header = {}
                                        if (headerUserAgent) {
                                          yamlConfig.header['User-Agent'] =
                                            headerUserAgent
                                              .split(',')
                                              .map((s) => s.trim())
                                        }
                                        if (headerAuthorization) {
                                          yamlConfig.header['Authorization'] = [
                                            headerAuthorization,
                                          ]
                                        }
                                      }
                                      if (config.health_check_enabled) {
                                        yamlConfig['health-check'] = {
                                          enable: true,
                                          url: config.health_check_url,
                                          interval:
                                            config.health_check_interval,
                                          timeout: config.health_check_timeout,
                                          lazy: config.health_check_lazy,
                                          'expected-status':
                                            config.health_check_expected_status,
                                        }
                                      }
                                      if (isClientMode) {
                                        if (config.filter)
                                          yamlConfig.filter = config.filter
                                        if (config.exclude_filter)
                                          yamlConfig['exclude-filter'] =
                                            config.exclude_filter
                                        if (config.exclude_type)
                                          yamlConfig['exclude-type'] =
                                            config.exclude_type
                                        if (config.override) {
                                          try {
                                            yamlConfig.override = JSON.parse(
                                              config.override
                                            )
                                          } catch {
                                            // Ignore invalid JSON override
                                          }
                                        }
                                      }
                                      const yamlObj: Record<string, any> = {}
                                      yamlObj[config.name] = yamlConfig
                                      const yamlStr = dumpYAML(yamlObj, {
                                        indent: 2,
                                        lineWidth: -1,
                                      })
                                      navigator.clipboard.writeText(yamlStr)
                                      toast.success('配置已复制到剪贴板')
                                    }}
                                  >
                                    <Copy className='h-4 w-4' />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>复制配置</TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant='ghost'
                                    size='sm'
                                    className='text-destructive hover:text-destructive'
                                    aria-label={`删除代理集合 ${config.name}`}
                                    onClick={() =>
                                      setDeletingProxyProvider(config)
                                    }
                                  >
                                    <Trash2 className='h-4 w-4' />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>删除配置</TooltipContent>
                              </Tooltip>
                            </div>
                          ),
                          headerClassName: 'text-center',
                          cellClassName: 'text-center',
                          width: '120px',
                        },
                      ] as DataTableColumn<ProxyProviderConfig>[]
                    }
                    mobileCard={{
                      header: (config) => (
                        <div className='mb-1 flex items-center justify-between gap-2'>
                          <div className='flex min-w-0 flex-1 items-center gap-2'>
                            <Checkbox
                              checked={selectedProxyProviderIds.has(config.id)}
                              onCheckedChange={(checked) =>
                                handleSelectProxyProvider(
                                  config.id,
                                  checked as boolean
                                )
                              }
                              onClick={(e) => e.stopPropagation()}
                              aria-label={`选择 ${config.name}`}
                              className='shrink-0'
                            />
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant='ghost'
                                  size='sm'
                                  className='h-auto shrink-0 p-0'
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    toggleProcessModeMutation.mutate(config)
                                  }}
                                  disabled={toggleProcessModeMutation.isPending}
                                >
                                  <Badge
                                    variant={
                                      config.process_mode === 'mmw'
                                        ? 'default'
                                        : 'secondary'
                                    }
                                    className='cursor-pointer hover:opacity-80'
                                  >
                                    {config.process_mode === 'mmw'
                                      ? '妙妙屋'
                                      : '客户端'}
                                  </Badge>
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>
                                点击切换为
                                {config.process_mode === 'mmw'
                                  ? '客户端处理'
                                  : '妙妙屋处理'}
                              </TooltipContent>
                            </Tooltip>
                            <div className='truncate text-sm font-medium'>
                              {config.name}
                            </div>
                          </div>
                          <div className='flex items-center gap-1'>
                            {config.process_mode === 'mmw' && (
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant='outline'
                                    size='icon'
                                    className='size-8 shrink-0'
                                    aria-label={`预览 ${config.name} 处理结果`}
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      handlePreviewProxyProvider(config)
                                    }}
                                  >
                                    <Eye className='size-4' />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>预览处理结果</TooltipContent>
                              </Tooltip>
                            )}
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant='outline'
                                  size='icon'
                                  className='size-8 shrink-0'
                                  aria-label={`编辑代理集合 ${config.name}`}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    // 编辑
                                    setEditingProxyProvider(config)
                                    const sub = externalSubs.find(
                                      (s) =>
                                        s.id === config.external_subscription_id
                                    )
                                    setSelectedExternalSub(sub || null)
                                    let headerUserAgent = 'Clash/v1.18.0'
                                    let headerAuthorization = ''
                                    if (config.header) {
                                      try {
                                        const headerObj = JSON.parse(
                                          config.header
                                        )
                                        if (headerObj['User-Agent']) {
                                          headerUserAgent = Array.isArray(
                                            headerObj['User-Agent']
                                          )
                                            ? headerObj['User-Agent'].join(', ')
                                            : headerObj['User-Agent']
                                        }
                                        if (headerObj['Authorization']) {
                                          headerAuthorization = Array.isArray(
                                            headerObj['Authorization']
                                          )
                                            ? headerObj['Authorization'][0]
                                            : headerObj['Authorization']
                                        }
                                      } catch {
                                        // Ignore invalid JSON header
                                      }
                                    }
                                    setProxyProviderForm({
                                      name: config.name,
                                      type: config.type,
                                      interval: config.interval,
                                      proxy: config.proxy,
                                      size_limit: config.size_limit,
                                      header_user_agent: headerUserAgent,
                                      header_authorization: headerAuthorization,
                                      health_check_enabled:
                                        config.health_check_enabled,
                                      health_check_url: config.health_check_url,
                                      health_check_interval:
                                        config.health_check_interval,
                                      health_check_timeout:
                                        config.health_check_timeout,
                                      health_check_lazy:
                                        config.health_check_lazy,
                                      health_check_expected_status:
                                        config.health_check_expected_status,
                                      filter: config.filter,
                                      exclude_filter: config.exclude_filter,
                                      exclude_type: config.exclude_type
                                        ? config.exclude_type
                                            .split(',')
                                            .map((s) => s.trim())
                                        : [],
                                      override: jsonToOverrideForm(
                                        config.override
                                      ),
                                      process_mode: config.process_mode as
                                        | 'client'
                                        | 'mmw',
                                    })
                                    setProxyProviderDialogOpen(true)
                                  }}
                                >
                                  <Edit className='size-4' />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>编辑配置</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant='outline'
                                  size='icon'
                                  className='text-destructive size-8 shrink-0'
                                  aria-label={`删除代理集合 ${config.name}`}
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setDeletingProxyProvider(config)
                                  }}
                                >
                                  <Trash2 className='size-4' />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>删除配置</TooltipContent>
                            </Tooltip>
                          </div>
                        </div>
                      ),
                      fields: [
                        {
                          label: '关联订阅',
                          value: (config) => {
                            const sub = externalSubs.find(
                              (s) => s.id === config.external_subscription_id
                            )
                            return sub?.name || '未知'
                          },
                        },
                        {
                          label: '过滤规则',
                          value: (config) =>
                            config.filter ||
                            config.exclude_filter ||
                            config.exclude_type ||
                            '-',
                        },
                      ],
                    }}
                  />
                )}
              </CardContent>
            </CollapsibleContent>
          </Card>
        </Collapsible>
      )}

      <ConfirmDialog
        open={deletingProxyProvider !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingProxyProvider(null)
        }}
        title='确认删除'
        desc={`确定要删除代理集合配置 "${deletingProxyProvider?.name ?? ''}" 吗？此操作无法撤销。`}
        cancelBtnText='取消'
        confirmText='删除'
        destructive
        isLoading={isDeleting}
        handleConfirm={() => {
          if (deletingProxyProvider) {
            onDeleteProxyProvider(deletingProxyProvider.id)
            setDeletingProxyProvider(null)
          }
        }}
      />

      <ConfirmDialog
        open={batchDeleteDialogOpen}
        onOpenChange={setBatchDeleteDialogOpen}
        title='确认批量删除'
        desc={`确定要删除选中的 ${selectedProxyProviderIds.size} 个代理集合配置吗？此操作无法撤销。`}
        cancelBtnText='取消'
        confirmText='确认删除'
        destructive
        isLoading={batchDeleteProxyProviderMutation.isPending}
        handleConfirm={() => {
          batchDeleteProxyProviderMutation.mutate(
            Array.from(selectedProxyProviderIds)
          )
        }}
      />
    </>
  )
}
