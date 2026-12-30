export type SubscriptionLinkTarget = {
  filename: string
  file_short_code?: string
  custom_short_code?: string
  raw_output?: boolean
}

type SubscriptionLinkMode = 'short' | 'standard' | 'unavailable'

type SubscriptionLinkResult = {
  url: string
  mode: SubscriptionLinkMode
}

export function needsTokenFallback(
  files: SubscriptionLinkTarget[],
  userShortCode: string
): boolean {
  if (files.length === 0) {
    return false
  }

  const normalizedUserShortCode = userShortCode.trim()
  if (!normalizedUserShortCode) {
    return true
  }

  return files.some(
    (file) => !file.custom_short_code?.trim() && !file.file_short_code?.trim()
  )
}

export function resolveSubscriptionLink(params: {
  file: SubscriptionLinkTarget
  userShortCode: string
  userToken: string
  baseURL: string
  clientType?: string
}): SubscriptionLinkResult {
  const { file, userShortCode, userToken, baseURL, clientType } = params
  const fileCode = (file.custom_short_code || file.file_short_code || '').trim()
  const normalizedUserShortCode = userShortCode.trim()

  if (fileCode && normalizedUserShortCode) {
    const url = new URL(`/${fileCode}${normalizedUserShortCode}`, baseURL)
    if (clientType && !file.raw_output) {
      url.searchParams.set('t', clientType)
    }
    return { url: url.toString(), mode: 'short' }
  }

  const normalizedToken = userToken.trim()
  const normalizedFilename = file.filename.trim()
  if (normalizedToken && normalizedFilename) {
    const url = new URL('/api/singbox/subscribe', baseURL)
    url.searchParams.set('filename', normalizedFilename)
    url.searchParams.set('token', normalizedToken)
    if (clientType && !file.raw_output) {
      url.searchParams.set('t', clientType)
    }
    return { url: url.toString(), mode: 'standard' }
  }

  return { url: '', mode: 'unavailable' }
}
