// Type definitions for sublink-worker
export interface ProxyConfig {
  tag?: string
  server_port: number
  alter_id?: number
  security?: string
  network?: string
  tcp_fast_open?: boolean
  tls?: boolean
  transport?: TransportConfig
  name?: string
  type: string
  server: string
  port?: number
  password?: string
  uuid?: string
  method?: string
  flow?: string
  cipher?: string
  [key: string]: unknown
}

interface TransportConfig {
  type: string
  path?: string
  headers?: Record<string, string>
  host?: string[]
  service_name?: string
}

export interface CustomRule {
  name: string
  site?: string
  ip?: string
  domain_suffix?: string
  domain_keyword?: string
  ip_cidr?: string
  protocol?: string
}

export type PredefinedRuleSetType =
  | 'minimal'
  | 'balanced'
  | 'comprehensive'
  | 'custom'

// Rule provider configuration for Clash Meta
interface RuleProviderConfig {
  key: string // Unique key for this rule provider
  behavior: string // Rule behavior: domain, ipcidr, classical
  type: string // Provider type: http, file
  format: string // Format: yaml, mrs, text
  url: string // Remote URL for downloading rules
  path: string // Local cache path
  interval: number // Update interval in seconds
}

// Proxy group category with rule providers
export interface ProxyGroupCategory {
  name: string // Internal identifier (e.g., "ai", "youtube")
  label: string // Display label (e.g., "AI 服务", "油管视频")
  emoji: string // Emoji for UI display
  icon: string // Icon identifier
  rule_name: string // Rule name for Clash config
  group_label: string // Label for proxy group (e.g., "💬 AI 服务")
  presets: string[] // Which presets include this category
  site_rules: RuleProviderConfig[] // Domain-based rule providers
  ip_rules: RuleProviderConfig[] // IP-based rule providers
}
