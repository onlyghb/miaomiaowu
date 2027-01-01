import {
  type SingboxRouteRule,
  type SingboxTemplateDoc,
  toStringArray,
} from './singbox-template-types'

export const VALID_STUDIO_OUTBOUND_TYPES = [
  'selector',
  'urltest',
  'direct',
] as const

const DEPRECATED_OUTBOUND_HINTS: Record<string, string> = {
  block:
    'sing-box 1.14 已移除 block 出站类型，请删除该出站并在「路由与规则集」中使用 action: "reject" 规则替代。',
  dns: 'sing-box 1.14 已移除 dns 出站类型，请删除该出站并在「路由与规则集」中使用 protocol: "dns" + action: "hijack-dns" 规则替代。',
}

export function isDeprecatedOutboundType(type: string | undefined): boolean {
  if (!type) return false
  return type in DEPRECATED_OUTBOUND_HINTS
}

export function getDeprecatedOutboundHint(
  type: string | undefined
): string | null {
  if (!type) return null
  return DEPRECATED_OUTBOUND_HINTS[type] ?? null
}

export function reorderList<T>(
  items: readonly T[],
  fromIndex: number,
  toIndex: number
): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return [...items]
  }
  const next = [...items]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)
  return next
}

interface TemplateTagCatalog {
  outboundTags: string[]
  dnsServerTags: string[]
  httpClientTags: string[]
  ruleSetTags: string[]
}

function uniqueNonEmpty(values: Array<string | undefined>): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of values) {
    const trimmed = raw?.trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      result.push(trimmed)
    }
  }
  return result
}

export function collectTemplateTags(
  doc: SingboxTemplateDoc
): TemplateTagCatalog {
  const outbounds = Array.isArray(doc.outbounds) ? doc.outbounds : []
  const endpoints = Array.isArray(doc.endpoints) ? doc.endpoints : []
  const dnsServers = Array.isArray(doc.dns?.servers) ? doc.dns.servers : []
  const httpClients = Array.isArray(doc.http_clients) ? doc.http_clients : []
  const ruleSets = Array.isArray(doc.route?.rule_set) ? doc.route.rule_set : []

  return {
    outboundTags: uniqueNonEmpty([
      ...outbounds.map((o) => o.tag),
      ...endpoints.map((e) => e.tag),
    ]),
    dnsServerTags: uniqueNonEmpty(dnsServers.map((s) => s.tag)),
    httpClientTags: uniqueNonEmpty(httpClients.map((c) => c.tag)),
    ruleSetTags: uniqueNonEmpty(ruleSets.map((r) => r.tag)),
  }
}

export type RouteMatcherKey =
  | 'rule_set'
  | 'protocol'
  | 'ip_is_private'
  | 'domain_suffix'
  | 'ip_cidr'
  | 'port'

interface RouteMatcherChip {
  key: RouteMatcherKey
  value: string
  display: string
}

export const ROUTE_MATCHER_OPTIONS: Array<{
  key: RouteMatcherKey
  label: string
  placeholder: string
}> = [
  { key: 'rule_set', label: 'rule_set', placeholder: 'geosite-cn, geoip-cn' },
  { key: 'protocol', label: 'protocol', placeholder: 'dns, http, tls, quic' },
  {
    key: 'domain_suffix',
    label: 'domain_suffix',
    placeholder: '.cn, .google.com',
  },
  {
    key: 'ip_cidr',
    label: 'ip_cidr',
    placeholder: '10.0.0.0/8, 192.168.0.0/16',
  },
  { key: 'port', label: 'port', placeholder: '53, 80, 443' },
  { key: 'ip_is_private', label: 'ip_is_private', placeholder: 'true' },
]

function toPortArray(value: unknown): number[] {
  if (typeof value === 'number' && Number.isInteger(value)) {
    return [value]
  }
  if (Array.isArray(value)) {
    return value.filter(
      (item): item is number =>
        typeof item === 'number' && Number.isInteger(item)
    )
  }
  return []
}

export function getRouteRuleMatcherChips(
  rule: SingboxRouteRule
): RouteMatcherChip[] {
  const chips: RouteMatcherChip[] = []

  for (const val of toStringArray(rule.rule_set)) {
    chips.push({ key: 'rule_set', value: val, display: `rule_set: ${val}` })
  }
  for (const val of toStringArray(rule.protocol)) {
    chips.push({ key: 'protocol', value: val, display: `protocol: ${val}` })
  }
  for (const val of toStringArray(rule.domain_suffix)) {
    chips.push({
      key: 'domain_suffix',
      value: val,
      display: `domain_suffix: ${val}`,
    })
  }
  for (const val of toStringArray(rule.ip_cidr)) {
    chips.push({ key: 'ip_cidr', value: val, display: `ip_cidr: ${val}` })
  }
  for (const port of toPortArray(rule.port)) {
    chips.push({
      key: 'port',
      value: String(port),
      display: `port: ${port}`,
    })
  }
  if (typeof rule.ip_is_private === 'boolean') {
    chips.push({
      key: 'ip_is_private',
      value: String(rule.ip_is_private),
      display: `ip_is_private: ${String(rule.ip_is_private)}`,
    })
  }

  return chips
}

