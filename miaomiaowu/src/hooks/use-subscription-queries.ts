import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import type { V2UserTemplate } from '@/lib/template-v2-to-v3'

export const SUBSCRIPTION_QUERY_KEYS = {
  userConfig: ['user-config'] as const,
  nodes: ['nodes'] as const,
  subscribeFiles: ['subscribe-files'] as const,
  subscribeTraffic: ['subscribe-traffic'] as const,
  subscribeFileContent: (filename?: string) =>
    ['subscribe-file-content', filename] as const,
  ruleFile: (filename?: string) => ['rule-file', filename] as const,
  externalSubscriptions: ['external-subscriptions'] as const,
  proxyProviderConfigs: ['proxy-provider-configs'] as const,
  probeConfig: ['probe-config'] as const,
  userToken: ['user-token'] as const,
  v3Templates: ['template-v3-list'] as const,
  v2Templates: ['templates'] as const,
  ruleTemplates: ['rule-templates'] as const,
  customRules: ['custom-rules'] as const,
  overrideScripts: ['override-scripts'] as const,
}

interface UserConfigResponse {
  template_version?: 'v1' | 'v2' | 'v3' | string
  use_new_template_system?: boolean
  enable_proxy_provider?: boolean
  force_sync_external?: boolean
  match_rule?: string
  cache_expire_minutes?: number
  sync_traffic?: boolean
  enable_probe_binding?: boolean
  node_order?: number[]
}

export interface AdminNodeItem {
  id: number
  raw_url: string
  node_name: string
  protocol: string
  parsed_config: string
  clash_config: string
  enabled: boolean
  tag: string
  tags?: string[]
  original_server: string
  probe_server: string
  created_at: string
  updated_at: string
}

interface ExternalSubscriptionItem {
  id: number
  name: string
  url: string
  user_agent: string
  node_count: number
  last_sync_at: string | null
  upload: number
  download: number
  total: number
  expire: number | null
  traffic_mode: 'download' | 'upload' | 'both' | 'none'
  auto_update: boolean
  update_interval_minutes: number
  name_prefix: string
  created_at: string
  updated_at: string
}

interface ProxyProviderConfigItem {
  id: number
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
  process_mode: 'client' | 'mmw'
  created_at: string
  updated_at: string
}

export interface CustomRuleItem {
  id: number
  name: string
  type: string
  enabled: boolean
}

export interface OverrideScriptItem {
  id: number
  name: string
  hook: string
  enabled: boolean
}

export interface ProbeServerItem {
  id: number
  name: string
  server_id: string
}

export interface V3TemplateListItem {
  name: string
  filename: string
}

export interface TemplateItem {
  id: number
  name: string
  category: 'clash' | 'surge'
  template_url: string
  rule_source: string
  use_proxy: boolean
  enable_include_all: boolean
  created_at: string
  updated_at: string
}

export function useUserConfigQuery(enabled: boolean) {
  return useQuery({
    queryKey: SUBSCRIPTION_QUERY_KEYS.userConfig,
    queryFn: async () => {
      const response = await api.get('/api/user/config')
      return response.data as UserConfigResponse
    },
    enabled,
    staleTime: 5 * 60 * 1000,
  })
}

export function useAdminNodesQuery(
  enabled: boolean,
  options?: { refetchOnWindowFocus?: boolean }
) {
  return useQuery({
    queryKey: SUBSCRIPTION_QUERY_KEYS.nodes,
    queryFn: async () => {
      const response = await api.get('/api/admin/nodes')
      return response.data as { nodes: AdminNodeItem[] }
    },
    enabled,
    refetchOnWindowFocus: options?.refetchOnWindowFocus,
  })
}

export function useSubscribeFileContentQuery(
  filename: string | undefined,
  enabled: boolean
) {
  return useQuery({
    queryKey: SUBSCRIPTION_QUERY_KEYS.subscribeFileContent(filename),
    queryFn: async () => {
      if (!filename) return null
      const response = await api.get(
        `/api/admin/subscribe-files/${encodeURIComponent(filename)}/content`
      )
      return response.data as { content: string }
    },
    enabled: Boolean(filename && enabled),
    refetchOnWindowFocus: false,
  })
}

export function useExternalSubscriptionsQuery(enabled: boolean) {
  return useQuery({
    queryKey: SUBSCRIPTION_QUERY_KEYS.externalSubscriptions,
    queryFn: async () => {
      const response = await api.get('/api/user/external-subscriptions')
      return response.data as ExternalSubscriptionItem[]
    },
    enabled,
  })
}

export function useProxyProviderConfigsQuery(enabled: boolean) {
  return useQuery({
    queryKey: SUBSCRIPTION_QUERY_KEYS.proxyProviderConfigs,
    queryFn: async () => {
      const response = await api.get('/api/user/proxy-provider-configs')
      return response.data as ProxyProviderConfigItem[]
    },
    enabled,
  })
}

export function useProbeConfigQuery(enabled: boolean) {
  return useQuery({
    queryKey: SUBSCRIPTION_QUERY_KEYS.probeConfig,
    queryFn: async () => {
      const response = await api.get('/api/admin/probe-config')
      return response.data as {
        config: {
          servers: ProbeServerItem[]
        }
      }
    },
    enabled,
  })
}

export function useUserTokenQuery(enabled: boolean) {
  return useQuery({
    queryKey: SUBSCRIPTION_QUERY_KEYS.userToken,
    queryFn: async () => {
      const response = await api.get('/api/user/token')
      return response.data as { token: string }
    },
    enabled,
  })
}

export function useV3TemplatesQuery(enabled: boolean) {
  return useQuery({
    queryKey: SUBSCRIPTION_QUERY_KEYS.v3Templates,
    queryFn: async () => {
      const response = await api.get('/api/admin/template-v3')
      return response.data as { templates: V3TemplateListItem[] }
    },
    enabled,
  })
}

export function useV2TemplatesQuery(enabled: boolean) {
  return useQuery({
    queryKey: SUBSCRIPTION_QUERY_KEYS.v2Templates,
    queryFn: async () => {
      const response = await api.get('/api/admin/templates')
      return response.data as { templates: (TemplateItem & V2UserTemplate)[] }
    },
    enabled,
  })
}

export function useRuleTemplatesQuery(enabled: boolean) {
  return useQuery<string[]>({
    queryKey: SUBSCRIPTION_QUERY_KEYS.ruleTemplates,
    queryFn: async () => {
      const response = await api.get('/api/admin/rule-templates')
      return response.data.templates || []
    },
    enabled,
  })
}

export function useCustomRulesQuery(enabled: boolean) {
  return useQuery({
    queryKey: SUBSCRIPTION_QUERY_KEYS.customRules,
    queryFn: async () => {
      const response = await api.get('/api/admin/custom-rules')
      return response.data as CustomRuleItem[]
    },
    enabled,
  })
}

export function useOverrideScriptsQuery(enabled: boolean) {
  return useQuery({
    queryKey: SUBSCRIPTION_QUERY_KEYS.overrideScripts,
    queryFn: async () => {
      const response = await api.get('/api/admin/override-scripts')
      return response.data as OverrideScriptItem[]
    },
    enabled,
  })
}
