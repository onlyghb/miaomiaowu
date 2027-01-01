export type StudioSection =
  | 'outbounds'
  | 'inbounds'
  | 'endpoints'
  | 'route'
  | 'dns'
  | 'http_clients'
  | 'log'
  | 'services'
  | 'experimental'

export interface SingboxTemplateSummary {
  name: string
  outbound_count: number
  endpoint_count: number
  rule_count: number
  dns_server_count: number
  valid: boolean
  error_count: number
  deprecated_count: number
  size_bytes: number
  updated_at?: string
}

export interface SingboxTemplateDiagnostic {
  level: 'error' | 'warning' | string
  section: string
  field?: string
  message: string
  deprecated?: boolean
}

export interface SingboxTemplateValidationResult {
  valid: boolean
  error_count: number
  warning_count: number
  deprecated_count: number
  diagnostics: SingboxTemplateDiagnostic[]
}

export interface SingboxTemplatePreviewResult {
  valid: boolean
  rendered?: string
  validation: SingboxTemplateValidationResult
  node_count: number
  total_node_count?: number
  truncated?: boolean
  outbound_count: number
  endpoint_count: number
}

export interface SingboxFilterRule {
  action: 'include' | 'exclude' | string
  keywords: string[]
  [key: string]: unknown
}

export interface SingboxOutbound {
  type: string
  tag: string
  outbounds?: string[]
  default?: string
  url?: string
  interval?: string
  tolerance?: number
  filter?: SingboxFilterRule[]
  include_all?: boolean
  [key: string]: unknown
}

export interface SingboxWireGuardPeer {
  address?: string
  port?: number
  public_key?: string
  pre_shared_key?: string
  allowed_ips?: string[]
  persistent_keepalive_interval?: number
  [key: string]: unknown
}

export interface SingboxEndpoint {
  type: string
  tag: string
  address?: string[]
  private_key?: string
  listen_port?: number
  mtu?: number
  peers?: SingboxWireGuardPeer[]
  auth_key?: string
  control_url?: string
  hostname?: string
  state_directory?: string
  ephemeral?: boolean
  exit_node?: string
  exit_node_allow_lan_access?: boolean
  [key: string]: unknown
}

export interface SingboxHTTPClient {
  tag: string
  detour?: string
  engine?: string
  version?: number
  [key: string]: unknown
}

export interface SingboxDNSServer {
  type?: string
  tag?: string
  server?: string
  detour?: string
  address?: string
  [key: string]: unknown
}

export interface SingboxDNSRule {
  rule_set?: string[] | string
  domain_suffix?: string[] | string
  server?: string
  action?: string
  [key: string]: unknown
}

export interface SingboxDNS {
  servers?: SingboxDNSServer[]
  rules?: SingboxDNSRule[]
  final?: string
  strategy?: string
  [key: string]: unknown
}

export interface SingboxRouteRule {
  action?: string
  protocol?: string | string[]
  ip_is_private?: boolean
  rule_set?: string[] | string
  domain_suffix?: string[] | string
  ip_cidr?: string[] | string
  port?: number | number[]
  outbound?: string
  [key: string]: unknown
}

export interface SingboxInbound {
  type: string
  tag?: string
  listen?: string
  listen_port?: number
  address?: string[]
  auto_route?: boolean
  strict_route?: boolean
  stack?: string
  [key: string]: unknown
}

export interface SingboxLog {
  disabled?: boolean
  level?: string
  output?: string
  timestamp?: boolean
  [key: string]: unknown
}

export interface SingboxService {
  type: string
  tag?: string
  listen?: string
  listen_port?: number
  [key: string]: unknown
}

export interface SingboxCacheFile {
  enabled?: boolean
  path?: string
  cache_id?: string
  store_fakeip?: boolean
  store_rdrc?: boolean
  [key: string]: unknown
}

export interface SingboxClashAPI {
  external_controller?: string
  external_ui?: string
  secret?: string
  default_mode?: string
  [key: string]: unknown
}

export interface SingboxExperimental {
  cache_file?: SingboxCacheFile
  clash_api?: SingboxClashAPI
  [key: string]: unknown
}

export interface SingboxRuleSet {
  type?: string
  tag?: string
  format?: string
  url?: string
  path?: string
  http_client?: string | Record<string, unknown>
  download_detour?: string
  [key: string]: unknown
}

