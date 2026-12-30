/**
 * 将国家代码转换为对应的旗帜 emoji
 * 使用 Unicode 区域指示符号 (Regional Indicator Symbol)
 * @param countryCode 两字母国家代码，如 "US", "CN", "JP"
 * @returns 对应的旗帜 emoji，如 "🇺🇸", "🇨🇳", "🇯🇵"
 */
export function countryCodeToFlag(countryCode: string): string {
  if (!countryCode || countryCode.length !== 2) {
    return ''
  }

  // 将每个字母转换为对应的区域指示符号
  // 区域指示符号 A-Z 对应 Unicode 码点 127462-127487 (0x1F1E6-0x1F1FF)
  // 计算方式: 字母的 ASCII 码 + 127397 = 区域指示符号码点
  const codePoints = countryCode
    .toUpperCase()
    .split('')
    .map((char) => 127397 + char.charCodeAt(0))

  return String.fromCodePoint(...codePoints)
}

/**
 * 检查字符串中是否包含区域 emoji（旗帜）
 * 不限于开头位置，可以在任意位置
 */
export function hasRegionEmoji(text: string): boolean {
  if (!text) return false

  // 匹配区域指示符号对（旗帜 emoji）
  const regionEmojiRegex = /[\u{1F1E6}-\u{1F1FF}]{2}/u

  return regionEmojiRegex.test(text)
}

/**
 * 从 ipinfo.io 获取 IP 地理位置信息
 */
interface GeoIPInfo {
  ip: string
  country_code: string
  country: string
  continent_code?: string
  continent?: string
  asn?: string
  as_name?: string
  as_domain?: string
}

const IPINFO_TOKEN = (import.meta.env.VITE_IPINFO_TOKEN ?? '').trim()

export async function getGeoIPInfo(ip: string): Promise<GeoIPInfo> {
  if (!IPINFO_TOKEN) {
    throw new Error('未配置 VITE_IPINFO_TOKEN，已禁用外部 GeoIP 查询以保护隐私')
  }

  // 去除 IPv6 地址的方括号（如 [2a03:4000:6:d221::1] -> 2a03:4000:6:d221::1）
  const cleanIp = ip.replace(/^\[|\]$/g, '')

  const response = await fetch(
    `https://api.ipinfo.io/lite/${cleanIp}?token=${encodeURIComponent(IPINFO_TOKEN)}`
  )

  if (!response.ok) {
    throw new Error(`Failed to get GeoIP info: ${response.status}`)
  }

  return response.json()
}
