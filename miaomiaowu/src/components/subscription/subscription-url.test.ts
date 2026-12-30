import { describe, expect, it } from 'vitest'
import {
  needsTokenFallback,
  resolveSubscriptionLink,
  type SubscriptionLinkTarget,
} from './subscription-url'

const BASE_URL = 'https://sub.example.com'

const shortCodeFile: SubscriptionLinkTarget = {
  filename: 'prod_all.json',
  file_short_code: 'abc123',
  raw_output: false,
}

const customShortCodeFile: SubscriptionLinkTarget = {
  filename: 'vip.json',
  file_short_code: 'abc123',
  custom_short_code: 'vip01',
  raw_output: false,
}

const noShortCodeFile: SubscriptionLinkTarget = {
  filename: 'prod_all.json',
  file_short_code: '',
  custom_short_code: '',
  raw_output: false,
}

const rawOutputFile: SubscriptionLinkTarget = {
  filename: 'static_raw.json',
  file_short_code: '',
  custom_short_code: '',
  raw_output: true,
}

describe('needsTokenFallback', () => {
  it('returns false when subscription list is empty', () => {
    expect(needsTokenFallback([], '')).toBe(false)
    expect(needsTokenFallback([], 'usr01')).toBe(false)
  })

  it('returns false when userShortCode and every file short code are present', () => {
    expect(
      needsTokenFallback([shortCodeFile, customShortCodeFile], 'usr01')
    ).toBe(false)
  })

  it('returns true when userShortCode is empty or whitespace', () => {
    expect(needsTokenFallback([shortCodeFile], '')).toBe(true)
    expect(needsTokenFallback([shortCodeFile], '   ')).toBe(true)
  })

  it('returns true when any file is missing both file_short_code and custom_short_code', () => {
    expect(needsTokenFallback([shortCodeFile, noShortCodeFile], 'usr01')).toBe(
      true
    )
  })
})

describe('resolveSubscriptionLink', () => {
  it('builds short-link URLs with optional clientType when short codes are present', () => {
    expect(
      resolveSubscriptionLink({
        file: shortCodeFile,
        userShortCode: 'usr01',
        userToken: 'tok_unused',
        baseURL: BASE_URL,
        clientType: 'auto',
      })
    ).toEqual({
      url: 'https://sub.example.com/abc123usr01?t=auto',
      mode: 'short',
    })

    expect(
      resolveSubscriptionLink({
        file: customShortCodeFile,
        userShortCode: 'usr01',
        userToken: '',
        baseURL: BASE_URL,
        clientType: 'clash',
      })
    ).toEqual({
      url: 'https://sub.example.com/vip01usr01?t=clash',
      mode: 'short',
    })
  })

  it('omits t parameter in short-link mode when raw_output is true', () => {
    expect(
      resolveSubscriptionLink({
        file: { ...shortCodeFile, raw_output: true },
        userShortCode: 'usr01',
        userToken: '',
        baseURL: BASE_URL,
        clientType: 'sing-box',
      })
    ).toEqual({
      url: 'https://sub.example.com/abc123usr01',
      mode: 'short',
    })
  })

  it.each(['auto', 'sing-box', 'clash', 'shadowrocket', 'v2ray'])(
    'falls back to /api/singbox/subscribe with token and t=%s when short codes are missing',
    (clientType) => {
      expect(
        resolveSubscriptionLink({
          file: noShortCodeFile,
          userShortCode: '',
          userToken: 'mmw_tok_8f3a9c2e',
          baseURL: BASE_URL,
          clientType,
        })
      ).toEqual({
        url: `https://sub.example.com/api/singbox/subscribe?filename=prod_all.json&token=mmw_tok_8f3a9c2e&t=${clientType}`,
        mode: 'standard',
      })
    }
  )

  it('omits t parameter in token fallback mode when raw_output is true', () => {
    expect(
      resolveSubscriptionLink({
        file: rawOutputFile,
        userShortCode: '',
        userToken: 'mmw_tok_8f3a9c2e',
        baseURL: BASE_URL,
        clientType: 'auto',
      })
    ).toEqual({
      url: 'https://sub.example.com/api/singbox/subscribe?filename=static_raw.json&token=mmw_tok_8f3a9c2e',
      mode: 'standard',
    })
  })

  it('returns unavailable when both short codes and userToken are missing', () => {
    expect(
      resolveSubscriptionLink({
        file: noShortCodeFile,
        userShortCode: '',
        userToken: '',
        baseURL: BASE_URL,
        clientType: 'auto',
      })
    ).toEqual({
      url: '',
      mode: 'unavailable',
    })
  })

  it('returns unavailable when short codes are missing and filename is empty', () => {
    expect(
      resolveSubscriptionLink({
        file: { ...noShortCodeFile, filename: '   ' },
        userShortCode: '',
        userToken: 'mmw_tok_8f3a9c2e',
        baseURL: BASE_URL,
        clientType: 'auto',
      })
    ).toEqual({
      url: '',
      mode: 'unavailable',
    })
  })
})
