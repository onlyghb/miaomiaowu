import { type ReactNode, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { CircleHelp, Settings } from 'lucide-react'
import { toast } from 'sonner'
import { useAuthStore } from '@/stores/auth-store'
import { api } from '@/lib/api'
import {
  getApiErrorMessage,
  handleServerError,
} from '@/lib/handle-server-error'
import { useProfileQuery } from '@/lib/profile'
import { requireAdmin } from '@/lib/route-guards'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { NodeProbePanel } from '@/components/node-probe-dialog'
import { QueryCardState } from '@/components/query-card-state'
import { QueryErrorAlert } from '@/components/query-error-alert'
import { AutoBackupCard } from '@/components/system-settings/auto-backup-card'
import { BooleanSettingCard } from '@/components/system-settings/boolean-setting-card'
import { NavMenuCard } from '@/components/system-settings/nav-menu-card'
import { NotifyChannelsCard } from '@/components/system-settings/notify-channels-card'
import { PanelWallpaperCard } from '@/components/system-settings/panel-wallpaper-card'

const CA_CERT_NO_PIN_QUERY_KEY = ['ca-cert-no-pin'] as const
const PWA_SETTING_QUERY_KEY = ['pwa-setting'] as const

// 系统设置分选项卡:订阅同步 / 功能 / 安全 / 高级 / 节点探测 / 外观
const SETTINGS_TABS = [
  { value: 'sub', label: '订阅同步' },
  { value: 'features', label: '功能' },
  { value: 'security', label: '安全' },
  { value: 'advanced', label: '高级' },
  { value: 'probe', label: '节点探测' },
  { value: 'appearance', label: '外观' },
] as const

type MatchRule =
  | 'node_name'
  | 'server_port'
  | 'type_server_port'
  | 'type_server_port_cred'

type SyncScope = 'saved_only' | 'all'

type NotifyEventKey =
  | 'notify_subscribe_fetch'
  | 'notify_login'
  | 'notify_ip_ban'
  | 'notify_silent_mode'
  | 'notify_expiry'
  | 'notify_node_probe_offline'
  | 'notify_node_probe_online'

type SecurityNumberFieldKey =
  | 'login_rate_max_attempts'
  | 'login_rate_window'
  | 'login_rate_lock_duration'
  | 'brute_force_max_failures'
  | 'brute_force_window'
  | 'brute_force_block_duration'
  | 'sub_rate_limit_max'
  | 'sub_rate_limit_window'

interface RadioOption<T extends string> {
  value: T
  id: string
  label: string
}

interface SecurityNumberField {
  key: SecurityNumberFieldKey
  label: string
  fallback: number
}

const NOTIFY_EVENT_OPTIONS: ReadonlyArray<{
  key: NotifyEventKey
  id: string
  label: string
}> = [
  {
    key: 'notify_subscribe_fetch',
    id: 'notify-subscribe-fetch',
    label: '订阅获取通知',
  },
  { key: 'notify_login', id: 'notify-login', label: '登录通知' },
  { key: 'notify_ip_ban', id: 'notify-ip-ban', label: 'IP 封禁通知' },
  {
    key: 'notify_silent_mode',
    id: 'notify-silent-mode',
    label: '静默模式通知',
  },
  { key: 'notify_expiry', id: 'notify-expiry', label: '订阅到期通知' },
  // 节点探测上下线:探测判定节点连不上/恢复时推送
  {
    key: 'notify_node_probe_offline',
    id: 'notify-node-probe-offline',
    label: '节点探测离线',
  },
  {
    key: 'notify_node_probe_online',
    id: 'notify-node-probe-online',
    label: '节点探测恢复',
  },
]

const MATCH_RULE_OPTIONS: ReadonlyArray<RadioOption<MatchRule>> = [
  { value: 'node_name', id: 'match-node-name', label: '节点名称' },
  { value: 'server_port', id: 'match-server-port', label: '服务器:端口' },
  {
    value: 'type_server_port',
    id: 'match-type-server-port',
    label: '类型:服务器:端口',
  },
  {
    value: 'type_server_port_cred',
    id: 'match-type-server-port-cred',
    label: '类型:服务器:端口:凭据',
  },
]

const SYNC_SCOPE_OPTIONS: ReadonlyArray<RadioOption<SyncScope>> = [
  { value: 'saved_only', id: 'sync-saved-only', label: '仅同步已保存节点' },
  { value: 'all', id: 'sync-all', label: '同步所有节点' },
]

const LOGIN_RATE_FIELDS: ReadonlyArray<SecurityNumberField> = [
  { key: 'login_rate_max_attempts', label: '最大尝试次数', fallback: 5 },
  { key: 'login_rate_window', label: '时间窗口 (分钟)', fallback: 60 },
  { key: 'login_rate_lock_duration', label: '锁定时长 (分钟)', fallback: 60 },
]

const BRUTE_FORCE_FIELDS: ReadonlyArray<SecurityNumberField> = [
  { key: 'brute_force_max_failures', label: '最大失败次数', fallback: 5 },
  { key: 'brute_force_window', label: '统计窗口 (分钟)', fallback: 1440 },
  {
    key: 'brute_force_block_duration',
    label: '封禁时长 (分钟)',
    fallback: 1440,
  },
]

const SUB_RATE_LIMIT_FIELDS: ReadonlyArray<SecurityNumberField> = [
  { key: 'sub_rate_limit_max', label: '最大请求次数', fallback: 30 },
  { key: 'sub_rate_limit_window', label: '时间窗口 (分钟)', fallback: 120 },
]

interface NotifyConfig {
  notify_enabled: boolean
  telegram_bot_token: string
  telegram_chat_id: string
  notify_subscribe_fetch: boolean
  notify_login: boolean
  notify_ip_ban: boolean
  notify_silent_mode: boolean
  notify_expiry: boolean
  notify_node_probe_offline: boolean
  notify_node_probe_online: boolean
}

interface UserConfig {
  force_sync_external: boolean
  match_rule: MatchRule
  sync_scope: SyncScope
  keep_node_name: boolean
  cache_expire_minutes: number
  enable_short_link: boolean
  client_compatibility_mode: boolean
  silent_mode: boolean
  silent_mode_timeout: number
  node_name_filter: string
  append_sub_info: boolean
  enable_sub_info_nodes: boolean
  sub_info_v2ray_only: boolean
  sub_info_expire_prefix: string
  sub_info_traffic_prefix: string
  enable_sub_traffic_header: boolean
  login_rate_max_attempts: number
  login_rate_window: number
  login_rate_lock_duration: number
  brute_force_enabled: boolean
  brute_force_max_failures: number
  brute_force_window: number
  brute_force_block_duration: number
  sub_rate_limit_enabled: boolean
  sub_rate_limit_max: number
  sub_rate_limit_window: number
  skip_local_ip: boolean
  block_unknown_subscription_ua: boolean
}

export const Route = createFileRoute('/system-settings')({
  beforeLoad: async ({ context }) => {
    await requireAdmin(context.queryClient, {
      missingTokenRedirect: '/login',
      errorRedirect: '/login',
      nonAdminRedirect: '/subscription',
      fetchMode: 'fetch',
    })
  },
  component: SystemSettingsPage,
})

const DEFAULT_NOTIFY_CONFIG: NotifyConfig = {
  notify_enabled: false,
  telegram_bot_token: '',
  telegram_chat_id: '',
  notify_subscribe_fetch: true,
  notify_login: true,
  notify_ip_ban: true,
  notify_silent_mode: true,
  notify_expiry: true,
  notify_node_probe_offline: false,
  notify_node_probe_online: false,
}

function SettingTooltipLabel({
  htmlFor,
  label,
  labelClassName,
  tooltip,
  side = 'right',
  leading,
}: {
  htmlFor: string
  label: string
  labelClassName?: string
  tooltip: ReactNode
  side?: 'right' | 'top'
  leading?: ReactNode
}) {
  return (
    <div className='flex items-center gap-2'>
      {leading}
      <Label htmlFor={htmlFor} className={labelClassName}>
        {label}
      </Label>
      <Tooltip>
        <TooltipTrigger asChild>
          <CircleHelp className='text-muted-foreground h-4 w-4 cursor-help' />
        </TooltipTrigger>
        <TooltipContent side={side} className='max-w-xs'>
          <p>{tooltip}</p>
        </TooltipContent>
      </Tooltip>
    </div>
  )
}

function RadioOptionList<T extends string>({
  value,
  options,
  disabled,
  onValueChange,
}: {
  value: T
  options: ReadonlyArray<RadioOption<T>>
  disabled: boolean
  onValueChange: (value: T) => void
}) {
  return (
    <RadioGroup
      value={value}
      onValueChange={(nextValue) => onValueChange(nextValue as T)}
      disabled={disabled}
      className='flex flex-wrap gap-4'
    >
      {options.map((option) => (
        <div key={option.value} className='flex items-center space-x-2'>
          <RadioGroupItem value={option.value} id={option.id} />
          <Label htmlFor={option.id} className='cursor-pointer font-normal'>
            {option.label}
          </Label>
        </div>
      ))}
    </RadioGroup>
  )
}

function SecurityNumberFieldGrid({
  fields,
  gridClassName,
  config,
  disabled,
  onPatch,
}: {
  fields: ReadonlyArray<SecurityNumberField>
  gridClassName: 'sm:grid-cols-2' | 'sm:grid-cols-3'
  config: UserConfig
  disabled: boolean
  onPatch: (patch: Partial<UserConfig>) => void
}) {
  return (
    <div className={`grid grid-cols-1 gap-3 ${gridClassName}`}>
      {fields.map((field) => (
        <div key={field.key} className='space-y-1'>
          <Label className='text-xs'>{field.label}</Label>
          <Input
            type='number'
            min={1}
            value={config[field.key]}
            onChange={(e) =>
              onPatch({
                [field.key]: Number(e.target.value) || field.fallback,
              })
            }
            disabled={disabled}
          />
        </div>
      ))}
    </div>
  )
}

function SystemSettingsPage() {
  const queryClient = useQueryClient()
  const { auth } = useAuthStore()
  const [settingsTab, setSettingsTab] = useState<string>('sub')
  const [configDraft, setConfigDraft] = useState<Partial<UserConfig>>({})
  const [notifyDraft, setNotifyDraft] = useState<Partial<NotifyConfig>>({})

  const { data: profile } = useProfileQuery()

  const isAdmin = Boolean(profile?.is_admin)
  const canAccessAdmin = Boolean(isAdmin && auth.accessToken)

  // Notify config query
  const {
    data: notifyConfigData,
    isError: isNotifyError,
    isFetching: isNotifyFetching,
    refetch: refetchNotify,
  } = useQuery({
    queryKey: ['notify-config'],
    queryFn: async () => {
      const response = await api.get('/api/admin/notify-config')
      return response.data as NotifyConfig
    },
    enabled: canAccessAdmin,
    staleTime: 5 * 60 * 1000,
  })

  const notifyConfig: NotifyConfig = {
    ...DEFAULT_NOTIFY_CONFIG,
    ...notifyConfigData,
    ...notifyDraft,
  }

  const updateNotifyMutation = useMutation({
    mutationFn: async (data: NotifyConfig) => {
      await api.put('/api/admin/notify-config', data)
    },
    onSuccess: async (_data, variables) => {
      queryClient.setQueryData(['notify-config'], variables)
      setNotifyDraft({})
      await queryClient.invalidateQueries({ queryKey: ['notify-config'] })
      toast.success('通知配置已更新')
    },
    onError: (error) => {
      handleServerError(error)
      toast.error('更新通知配置失败')
    },
  })

  const testNotifyMutation = useMutation({
    mutationFn: async () => {
      await api.post('/api/admin/notify-config/test')
    },
    onSuccess: () => {
      toast.success('测试通知已发送')
    },
    onError: (error) => {
      handleServerError(error)
      toast.error('发送测试通知失败')
    },
  })

  const saveNotifyConfig = (updates: Partial<NotifyConfig>) => {
    const newConfig = { ...notifyConfig, ...updates }
    setNotifyDraft((prev) => ({ ...prev, ...updates }))
    updateNotifyMutation.mutate(newConfig)
  }

  const {
    data: userConfig,
    isLoading: loadingConfig,
    isError: isConfigError,
    isFetching: isConfigFetching,
    refetch: refetchConfig,
  } = useQuery({
    queryKey: ['user-config'],
    queryFn: async () => {
      const response = await api.get('/api/user/config')
      return response.data as UserConfig
    },
    enabled: Boolean(auth.accessToken),
    staleTime: 5 * 60 * 1000,
  })

  const resolvedConfig: UserConfig = {
    force_sync_external: userConfig?.force_sync_external ?? false,
    match_rule: userConfig?.match_rule || 'node_name',
    sync_scope: userConfig?.sync_scope || 'saved_only',
    keep_node_name: userConfig ? userConfig.keep_node_name !== false : true,
    cache_expire_minutes: userConfig?.cache_expire_minutes ?? 0,
    enable_short_link: userConfig?.enable_short_link || false,
    client_compatibility_mode: userConfig?.client_compatibility_mode || false,
    silent_mode: userConfig?.silent_mode || false,
    silent_mode_timeout: userConfig?.silent_mode_timeout || 15,
    node_name_filter:
      userConfig?.node_name_filter ?? '剩余|流量|到期|订阅|时间|重置',
    append_sub_info: userConfig?.append_sub_info || false,
    enable_sub_info_nodes: userConfig?.enable_sub_info_nodes || false,
    sub_info_v2ray_only: userConfig?.sub_info_v2ray_only || false,
    sub_info_expire_prefix: userConfig?.sub_info_expire_prefix || '📅过期时间',
    sub_info_traffic_prefix:
      userConfig?.sub_info_traffic_prefix || '⌛剩余流量',
    enable_sub_traffic_header: userConfig
      ? userConfig.enable_sub_traffic_header !== false
      : true,
    login_rate_max_attempts: userConfig?.login_rate_max_attempts || 5,
    login_rate_window: userConfig?.login_rate_window || 60,
    login_rate_lock_duration: userConfig?.login_rate_lock_duration || 60,
    brute_force_enabled: userConfig
      ? userConfig.brute_force_enabled !== false
      : true,
    brute_force_max_failures: userConfig?.brute_force_max_failures || 5,
    brute_force_window: userConfig?.brute_force_window || 1440,
    brute_force_block_duration: userConfig?.brute_force_block_duration || 1440,
    sub_rate_limit_enabled: userConfig
      ? userConfig.sub_rate_limit_enabled !== false
      : true,
    sub_rate_limit_max: userConfig?.sub_rate_limit_max || 30,
    sub_rate_limit_window: userConfig?.sub_rate_limit_window || 120,
    skip_local_ip: userConfig ? userConfig.skip_local_ip !== false : true,
    block_unknown_subscription_ua:
      userConfig?.block_unknown_subscription_ua === true,
    ...configDraft,
  }

  const patchConfigDraft = (patch: Partial<UserConfig>) => {
    setConfigDraft((prev) => ({ ...prev, ...patch }))
  }

  const updateConfigMutation = useMutation({
    mutationFn: async (data: UserConfig) => {
      await api.put('/api/user/config', data)
    },
    onSuccess: async (_data, variables) => {
      // 当短链接开关状态改变时，刷新订阅列表以更新链接显示
      if (variables.enable_short_link !== resolvedConfig.enable_short_link) {
        queryClient.invalidateQueries({ queryKey: ['user-subscriptions'] })
      }
      queryClient.setQueryData(['user-config'], variables)
      setConfigDraft({})
      await queryClient.invalidateQueries({ queryKey: ['user-config'] })
      toast.success('设置已更新')
    },
    onError: (error) => {
      handleServerError(error)
      toast.error('更新设置失败')
    },
  })

  const isConfigBusy = loadingConfig || updateConfigMutation.isPending

  // 通用的更新配置方法
  const updateConfig = (updates: Partial<UserConfig>) => {
    updateConfigMutation.mutate({
      ...resolvedConfig,
      ...updates,
    })
  }

  return (
    <div className='bg-background min-h-svh'>
      <main className='mx-auto w-full max-w-4xl px-4 py-8 pt-24 sm:px-6'>
        <section className='space-y-2'>
          <h1 className='text-3xl font-semibold tracking-tight'>系统设置</h1>
          <p className='text-muted-foreground'>
            管理订阅同步、功能、安全、高级、节点探测与界面外观。
          </p>
        </section>

        {(isConfigError || isNotifyError) && (
          <QueryErrorAlert
            className='mt-6'
            title='加载系统设置失败'
            description='部分系统配置未能加载，请检查网络连接后重试。'
            isRetrying={isConfigFetching || isNotifyFetching}
            onRetry={() => {
              if (isConfigError) void refetchConfig()
              if (isNotifyError) void refetchNotify()
            }}
          />
        )}

        <Tabs
          value={settingsTab}
          onValueChange={setSettingsTab}
          className='mt-8'
        >
          {/* 移动端:下拉切换选项卡(省空间) */}
          <div className='mb-4 sm:hidden'>
            <Select value={settingsTab} onValueChange={setSettingsTab}>
              <SelectTrigger className='w-full'>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SETTINGS_TABS.map((tt) => (
                  <SelectItem key={tt.value} value={tt.value}>
                    {tt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {/* 桌面:选项卡(空间不够自动换行) */}
          <TabsList className='mb-6 hidden h-auto w-full flex-wrap sm:flex'>
            {SETTINGS_TABS.map((tt) => (
              <TabsTrigger key={tt.value} value={tt.value}>
                {tt.label}
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value='sub' className='space-y-6'>
            {/* 外部订阅同步设置 */}
            <Card>
              <CardHeader className='pb-4'>
                <CardTitle>外部订阅同步设置</CardTitle>
                <CardDescription>配置外部订阅的同步行为</CardDescription>
              </CardHeader>
              <CardContent className='space-y-4'>
                <div className='flex items-center justify-between'>
                  <SettingTooltipLabel
                    htmlFor='append-sub-info'
                    label='节点名称追加订阅信息'
                    labelClassName='cursor-pointer'
                    side='right'
                    tooltip='开启后，同步外部订阅时在节点名称后追加剩余流量和剩余天数，例如：节点名 398.22GB📊 26Days⏳'
                  />
                  <Switch
                    id='append-sub-info'
                    checked={resolvedConfig.append_sub_info}
                    onCheckedChange={(checked) =>
                      updateConfig({ append_sub_info: checked })
                    }
                    disabled={isConfigBusy}
                  />
                </div>

                <div className='space-y-2 border-t pt-3'>
                  <SettingTooltipLabel
                    htmlFor='node-name-filter'
                    label='节点名称过滤'
                    side='right'
                    tooltip='使用正则表达式过滤节点名称，匹配的节点将被排除。留空则不过滤。'
                  />
                  <Input
                    id='node-name-filter'
                    value={resolvedConfig.node_name_filter}
                    onChange={(e) =>
                      patchConfigDraft({ node_name_filter: e.target.value })
                    }
                    onBlur={() =>
                      updateConfig({
                        node_name_filter: resolvedConfig.node_name_filter,
                      })
                    }
                    disabled={isConfigBusy}
                    placeholder='剩余|流量|到期|订阅|时间|重置'
                  />
                  <p className='text-muted-foreground text-xs'>
                    正则表达式，匹配的节点将在同步时被过滤掉
                  </p>
                </div>

                <div className='flex items-center justify-between border-t pt-3'>
                  <SettingTooltipLabel
                    htmlFor='force-sync-external'
                    label='外部订阅同步设置'
                    labelClassName='cursor-pointer'
                    side='right'
                    tooltip='开启后，从订阅链接获取订阅时将重新获取外部订阅链接的最新节点'
                  />
                  <Switch
                    id='force-sync-external'
                    checked={resolvedConfig.force_sync_external}
                    onCheckedChange={(checked) =>
                      updateConfig({ force_sync_external: checked })
                    }
                    disabled={isConfigBusy}
                  />
                </div>

                {resolvedConfig.force_sync_external && (
                  <div className='bg-muted/30 -mx-6 space-y-4 rounded-b-lg border-t px-6 py-4 pt-3'>
                    <div className='space-y-2'>
                      <Label>匹配规则</Label>
                      <RadioOptionList
                        value={resolvedConfig.match_rule}
                        options={MATCH_RULE_OPTIONS}
                        disabled={isConfigBusy}
                        onValueChange={(value) => {
                          patchConfigDraft({ match_rule: value })
                          updateConfig({ match_rule: value })
                        }}
                      />
                    </div>

                    <div className='border-border/50 space-y-2 border-t pt-3'>
                      <Label>同步范围</Label>
                      <RadioOptionList
                        value={resolvedConfig.sync_scope}
                        options={SYNC_SCOPE_OPTIONS}
                        disabled={isConfigBusy}
                        onValueChange={(value) => {
                          patchConfigDraft({ sync_scope: value })
                          updateConfig({ sync_scope: value })
                        }}
                      />
                    </div>

                    <div className='border-border/50 flex items-center justify-between border-t pt-3'>
                      <SettingTooltipLabel
                        htmlFor='keep-node-name'
                        label='保留当前节点名称'
                        labelClassName='cursor-pointer'
                        side='right'
                        tooltip='开启后，同步时保留数据库中的节点名称，不使用外部订阅的节点名称'
                      />
                      <Switch
                        id='keep-node-name'
                        checked={resolvedConfig.keep_node_name}
                        onCheckedChange={(checked) => {
                          patchConfigDraft({ keep_node_name: checked })
                          updateConfig({ keep_node_name: checked })
                        }}
                        disabled={isConfigBusy}
                      />
                    </div>

                    <div className='border-border/50 space-y-2 border-t pt-3'>
                      <SettingTooltipLabel
                        htmlFor='cache-expire-minutes'
                        label='缓存过期时间（分钟）'
                        side='right'
                        tooltip='设置为0表示每次获取订阅时都重新拉取。大于0时，只有超过设置的分钟数才会重新拉取'
                      />
                      <Input
                        id='cache-expire-minutes'
                        type='number'
                        min='0'
                        value={resolvedConfig.cache_expire_minutes}
                        onChange={(e) =>
                          patchConfigDraft({
                            cache_expire_minutes: parseInt(e.target.value) || 0,
                          })
                        }
                        onBlur={() =>
                          updateConfig({
                            cache_expire_minutes:
                              resolvedConfig.cache_expire_minutes,
                          })
                        }
                        disabled={isConfigBusy}
                        placeholder='0'
                        className='w-32'
                      />
                      <p className='text-destructive text-xs'>
                        注意：每次都更新订阅会影响获取订阅接口的响应速度
                      </p>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* 正规 CA 证书节点不固定证书指纹 */}
            <BooleanSettingCard
              queryKey={CA_CERT_NO_PIN_QUERY_KEY}
              endpoint='/api/admin/system-settings/ca-cert-no-pin'
              defaultEnabled={false}
              title='正规 CA 证书节点不固定证书指纹'
              description='避免正规 CA 证书续期后因指纹固定导致连接失败；自签证书节点仍会固定指纹。'
              switchLabel='启用不固定指纹'
              enabledDescription='已开启：正规 CA 节点不固定指纹并按域名正常校验证书；自签证书节点仍固定指纹。'
              disabledDescription='已关闭：所有 TLS 节点均固定证书指纹。'
              extraHint='每日校验 TCP TLS 节点证书（结果见日志管理）；QUIC 节点（HY2 / TUIC）照旧固定指纹。'
              enabledToast='已开启:正规 CA 证书节点不再固定证书指纹'
              disabledToast='已关闭:节点照旧固定证书指纹'
              ariaLabel='正规 CA 证书节点不固定证书指纹'
            />
          </TabsContent>

          <TabsContent value='features' className='space-y-6'>
            {/* 功能开关 */}
            <Card>
              <CardHeader className='pb-4'>
                <CardTitle>功能开关</CardTitle>
                <CardDescription>管理系统功能的启用状态</CardDescription>
              </CardHeader>
              <CardContent>
                <div className='grid grid-cols-1 gap-4 sm:grid-cols-2'>
                  {/* 短链接 */}
                  <div className='flex items-center justify-between rounded-lg border p-3'>
                    <SettingTooltipLabel
                      htmlFor='enable-short-link'
                      label='启用短链接'
                      labelClassName='cursor-pointer'
                      side='top'
                      tooltip='开启后，订阅链接页面将显示6位字符的短链接。可在个人设置页面重置短链接。'
                    />
                    <Switch
                      id='enable-short-link'
                      checked={resolvedConfig.enable_short_link}
                      onCheckedChange={(checked) =>
                        updateConfig({ enable_short_link: checked })
                      }
                      disabled={isConfigBusy}
                    />
                  </div>

                  {/* 客户端兼容模式 */}
                  <div className='flex items-center justify-between rounded-lg border p-3'>
                    <SettingTooltipLabel
                      htmlFor='client-compatibility-mode'
                      label='客户端兼容模式'
                      labelClassName='cursor-pointer'
                      side='top'
                      tooltip='输出为 Clash、Shadowrocket、V2Ray、Surge、Loon、Quantumult X 等非 sing-box 客户端格式时，自动过滤不兼容的节点（如 WireGuard），仅记录日志不报错。'
                    />
                    <Switch
                      id='client-compatibility-mode'
                      checked={resolvedConfig.client_compatibility_mode}
                      onCheckedChange={(checked) =>
                        updateConfig({ client_compatibility_mode: checked })
                      }
                      disabled={isConfigBusy}
                    />
                  </div>

                  {/* 通知推送 */}
                  <div className='flex items-center justify-between rounded-lg border p-3'>
                    <SettingTooltipLabel
                      htmlFor='notify-enabled'
                      label='通知推送'
                      labelClassName='cursor-pointer'
                      side='top'
                      tooltip='开启后，系统会通过 Telegram 及下方「推送渠道」里的邮件、Server酱等渠道发送关键事件通知。点击配置按钮设置 Bot Token 和通知类型。'
                      leading={
                        <Popover>
                          <PopoverTrigger asChild>
                            <Button
                              variant='outline'
                              size='icon'
                              className='h-7 w-7'
                            >
                              <Settings className='h-3.5 w-3.5' />
                            </Button>
                          </PopoverTrigger>
                          <PopoverContent
                            className='w-80'
                            side='bottom'
                            align='start'
                          >
                            <div className='space-y-4'>
                              <div className='space-y-2'>
                                <Label htmlFor='telegram-bot-token'>
                                  Bot Token
                                </Label>
                                <Input
                                  id='telegram-bot-token'
                                  value={notifyConfig.telegram_bot_token}
                                  onChange={(e) =>
                                    setNotifyDraft((prev) => ({
                                      ...prev,
                                      telegram_bot_token: e.target.value,
                                    }))
                                  }
                                  onBlur={() =>
                                    saveNotifyConfig({
                                      telegram_bot_token:
                                        notifyConfig.telegram_bot_token,
                                    })
                                  }
                                  placeholder='123456:ABC-DEF...'
                                />
                              </div>
                              <div className='space-y-2'>
                                <Label htmlFor='telegram-chat-id'>
                                  Chat ID
                                </Label>
                                <Input
                                  id='telegram-chat-id'
                                  value={notifyConfig.telegram_chat_id}
                                  onChange={(e) =>
                                    setNotifyDraft((prev) => ({
                                      ...prev,
                                      telegram_chat_id: e.target.value,
                                    }))
                                  }
                                  onBlur={() =>
                                    saveNotifyConfig({
                                      telegram_chat_id:
                                        notifyConfig.telegram_chat_id,
                                    })
                                  }
                                  placeholder='-1001234567890'
                                />
                              </div>
                              <Button
                                variant='outline'
                                size='sm'
                                className='w-full'
                                onClick={() => testNotifyMutation.mutate()}
                                disabled={
                                  testNotifyMutation.isPending ||
                                  !notifyConfig.telegram_bot_token ||
                                  !notifyConfig.telegram_chat_id
                                }
                              >
                                {testNotifyMutation.isPending
                                  ? '发送中...'
                                  : '发送测试通知'}
                              </Button>
                              <div className='space-y-2 border-t pt-3'>
                                {NOTIFY_EVENT_OPTIONS.map((item) => (
                                  <div
                                    key={item.key}
                                    className='flex items-center gap-2'
                                  >
                                    <Checkbox
                                      id={item.id}
                                      checked={notifyConfig[item.key]}
                                      onCheckedChange={(checked) =>
                                        saveNotifyConfig({
                                          [item.key]: checked === true,
                                        })
                                      }
                                    />
                                    <Label
                                      htmlFor={item.id}
                                      className='cursor-pointer text-sm'
                                    >
                                      {item.label}
                                    </Label>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </PopoverContent>
                        </Popover>
                      }
                    />
                    <Switch
                      id='notify-enabled'
                      checked={notifyConfig.notify_enabled}
                      onCheckedChange={(checked) =>
                        saveNotifyConfig({ notify_enabled: checked })
                      }
                      disabled={updateNotifyMutation.isPending}
                    />
                  </div>

                  {/* 静默模式 */}
                  <div className='flex items-center justify-between rounded-lg border border-orange-200 bg-orange-50 p-3 dark:border-orange-900 dark:bg-orange-950'>
                    <SettingTooltipLabel
                      htmlFor='silent-mode'
                      label='静默模式'
                      labelClassName='cursor-pointer'
                      side='top'
                      tooltip={
                        <>
                          开启后服务响应返回 404，获取一次订阅后恢复访问{' '}
                          {resolvedConfig.silent_mode_timeout} 分钟。
                        </>
                      }
                    />
                    <Switch
                      id='silent-mode'
                      checked={resolvedConfig.silent_mode}
                      onCheckedChange={(checked) =>
                        updateConfig({ silent_mode: checked })
                      }
                      disabled={isConfigBusy}
                    />
                  </div>

                  {/* 订阅响应头流量信息 */}
                  <div className='flex items-center justify-between rounded-lg border p-3'>
                    <SettingTooltipLabel
                      htmlFor='enable-sub-traffic-header'
                      label='订阅响应头流量信息'
                      labelClassName='cursor-pointer'
                      side='top'
                      tooltip='开启后，获取订阅时读取外部订阅流量数据，并在响应头中写入 subscription-userinfo 信息。关闭后跳过流量读取，不写入流量响应头。'
                    />
                    <Switch
                      id='enable-sub-traffic-header'
                      checked={resolvedConfig.enable_sub_traffic_header}
                      onCheckedChange={(checked) =>
                        updateConfig({ enable_sub_traffic_header: checked })
                      }
                      disabled={isConfigBusy}
                    />
                  </div>
                </div>

                {/* 静默模式超时设置 */}
                {resolvedConfig.silent_mode && (
                  <div className='mt-4 space-y-2 rounded-lg border border-orange-200 bg-orange-50 p-3 dark:border-orange-900 dark:bg-orange-950'>
                    <SettingTooltipLabel
                      htmlFor='silent-mode-timeout'
                      label='恢复访问时长（分钟）'
                      side='top'
                      tooltip='用户获取订阅后，服务器恢复访问的时长。'
                    />
                    <Input
                      id='silent-mode-timeout'
                      type='number'
                      min={1}
                      max={1440}
                      value={resolvedConfig.silent_mode_timeout}
                      disabled={isConfigBusy}
                      onChange={(e) =>
                        patchConfigDraft({
                          silent_mode_timeout: parseInt(e.target.value) || 15,
                        })
                      }
                      onBlur={() =>
                        updateConfig({
                          silent_mode_timeout:
                            resolvedConfig.silent_mode_timeout,
                        })
                      }
                      className='max-w-32'
                    />
                  </div>
                )}

                {/* 订阅信息节点 */}
                <div className='mt-4 space-y-3 rounded-lg border p-4'>
                  <div className='flex items-center justify-between'>
                    <SettingTooltipLabel
                      htmlFor='enable-sub-info-nodes'
                      label='订阅信息节点'
                      labelClassName='cursor-pointer font-medium'
                      side='top'
                      tooltip='开启后，订阅输出时在节点列表顶部添加过期时间和剩余流量信息节点。'
                    />
                    <Switch
                      id='enable-sub-info-nodes'
                      checked={resolvedConfig.enable_sub_info_nodes}
                      onCheckedChange={(checked) =>
                        updateConfig({ enable_sub_info_nodes: checked })
                      }
                      disabled={isConfigBusy}
                    />
                  </div>
                  {resolvedConfig.enable_sub_info_nodes && (
                    <div className='flex items-start justify-between gap-4 border-t pt-3'>
                      <div className='flex-1 space-y-1'>
                        <Label htmlFor='sub-info-v2ray-only'>
                          仅 v2ray 系客户端注入
                        </Label>
                        <p className='text-muted-foreground text-xs'>
                          仅向 v2ray / 通用 URI
                          订阅注入信息节点，避免支持流量响应头的客户端重复显示。
                        </p>
                      </div>
                      <Switch
                        id='sub-info-v2ray-only'
                        checked={resolvedConfig.sub_info_v2ray_only}
                        onCheckedChange={(checked) =>
                          updateConfig({ sub_info_v2ray_only: checked })
                        }
                        disabled={isConfigBusy}
                      />
                    </div>
                  )}
                  {resolvedConfig.enable_sub_info_nodes && (
                    <div className='grid grid-cols-2 gap-3 border-t pt-3'>
                      <div className='space-y-2'>
                        <Label htmlFor='sub-info-expire-prefix'>
                          过期时间前缀
                        </Label>
                        <Input
                          id='sub-info-expire-prefix'
                          value={resolvedConfig.sub_info_expire_prefix}
                          onChange={(e) =>
                            patchConfigDraft({
                              sub_info_expire_prefix: e.target.value,
                            })
                          }
                          onBlur={() =>
                            updateConfig({
                              sub_info_expire_prefix:
                                resolvedConfig.sub_info_expire_prefix,
                            })
                          }
                          disabled={isConfigBusy}
                          placeholder='📅过期时间'
                        />
                      </div>
                      <div className='space-y-2'>
                        <Label htmlFor='sub-info-traffic-prefix'>
                          剩余流量前缀
                        </Label>
                        <Input
                          id='sub-info-traffic-prefix'
                          value={resolvedConfig.sub_info_traffic_prefix}
                          onChange={(e) =>
                            patchConfigDraft({
                              sub_info_traffic_prefix: e.target.value,
                            })
                          }
                          onBlur={() =>
                            updateConfig({
                              sub_info_traffic_prefix:
                                resolvedConfig.sub_info_traffic_prefix,
                            })
                          }
                          disabled={isConfigBusy}
                          placeholder='⌛剩余流量'
                        />
                      </div>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>

            {/* 推送渠道:邮件 SMTP / Server酱 / 飞书 / 钉钉 / Bark,按事件分发 */}
            <NotifyChannelsCard
              active={settingsTab === 'features'}
              notifyEnabled={notifyConfig.notify_enabled}
            />
            {/* 安装到桌面(PWA) */}
            <BooleanSettingCard
              queryKey={PWA_SETTING_QUERY_KEY}
              endpoint='/api/admin/system-settings/pwa'
              defaultEnabled={true}
              title='安装到桌面(PWA)'
              description='支持将面板安装到桌面或主屏幕并缓存静态资源（接口与订阅不缓存）。'
              switchLabel='启用 PWA'
              enabledDescription='已注册 Service Worker 缓存静态资源。'
              disabledDescription='关闭后，用户下次打开页面时将自动注销并清除缓存。'
              enabledToast='已启用 PWA'
              disabledToast='已关闭 PWA'
              ariaLabel='启用 PWA'
            />
          </TabsContent>

          <TabsContent value='security' className='space-y-6'>
            {/* 安全配置 */}
            <Card>
              <CardHeader className='pb-4'>
                <CardTitle>安全配置</CardTitle>
                <CardDescription>
                  配置登录保护、暴力探测封禁和订阅频率限制
                </CardDescription>
              </CardHeader>
              <CardContent className='space-y-6'>
                {/* 不封禁本地 IP */}
                <div className='flex items-start justify-between gap-4'>
                  <div className='flex-1'>
                    <h4 className='text-sm font-medium'>不封禁本地 IP</h4>
                    <p className='text-muted-foreground mt-1 text-xs'>
                      跳过回环与私网 IP
                      的封禁和限流（账户级限制仍生效），避免反代未透传
                      X-Forwarded-For 时误封全部用户。
                    </p>
                  </div>
                  <Switch
                    checked={resolvedConfig.skip_local_ip}
                    onCheckedChange={(v) => {
                      patchConfigDraft({ skip_local_ip: v })
                      updateConfig({ skip_local_ip: v })
                    }}
                    disabled={isConfigBusy}
                  />
                </div>

                <hr className='border-border/50' />

                <div className='flex items-start justify-between gap-4'>
                  <div className='flex-1'>
                    <h4 className='text-sm font-medium'>禁止浏览器访问订阅</h4>
                    <p className='text-muted-foreground mt-1 text-xs'>
                      仅允许已识别的代理客户端拉取订阅，拦截浏览器与未知 UA。
                    </p>
                  </div>
                  <Switch
                    checked={resolvedConfig.block_unknown_subscription_ua}
                    onCheckedChange={(v) => {
                      patchConfigDraft({ block_unknown_subscription_ua: v })
                      updateConfig({ block_unknown_subscription_ua: v })
                    }}
                    disabled={isConfigBusy}
                  />
                </div>

                <hr className='border-border/50' />

                <TurnstileSettings isAdmin={canAccessAdmin} />

                <hr className='border-border/50' />

                <FetchAllowListSettings isAdmin={canAccessAdmin} />

                <hr className='border-border/50' />

                {/* 登录保护 */}
                <div className='space-y-3'>
                  <h4 className='text-sm font-medium'>登录保护</h4>
                  <p className='text-muted-foreground text-xs'>
                    限制登录失败次数，防止暴力破解密码
                  </p>
                  <SecurityNumberFieldGrid
                    fields={LOGIN_RATE_FIELDS}
                    gridClassName='sm:grid-cols-3'
                    config={resolvedConfig}
                    disabled={isConfigBusy}
                    onPatch={patchConfigDraft}
                  />
                </div>

                <hr className='border-border/50' />

                {/* 订阅暴力探测防护 */}
                <div className='space-y-3'>
                  <div className='flex items-center justify-between'>
                    <div>
                      <h4 className='text-sm font-medium'>订阅暴力探测防护</h4>
                      <p className='text-muted-foreground text-xs'>
                        访问不存在的订阅链接多次后封禁 IP
                      </p>
                    </div>
                    <Switch
                      checked={resolvedConfig.brute_force_enabled}
                      onCheckedChange={(v) => {
                        patchConfigDraft({ brute_force_enabled: v })
                        updateConfig({ brute_force_enabled: v })
                      }}
                      disabled={isConfigBusy}
                    />
                  </div>
                  {resolvedConfig.brute_force_enabled && (
                    <SecurityNumberFieldGrid
                      fields={BRUTE_FORCE_FIELDS}
                      gridClassName='sm:grid-cols-3'
                      config={resolvedConfig}
                      disabled={isConfigBusy}
                      onPatch={patchConfigDraft}
                    />
                  )}
                </div>

                <hr className='border-border/50' />

                {/* 订阅频率限制 */}
                <div className='space-y-3'>
                  <div className='flex items-center justify-between'>
                    <div>
                      <h4 className='text-sm font-medium'>订阅频率限制</h4>
                      <p className='text-muted-foreground text-xs'>
                        限制每个 IP 获取订阅的频率，防止枚举和抓取
                      </p>
                    </div>
                    <Switch
                      checked={resolvedConfig.sub_rate_limit_enabled}
                      onCheckedChange={(v) => {
                        patchConfigDraft({ sub_rate_limit_enabled: v })
                        updateConfig({ sub_rate_limit_enabled: v })
                      }}
                      disabled={isConfigBusy}
                    />
                  </div>
                  {resolvedConfig.sub_rate_limit_enabled && (
                    <SecurityNumberFieldGrid
                      fields={SUB_RATE_LIMIT_FIELDS}
                      gridClassName='sm:grid-cols-2'
                      config={resolvedConfig}
                      disabled={isConfigBusy}
                      onPatch={patchConfigDraft}
                    />
                  )}
                </div>

                <Button
                  className='w-full sm:w-auto'
                  onClick={() =>
                    updateConfig({
                      login_rate_max_attempts:
                        resolvedConfig.login_rate_max_attempts,
                      login_rate_window: resolvedConfig.login_rate_window,
                      login_rate_lock_duration:
                        resolvedConfig.login_rate_lock_duration,
                      brute_force_enabled: resolvedConfig.brute_force_enabled,
                      brute_force_max_failures:
                        resolvedConfig.brute_force_max_failures,
                      brute_force_window: resolvedConfig.brute_force_window,
                      brute_force_block_duration:
                        resolvedConfig.brute_force_block_duration,
                      sub_rate_limit_enabled:
                        resolvedConfig.sub_rate_limit_enabled,
                      sub_rate_limit_max: resolvedConfig.sub_rate_limit_max,
                      sub_rate_limit_window:
                        resolvedConfig.sub_rate_limit_window,
                      skip_local_ip: resolvedConfig.skip_local_ip,
                      block_unknown_subscription_ua:
                        resolvedConfig.block_unknown_subscription_ua,
                    })
                  }
                  disabled={isConfigBusy}
                >
                  保存安全配置
                </Button>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value='advanced' className='space-y-6'>
            {/* 访问控制:仅本机访问开关(issue #106) */}
            <AccessControlCard isAdmin={canAccessAdmin} />

            {/* 自动备份到 WebDAV / S3 / Google Drive */}
            <AutoBackupCard />
          </TabsContent>

          <TabsContent value='probe' className='space-y-6'>
            {/* 节点探测:开关 + 探测源 + 勾选节点 + 掉线自动重同步。
              与节点管理页的「节点探测」弹窗是同一个组件、同一组接口,不会两处对不上。 */}
            <Card>
              <CardHeader className='pb-4'>
                <CardTitle>节点探测</CardTitle>
                <CardDescription>
                  定时真连一次节点,测连通性与真实延迟;掉线还能自动重拉外部订阅
                </CardDescription>
              </CardHeader>
              <CardContent>
                <NodeProbePanel />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value='appearance' className='space-y-6'>
            {/* 面板壁纸 / 液态玻璃外观 */}
            <PanelWallpaperCard />
            {/* 菜单排序与显隐 */}
            <NavMenuCard />
          </TabsContent>
        </Tabs>
      </main>
    </div>
  )
}

// 访问控制:仅本机访问开关(issue #106)。自成一体,不进大配置对象。
function AccessControlCard({ isAdmin }: { isAdmin: boolean }) {
  const queryClient = useQueryClient()
  const query = useQuery({
    queryKey: ['access-control'],
    queryFn: async () =>
      (await api.get('/api/admin/access-control')).data as {
        local_only: boolean
        is_docker: boolean
      },
    enabled: isAdmin,
  })
  const data = query.data
  const localOnly = data?.local_only ?? false
  const isDocker = data?.is_docker ?? false

  const mutation = useMutation({
    mutationFn: async (v: boolean) =>
      (await api.put('/api/admin/access-control', { local_only: v })).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['access-control'] })
      toast.success('已保存,重启后生效')
    },
    onError: (e) => toast.error(getApiErrorMessage(e, '保存失败')),
  })

  return (
    <Card>
      <CardHeader className='pb-4'>
        <CardTitle>访问控制</CardTitle>
        <CardDescription>限制服务的监听范围</CardDescription>
      </CardHeader>
      <CardContent className='space-y-4'>
        <QueryCardState
          isLoading={query.isLoading}
          isError={query.isError}
          isFetching={query.isFetching}
          hasData={query.data !== undefined}
          errorTitle='加载访问控制设置失败'
          onRetry={() => void query.refetch()}
        >
          <div className='flex items-start justify-between gap-4'>
            <div className='flex-1 space-y-1'>
              <Label htmlFor='ac-local-only'>仅本机访问</Label>
              <p className='text-muted-foreground text-xs'>
                仅监听 127.0.0.1，需通过本机或反代/隧道访问。
                <span className='text-foreground'> 保存后需重启服务生效。</span>
                {isDocker && ' 当前为 Docker 环境，此开关会被忽略。'}
              </p>
            </div>
            <Switch
              id='ac-local-only'
              checked={localOnly}
              disabled={isDocker || mutation.isPending}
              onCheckedChange={(v) => mutation.mutate(v)}
            />
          </div>
        </QueryCardState>
      </CardContent>
    </Card>
  )
}

function TurnstileSettings({ isAdmin }: { isAdmin: boolean }) {
  const [siteKeyDraft, setSiteKeyDraft] = useState<string | null>(null)
  const [secretKeyDraft, setSecretKeyDraft] = useState<string | null>(null)
  const settings = useQuery({
    queryKey: ['turnstile-settings'],
    queryFn: async () =>
      (await api.get('/api/admin/security/turnstile')).data as {
        site_key: string
        secret_key: string
        enabled: boolean
      },
    enabled: isAdmin,
  })
  const siteKey = siteKeyDraft ?? settings.data?.site_key ?? ''
  const secretKey = secretKeyDraft ?? settings.data?.secret_key ?? ''
  const save = useMutation({
    mutationFn: async () =>
      api.put('/api/admin/security/turnstile', {
        site_key: siteKey.trim(),
        secret_key: secretKey.trim(),
      }),
    onSuccess: async () => {
      await settings.refetch()
      setSiteKeyDraft(null)
      setSecretKeyDraft(null)
      toast.success('Turnstile 设置已保存')
    },
    onError: handleServerError,
  })
  return (
    <div className='space-y-3'>
      <div className='flex items-center justify-between gap-3'>
        <div>
          <h4 className='text-sm font-medium'>Cloudflare Turnstile</h4>
          <p className='text-muted-foreground mt-1 text-xs'>
            Site Key 和 Secret Key
            都填写后，登录页自动启用人机验证；两项留空即关闭。
          </p>
        </div>
        {settings.data !== undefined && (
          <span
            className={`text-xs ${settings.data.enabled ? 'text-green-600' : 'text-muted-foreground'}`}
          >
            {settings.data.enabled ? '已启用' : '未启用'}
          </span>
        )}
      </div>
      <QueryCardState
        isLoading={settings.isLoading}
        isError={settings.isError}
        isFetching={settings.isFetching}
        hasData={settings.data !== undefined}
        errorTitle='加载 Turnstile 设置失败'
        onRetry={() => void settings.refetch()}
      >
        <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
          <div className='space-y-1'>
            <Label htmlFor='turnstile-site-key' className='text-xs'>
              Site Key
            </Label>
            <Input
              id='turnstile-site-key'
              value={siteKey}
              onChange={(event) => setSiteKeyDraft(event.target.value)}
              placeholder='0x4AAAA...'
            />
          </div>
          <div className='space-y-1'>
            <Label htmlFor='turnstile-secret-key' className='text-xs'>
              Secret Key
            </Label>
            <Input
              id='turnstile-secret-key'
              type='password'
              value={secretKey}
              onChange={(event) => setSecretKeyDraft(event.target.value)}
              placeholder='0x4AAAA...'
            />
          </div>
        </div>
        <Button
          type='button'
          variant='outline'
          onClick={() => save.mutate()}
          disabled={settings.isLoading || save.isPending}
        >
          {save.isPending ? '保存中...' : '保存 Turnstile 设置'}
        </Button>
      </QueryCardState>
    </div>
  )
}

function FetchAllowListSettings({ isAdmin }: { isAdmin: boolean }) {
  const [allowedHostsDraft, setAllowedHostsDraft] = useState<string | null>(
    null
  )
  const settings = useQuery({
    queryKey: ['fetch-allowlist-settings'],
    queryFn: async () =>
      (await api.get('/api/admin/security/fetch-allowlist')).data as {
        allowed_hosts: string
      },
    enabled: isAdmin,
  })
  const allowedHosts = allowedHostsDraft ?? settings.data?.allowed_hosts ?? ''
  const save = useMutation({
    mutationFn: async () =>
      api.put('/api/admin/security/fetch-allowlist', {
        allowed_hosts: allowedHosts.trim(),
      }),
    onSuccess: async () => {
      await settings.refetch()
      setAllowedHostsDraft(null)
      toast.success('内网拉取白名单已保存')
    },
    onError: handleServerError,
  })
  return (
    <div className='space-y-3'>
      <div>
        <h4 className='text-sm font-medium'>内网拉取白名单</h4>
        <p className='text-muted-foreground mt-1 text-xs'>
          默认禁止拉取内网地址；每行填一项可放行的域名（含子域名）、IP 或 CIDR。
        </p>
      </div>
      <QueryCardState
        isLoading={settings.isLoading}
        isError={settings.isError}
        isFetching={settings.isFetching}
        hasData={settings.data !== undefined}
        errorTitle='加载内网拉取白名单失败'
        onRetry={() => void settings.refetch()}
      >
        <Textarea
          value={allowedHosts}
          onChange={(event) => setAllowedHostsDraft(event.target.value)}
          placeholder={'sub.example.com\n192.168.1.10\n10.0.0.0/8'}
          rows={4}
          className='font-mono text-xs'
        />
        <Button
          type='button'
          variant='outline'
          onClick={() => save.mutate()}
          disabled={settings.isLoading || save.isPending}
        >
          {save.isPending ? '保存中...' : '保存白名单'}
        </Button>
      </QueryCardState>
    </div>
  )
}