export interface SingboxRoute {
  rules?: SingboxRouteRule[]
  rule_set?: SingboxRuleSet[]
  final?: string
  auto_detect_interface?: boolean
  default_domain_resolver?: string | Record<string, unknown>
  default_http_client?: string
  [key: string]: unknown
}

export interface SingboxTemplateDoc {
  $schema?: string
  log?: SingboxLog
  http_clients?: SingboxHTTPClient[]
  dns?: SingboxDNS
  inbounds?: SingboxInbound[]
  endpoints?: SingboxEndpoint[]
  outbounds?: SingboxOutbound[]
  route?: SingboxRoute
  services?: SingboxService[]
  experimental?: SingboxExperimental
  [key: string]: unknown
}

/**
 * Strips // and /* *\/ comments and trailing commas from JSONC text
 * (matching backend stripJSONComments behavior).
 */
function stripJSONCommentsAndTrailingCommas(src: string): string {
  let out = ''
  let inString = false
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (inString) {
      out += c
      if (c === '\\' && i + 1 < src.length) {
        i++
        out += src[i]
      } else if (c === '"') {
        inString = false
      }
      continue
    }
    if (c === '"') {
      inString = true
      out += c
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') {
        i++
      }
      if (i < src.length) {
        out += '\n'
      }
    } else if (c === '/' && src[i + 1] === '*') {
      i += 2
      while (i + 1 < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        i++
      }
      i++
    } else {
      out += c
    }
  }

  let cleaned = ''
  inString = false
  for (let i = 0; i < out.length; i++) {
    const c = out[i]
    if (inString) {
      cleaned += c
      if (c === '\\' && i + 1 < out.length) {
        i++
        cleaned += out[i]
      } else if (c === '"') {
        inString = false
      }
      continue
    }
    if (c === '"') {
      inString = true
    }
    if (c === ',') {
      let j = i + 1
      while (
        j < out.length &&
        (out[j] === ' ' ||
          out[j] === '\t' ||
          out[j] === '\n' ||
          out[j] === '\r')
      ) {
        j++
      }
      if (j < out.length && (out[j] === '}' || out[j] === ']')) {
        continue
      }
    }
    cleaned += c
  }
  return cleaned
}

export function parseSingboxTemplateDoc(raw: string): {
  doc: SingboxTemplateDoc | null
  error: string | null
} {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { doc: null, error: '模板内容为空' }
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { doc: null, error: '根节点必须是 JSON 对象' }
    }
    return { doc: parsed as SingboxTemplateDoc, error: null }
  } catch {
    try {
      const cleaned = stripJSONCommentsAndTrailingCommas(trimmed)
      const parsed: unknown = JSON.parse(cleaned)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { doc: null, error: '根节点必须是 JSON 对象' }
      }
      return { doc: parsed as SingboxTemplateDoc, error: null }
    } catch (err) {
      return {
        doc: null,
        error: err instanceof Error ? err.message : 'JSON 解析失败',
      }
    }
  }
}

export function serializeSingboxTemplateDoc(doc: SingboxTemplateDoc): string {
  return JSON.stringify(doc, null, 2)
}

export function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string')
  }
  if (typeof value === 'string' && value.trim()) {
    return [value.trim()]
  }
  return []
}

