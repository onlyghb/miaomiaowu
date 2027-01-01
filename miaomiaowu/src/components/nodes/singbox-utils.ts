import { type ParsedNode, type TempNode } from './types'

export interface WireGuardPeerConfig {
  address?: string
  port?: number
  public_key?: string
  pre_shared_key?: string
  allowed_ips?: string[]
  reserved?: number[]
  [key: string]: unknown
}

export interface SingboxNodeConfig {
  tag?: string
  type?: string
  server?: string
  server_port?: number
  detour?: string
  uuid?: string
  flow?: string
  password?: string
  method?: string
  security?: string
  alter_id?: number
  username?: string
  // Hysteria / Hysteria2 fields (sing-box 1.14)
  up_mbps?: number
  down_mbps?: number
  obfs?:
    | string
    | {
        type?: string
        password?: string
        [key: string]: unknown
      }
  auth_str?: string
  recv_window_conn?: number
  recv_window?: number
  // TUIC fields (sing-box 1.14)
  congestion_control?: string
  udp_relay_mode?: string
  zero_rtt_handshake?: boolean
  // AnyTLS fields (sing-box 1.14)
  idle_session_check_interval?: string
  idle_session_timeout?: string
  min_idle_session?: number
  // WireGuard endpoint fields (sing-box 1.14)
  private_key?: string
  address?: string[]
  mtu?: number
  system?: boolean
  listen_port?: number
  peers?: WireGuardPeerConfig[]
  // Tailscale endpoint fields (sing-box 1.14)
  auth_key?: string
  hostname?: string
  control_url?: string
  state_directory?: string
  exit_node?: string
  ephemeral?: boolean
  exit_node_allow_lan_access?: boolean
  // Snell outbound fields (sing-box 1.14)
  psk?: string
  version?: number
  obfs_mode?: string
  obfs_host?: string
  reuse?: boolean
  tls?: {
    enabled?: boolean
    server_name?: string
    insecure?: boolean
    alpn?: string[]
    curve_preferences?: string[]
    utls?: {
      enabled?: boolean
      fingerprint?: string
    }
    reality?: {
      enabled?: boolean
      public_key?: string
      short_id?: string
    }
    [key: string]: unknown
  }
  transport?: {
    type?: string
    path?: string
    service_name?: string
    headers?: Record<string, string>
    host?: string | string[]
    [key: string]: unknown
  }
  [key: string]: unknown
}

export function createDefaultSingboxTemplate(
  protocol: string,
  tag = '新节点'
): SingboxNodeConfig {
  const normalizedProtocol = protocol.trim().toLowerCase() || 'vless'
  switch (normalizedProtocol) {
    case 'vmess':
      return reorderSingboxConfig({
        tag,
        type: 'vmess',
        server: 'example.com',
        server_port: 443,
        uuid: '00000000-0000-0000-0000-000000000000',
        security: 'auto',
        alter_id: 0,
      })
    case 'trojan':
      return reorderSingboxConfig({
        tag,
        type: 'trojan',
        server: 'example.com',
        server_port: 443,
        password: 'password',
        tls: {
          enabled: true,
          server_name: 'example.com',
        },
      })
    case 'shadowsocks':
      return reorderSingboxConfig({
        tag,
        type: 'shadowsocks',
        server: 'example.com',
        server_port: 8388,
        method: 'aes-256-gcm',
        password: 'password',
      })
    case 'hysteria2':
      return reorderSingboxConfig({
        tag,
        type: 'hysteria2',
        server: 'example.com',
        server_port: 443,
        password: 'password',
        tls: {
          enabled: true,
          server_name: 'example.com',
        },
      })
    case 'hysteria':
      return reorderSingboxConfig({
        tag,
        type: 'hysteria',
        server: 'example.com',
        server_port: 443,
        up_mbps: 50,
        down_mbps: 200,
        auth_str: 'password',
        tls: {
          enabled: true,
          server_name: 'example.com',
        },
      })
    case 'tuic':
      return reorderSingboxConfig({
        tag,
        type: 'tuic',
        server: 'example.com',
        server_port: 443,
        uuid: '00000000-0000-0000-0000-000000000000',
        password: 'password',
        congestion_control: 'bbr',
        udp_relay_mode: 'native',
        tls: {
          enabled: true,
          server_name: 'example.com',
        },
      })
    case 'anytls':
      return reorderSingboxConfig({
        tag,
        type: 'anytls',
        server: 'example.com',
        server_port: 443,
        password: 'password',
        tls: {
          enabled: true,
          server_name: 'example.com',
        },
      })
    case 'snell':
      return reorderSingboxConfig({
        tag,
        type: 'snell',
        server: 'example.com',
        server_port: 6160,
        psk: 'password',
        version: 4,
      })
    case 'wireguard':
      return reorderSingboxConfig({
        tag,
        type: 'wireguard',
        address: ['172.16.0.2/32'],
        private_key: '',
        peers: [
          {
            address: 'example.com',
            port: 51820,
            public_key: '',
            allowed_ips: ['0.0.0.0/0', '::/0'],
          },
        ],
      })
    case 'tailscale':
      return reorderSingboxConfig({
        tag,
        type: 'tailscale',
        auth_key: '',
        hostname: 'node',
      })
    case 'socks':
      return reorderSingboxConfig({
        tag,
        type: 'socks',
        server: 'example.com',
        server_port: 1080,
      })
    case 'http':
      return reorderSingboxConfig({
        tag,
        type: 'http',
        server: 'example.com',
        server_port: 8080,
      })
    case 'vless':
    default:
      return reorderSingboxConfig({
        tag,
        type: 'vless',
        server: 'example.com',
        server_port: 443,
        uuid: '00000000-0000-0000-0000-000000000000',
        tls: {
          enabled: true,
          server_name: 'example.com',
        },
      })
  }
}

