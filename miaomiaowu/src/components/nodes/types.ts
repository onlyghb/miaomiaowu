import { type ProxyNode, type SingboxProxy } from '@/lib/proxy-types'

export type ParsedNode = {
  id: number
  raw_url: string
  node_name: string
  protocol: string
  parsed_config: string
  singbox_config: string
  resource_kind?: string
  enabled: boolean
  tag: string
  tags: string[]
  original_server: string
  chain_proxy_node_id?: number | null
  relay_group_name?: string
  relay_group_node_ids?: number[]
  created_at: string
  updated_at: string
}

export type TempNode = {
  id: string
  rawUrl: string
  name: string
  parsed: ProxyNode | null
  singbox: SingboxProxy | null
  enabled: boolean
  originalServer?: string
  tag?: string
  isSaved?: boolean
  dbId?: number
  dbNode?: ParsedNode
}

export type TcpingResult = {
  loading?: boolean
  success?: boolean
  latency?: number
  error?: string
}

export type IpMenuState = {
  nodeId: string
  ips: string[]
}

export type EditingNodeState = {
  id: string
  value: string
}

export const PROTOCOL_COLORS: Record<string, string> = {
  vmess: 'bg-blue-500/10 text-blue-700 dark:text-blue-400',
  vless: 'bg-purple-500/10 text-purple-700 dark:text-purple-400',
  trojan: 'bg-red-500/10 text-red-700 dark:text-red-400',
  ss: 'bg-green-500/10 text-green-700 dark:text-green-400',
  shadowsocks: 'bg-green-500/10 text-green-700 dark:text-green-400',
  socks5: 'bg-yellow-500/10 text-yellow-700 dark:text-yellow-400',
  socks: 'bg-yellow-500/10 text-yellow-700 dark:text-yellow-400',
  http: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
  hysteria: 'bg-pink-500/10 text-pink-700 dark:text-pink-400',
  hysteria2: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-400',
  tuic: 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-400',
  anytls: 'bg-teal-500/10 text-teal-700 dark:text-teal-400',
  wireguard: 'bg-orange-500/10 text-orange-700 dark:text-orange-400',
  tailscale: 'bg-sky-500/10 text-sky-700 dark:text-sky-400',
  snell: 'bg-lime-500/10 text-lime-700 dark:text-lime-400',
}

export function isIpAddress(hostname: string): boolean {
  if (!hostname) return false

  const cleanHostname = hostname.replace(/^\[|\]$/g, '')
  const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/
  const ipv6Regex = /^([0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}$/

  return ipv4Regex.test(cleanHostname) || ipv6Regex.test(cleanHostname)
}