export function addRouteRuleMatcherValue(
  rule: SingboxRouteRule,
  key: RouteMatcherKey,
  rawValue: string
): SingboxRouteRule {
  const next: SingboxRouteRule = { ...rule }

  if (key === 'ip_is_private') {
    next.ip_is_private = rawValue.trim().toLowerCase() !== 'false'
    return next
  }

  const tokens = rawValue
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (tokens.length === 0) {
    return next
  }

  if (key === 'port') {
    const existing = toPortArray(rule.port)
    const merged = [...existing]
    for (const token of tokens) {
      const parsed = Number(token)
      if (
        Number.isInteger(parsed) &&
        parsed >= 1 &&
        parsed <= 65535 &&
        !merged.includes(parsed)
      ) {
        merged.push(parsed)
      }
    }
    if (merged.length === 1) {
      next.port = merged[0]
    } else if (merged.length > 1) {
      next.port = merged
    }
    return next
  }

  const existing = toStringArray(rule[key])
  const merged = [...existing]
  for (const token of tokens) {
    if (!merged.includes(token)) {
      merged.push(token)
    }
  }
  if (key === 'protocol' && merged.length === 1) {
    next.protocol = merged[0]
  } else {
    next[key] = merged
  }
  return next
}

export function removeRouteRuleMatcherValue(
  rule: SingboxRouteRule,
  key: RouteMatcherKey,
  value: string
): SingboxRouteRule {
  const next: SingboxRouteRule = { ...rule }

  if (key === 'ip_is_private') {
    delete next.ip_is_private
    return next
  }

  if (key === 'port') {
    const remaining = toPortArray(rule.port).filter((p) => String(p) !== value)
    if (remaining.length === 0) {
      delete next.port
    } else if (remaining.length === 1) {
      next.port = remaining[0]
    } else {
      next.port = remaining
    }
    return next
  }

  const remaining = toStringArray(rule[key]).filter((item) => item !== value)
  if (remaining.length === 0) {
    delete next[key]
  } else if (key === 'protocol' && remaining.length === 1) {
    next.protocol = remaining[0]
  } else {
    next[key] = remaining
  }
  return next
}

export function generateCloneFilename(
  sourceName: string,
  existingNames: readonly string[]
): string {
  const existingSet = new Set(existingNames.map((n) => n.toLowerCase()))
  const base = sourceName.toLowerCase().endsWith('.json')
    ? sourceName.slice(0, -5)
    : sourceName

  const firstCandidate = `${base}-copy.json`
  if (!existingSet.has(firstCandidate.toLowerCase())) {
    return firstCandidate
  }
  let counter = 2
  while (existingSet.has(`${base}-copy-${counter}.json`.toLowerCase())) {
    counter++
  }
  return `${base}-copy-${counter}.json`
}

interface DiffRow {
  type: 'equal' | 'add' | 'remove'
  leftLine: number | null
  rightLine: number | null
  leftText: string
  rightText: string
}

interface LineDiffResult {
  rows: DiffRow[]
  addedCount: number
  removedCount: number
}

/**
 * Computes a line-by-line side-by-side diff using LCS dynamic programming
 * (with a safe fallback for very large files).
 */
export function computeLineDiff(
  leftContent: string,
  rightContent: string
): LineDiffResult {
  const leftLines = leftContent === '' ? [] : leftContent.split('\n')
  const rightLines = rightContent === '' ? [] : rightContent.split('\n')
  const m = leftLines.length
  const n = rightLines.length

  // Guard against huge quadratic DP allocation
  if (m * n > 2_500_000) {
    const rows: DiffRow[] = []
    let addedCount = 0
    let removedCount = 0
    const maxLen = Math.max(m, n)
    for (let i = 0; i < maxLen; i++) {
      const l = i < m ? leftLines[i] : undefined
      const r = i < n ? rightLines[i] : undefined
      if (l !== undefined && r !== undefined && l === r) {
        rows.push({
          type: 'equal',
          leftLine: i + 1,
          rightLine: i + 1,
          leftText: l,
          rightText: r,
        })
      } else {
        if (l !== undefined) {
          removedCount++
          rows.push({
            type: 'remove',
            leftLine: i + 1,
            rightLine: null,
            leftText: l,
            rightText: '',
          })
        }
        if (r !== undefined) {
          addedCount++
          rows.push({
            type: 'add',
            leftLine: null,
            rightLine: i + 1,
            leftText: '',
            rightText: r,
          })
        }
      }
    }
    return { rows, addedCount, removedCount }
  }

  const dp: Uint32Array[] = Array.from(
    { length: m + 1 },
    () => new Uint32Array(n + 1)
  )
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (leftLines[i] === rightLines[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1]
      }
    }
  }

  const rows: DiffRow[] = []
  let addedCount = 0
  let removedCount = 0
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (leftLines[i] === rightLines[j]) {
      rows.push({
        type: 'equal',
        leftLine: i + 1,
        rightLine: j + 1,
        leftText: leftLines[i],
        rightText: rightLines[j],
      })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      removedCount++
      rows.push({
        type: 'remove',
        leftLine: i + 1,
        rightLine: null,
        leftText: leftLines[i],
        rightText: '',
      })
      i++
    } else {
      addedCount++
      rows.push({
        type: 'add',
        leftLine: null,
        rightLine: j + 1,
        leftText: '',
        rightText: rightLines[j],
      })
      j++
    }
  }
  while (i < m) {
    removedCount++
    rows.push({
      type: 'remove',
      leftLine: i + 1,
      rightLine: null,
      leftText: leftLines[i],
      rightText: '',
    })
    i++
  }
  while (j < n) {
    addedCount++
    rows.push({
      type: 'add',
      leftLine: null,
      rightLine: j + 1,
      leftText: '',
      rightText: rightLines[j],
    })
    j++
  }

  return { rows, addedCount, removedCount }
}