interface SingboxImportItem {
  name: string
  protocol: string
  server: string
  port: number
  resourceKind: 'outbound' | 'endpoint'
  config: SingboxNodeConfig
}

const ENDPOINT_TYPES = new Set(['wireguard', 'tailscale'])

const EXCLUDED_OUTBOUND_TYPES = new Set([
  'direct',
  'block',
  'dns',
  'selector',
  'urltest',
])

export function inferResourceKind(
  config: Record<string, unknown>,
  explicitKind?: string
): 'outbound' | 'endpoint' {
  if (explicitKind === 'endpoint' || explicitKind === 'outbound') {
    return explicitKind
  }
  if (
    config.resource_kind === 'endpoint' ||
    config.resource_kind === 'outbound'
  ) {
    return config.resource_kind
  }
  const type =
    typeof config.type === 'string' ? config.type.trim().toLowerCase() : ''
  if (ENDPOINT_TYPES.has(type)) {
    return 'endpoint'
  }
  return 'outbound'
}

export function reorderSingboxConfig(
  config: Record<string, unknown>
): SingboxNodeConfig {
  const ordered: Record<string, unknown> = {}
  const priorityKeys = ['tag', 'type', 'server', 'server_port']

  for (const key of priorityKeys) {
    if (key in config && config[key] !== undefined) {
      ordered[key] = config[key]
    }
  }

  for (const [key, value] of Object.entries(config)) {
    if (key === 'resource_kind') continue
    if (!priorityKeys.includes(key) && value !== undefined) {
      ordered[key] = value
    }
  }

  return ordered as SingboxNodeConfig
}

export function parseNodeSingboxConfig(
  node: ParsedNode | TempNode
): SingboxNodeConfig | null {
  try {
    if ('singbox_config' in node) {
      const raw = node.singbox_config || node.parsed_config
      if (!raw) return null
      return JSON.parse(raw) as SingboxNodeConfig
    }
    if (node.dbNode?.singbox_config) {
      return JSON.parse(node.dbNode.singbox_config) as SingboxNodeConfig
    }
    if (node.singbox) {
      return node.singbox as SingboxNodeConfig
    }
    if (node.parsed) {
      return node.parsed as unknown as SingboxNodeConfig
    }
    return null
  } catch {
    return null
  }
}

export function extractNodeEndpoint(node: TempNode): {
  server: string
  port: number
  resourceKind: 'outbound' | 'endpoint'
} {
  const cfg = parseNodeSingboxConfig(node)
  const resourceKind = cfg
    ? inferResourceKind(cfg, node.dbNode?.resource_kind)
    : node.dbNode?.resource_kind === 'endpoint'
      ? 'endpoint'
      : 'outbound'

  const peer = Array.isArray(cfg?.peers) ? cfg.peers[0] : undefined
  const server =
    (typeof cfg?.server === 'string' && cfg.server) ||
    (typeof peer?.address === 'string' && peer.address) ||
    node.parsed?.server ||
    ''

  const rawPort =
    typeof cfg?.server_port === 'number'
      ? cfg.server_port
      : typeof peer?.port === 'number'
        ? peer.port
        : typeof cfg?.port === 'number'
          ? (cfg.port as number)
          : (node.parsed?.port ?? 0)

  return {
    server,
    port: Number(rawPort) || 0,
    resourceKind,
  }
}