const SINGBOX_V114_DEFAULT_DOC: SingboxTemplateDoc = {
  $schema: 'https://sing-box.sagernet.org/schema/1.14.json',
  log: { level: 'warn', timestamp: true },
  http_clients: [{ tag: 'default_http_client', detour: '🎯 直连' }],
  dns: {
    servers: [
      {
        type: 'https',
        tag: 'dns-remote',
        server: '1.1.1.1',
        detour: '🚀 节点选择',
      },
      { type: 'https', tag: 'dns-direct', server: '223.5.5.5' },
    ],
    rules: [{ rule_set: ['geosite-cn'], server: 'dns-direct' }],
    final: 'dns-remote',
    strategy: 'prefer_ipv4',
  },
  inbounds: [
    {
      type: 'tun',
      tag: 'tun-in',
      address: ['172.19.0.1/30', 'fdfe:dcba:9876::1/126'],
      auto_route: true,
      strict_route: true,
    },
    {
      type: 'mixed',
      tag: 'mixed-in',
      listen: '127.0.0.1',
      listen_port: 2080,
    },
  ],
  endpoints: [],
  outbounds: [
    {
      type: 'selector',
      tag: '🚀 节点选择',
      outbounds: ['♻️ 自动选择', '{all}', '🎯 直连'],
      default: '♻️ 自动选择',
      filter: [{ action: 'exclude', keywords: ['过期|剩余|官网|到期|流量'] }],
    },
    {
      type: 'urltest',
      tag: '♻️ 自动选择',
      outbounds: ['{all}'],
      url: 'https://www.gstatic.com/generate_204',
      interval: '5m',
      tolerance: 50,
    },
    { type: 'direct', tag: '🎯 直连' },
  ],
  route: {
    rules: [
      { action: 'sniff' },
      { protocol: 'dns', action: 'hijack-dns' },
      { ip_is_private: true, outbound: '🎯 直连' },
      { rule_set: ['geosite-cn', 'geoip-cn'], outbound: '🎯 直连' },
    ],
    rule_set: [
      {
        type: 'remote',
        tag: 'geosite-cn',
        format: 'binary',
        url: 'https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@sing/geo/geosite/cn.srs',
      },
      {
        type: 'remote',
        tag: 'geoip-cn',
        format: 'binary',
        url: 'https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@sing/geo/geoip/cn.srs',
      },
    ],
    final: '🚀 节点选择',
    auto_detect_interface: true,
    default_domain_resolver: 'dns-direct',
    default_http_client: 'default_http_client',
  },
  experimental: { cache_file: { enabled: true } },
}

const SINGBOX_V114_GROUPED_DOC: SingboxTemplateDoc = {
  ...SINGBOX_V114_DEFAULT_DOC,
  outbounds: [
    {
      type: 'selector',
      tag: '🚀 节点选择',
      outbounds: [
        '♻️ 自动选择',
        '🇭🇰 香港节点',
        '🇯🇵 日本节点',
        '🇸🇬 狮城节点',
        '🇺🇸 美国节点',
        '{all}',
        '🎯 直连',
      ],
      default: '♻️ 自动选择',
    },
    {
      type: 'urltest',
      tag: '♻️ 自动选择',
      outbounds: ['{all}'],
      url: 'https://www.gstatic.com/generate_204',
      interval: '5m',
      tolerance: 50,
    },
    {
      type: 'urltest',
      tag: '🇭🇰 香港节点',
      outbounds: ['{all}'],
      url: 'https://www.gstatic.com/generate_204',
      interval: '5m',
      tolerance: 50,
      filter: [{ action: 'include', keywords: ['🇭🇰|HK|Hong Kong|香港'] }],
    },
    {
      type: 'urltest',
      tag: '🇯🇵 日本节点',
      outbounds: ['{all}'],
      url: 'https://www.gstatic.com/generate_204',
      interval: '5m',
      tolerance: 50,
      filter: [{ action: 'include', keywords: ['🇯🇵|JP|Japan|日本'] }],
    },
    {
      type: 'urltest',
      tag: '🇸🇬 狮城节点',
      outbounds: ['{all}'],
      url: 'https://www.gstatic.com/generate_204',
      interval: '5m',
      tolerance: 50,
      filter: [
        { action: 'include', keywords: ['🇸🇬|SG|Singapore|新加坡|狮城'] },
      ],
    },
    {
      type: 'urltest',
      tag: '🇺🇸 美国节点',
      outbounds: ['{all}'],
      url: 'https://www.gstatic.com/generate_204',
      interval: '5m',
      tolerance: 50,
      filter: [{ action: 'include', keywords: ['🇺🇸|US|United States|美国'] }],
    },
    { type: 'direct', tag: '🎯 直连' },
  ],
  services: [
    {
      type: 'api',
      tag: 'api',
      listen: '127.0.0.1',
      listen_port: 9090,
    },
  ],
}

export const SINGBOX_V114_PRESETS: Array<{
  id: string
  label: string
  description: string
  doc: SingboxTemplateDoc
}> = [
  {
    id: 'default',
    label: 'sing-box 1.14 默认精简预设',
    description: '含 $schema、http_clients、国内外分流与自动测速',
    doc: SINGBOX_V114_DEFAULT_DOC,
  },
  {
    id: 'grouped',
    label: 'sing-box 1.14 地区分组 + API 预设',
    description: '含港/日/新/美自动测速分组与 1.14 services api',
    doc: SINGBOX_V114_GROUPED_DOC,
  },
]

export const DEFAULT_SINGBOX_V114_TEMPLATE = serializeSingboxTemplateDoc(
  SINGBOX_V114_DEFAULT_DOC
)