export function validateSingboxJson(raw: string): {
  valid: boolean
  parsed?: SingboxNodeConfig
  error?: string
} {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { valid: false, error: '配置不能为空' }
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { valid: false, error: 'sing-box 节点配置必须为 JSON 对象' }
    }
    const obj = parsed as SingboxNodeConfig
    if (!obj.type || typeof obj.type !== 'string') {
      return { valid: false, error: '缺少必填字段 "type"（协议类型）' }
    }
    if (!obj.tag || typeof obj.tag !== 'string') {
      return { valid: false, error: '缺少必填字段 "tag"（节点标签）' }
    }
    return { valid: true, parsed: obj }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    return { valid: false, error: `JSON 语法错误: ${message}` }
  }
}

function normalizeImportedObject(
  rawObj: Record<string, unknown>,
  defaultResourceKind: 'outbound' | 'endpoint',
  forceSkipCert: boolean
): SingboxImportItem | null {
  const type =
    typeof rawObj.type === 'string' ? rawObj.type.trim().toLowerCase() : ''
  if (!type || EXCLUDED_OUTBOUND_TYPES.has(type)) {
    return null
  }

  const copy: Record<string, unknown> = { ...rawObj }
  const resourceKind = inferResourceKind(copy, defaultResourceKind)
  delete copy.resource_kind

  // Normalize port -> server_port and name -> tag for sing-box 1.14
  if (typeof copy.name === 'string' && !copy.tag) {
    copy.tag = copy.name
    delete copy.name
  }
  if (typeof copy.port === 'number' && !copy.server_port) {
    copy.server_port = copy.port
    delete copy.port
  }

  const tag =
    typeof copy.tag === 'string' && copy.tag.trim()
      ? copy.tag.trim()
      : `${type.toUpperCase()}-节点`
  copy.tag = tag

  if (forceSkipCert) {
    const tls: Record<string, unknown> =
      copy.tls && typeof copy.tls === 'object'
        ? { ...(copy.tls as Record<string, unknown>) }
        : { enabled: true }
    tls.insecure = true
    copy.tls = tls
  }

  const peer = Array.isArray(copy.peers)
    ? (copy.peers[0] as Record<string, unknown> | undefined)
    : undefined
  const server =
    (typeof copy.server === 'string' && copy.server) ||
    (typeof peer?.address === 'string' && peer.address) ||
    ''
  const port =
    typeof copy.server_port === 'number'
      ? copy.server_port
      : typeof peer?.port === 'number'
        ? peer.port
        : 0

  return {
    name: tag,
    protocol: type,
    server,
    port,
    resourceKind,
    config: reorderSingboxConfig(copy),
  }
}

export function parseSingboxJsonInput(
  raw: string,
  forceSkipCert = false
): SingboxImportItem[] | null {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return null
  }

  try {
    const data = JSON.parse(trimmed) as unknown
    const items: SingboxImportItem[] = []

    if (Array.isArray(data)) {
      for (const entry of data) {
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          const item = normalizeImportedObject(
            entry as Record<string, unknown>,
            'outbound',
            forceSkipCert
          )
          if (item) items.push(item)
        }
      }
      return items
    }

    if (data && typeof data === 'object') {
      const obj = data as Record<string, unknown>
      if (Array.isArray(obj.outbounds) || Array.isArray(obj.endpoints)) {
        if (Array.isArray(obj.outbounds)) {
          for (const entry of obj.outbounds) {
            if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
              const item = normalizeImportedObject(
                entry as Record<string, unknown>,
                'outbound',
                forceSkipCert
              )
              if (item) items.push(item)
            }
          }
        }
        if (Array.isArray(obj.endpoints)) {
          for (const entry of obj.endpoints) {
            if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
              const item = normalizeImportedObject(
                entry as Record<string, unknown>,
                'endpoint',
                forceSkipCert
              )
              if (item) items.push(item)
            }
          }
        }
        return items
      }

      const single = normalizeImportedObject(obj, 'outbound', forceSkipCert)
      if (single) {
        items.push(single)
      }
      return items
    }

    return null
  } catch {
    return null
  }
}
