import { describe, expect, it } from 'vitest'
import {
  tokenizeJson,
  type JsonToken,
  type JsonTokenType,
  type TokenizeJsonOptions,
} from '@/lib/json-highlight'

function joinTokens(tokens: JsonToken[]): string {
  return tokens.map((token) => token.value).join('')
}

describe('tokenizeJson', () => {
  it('returns an empty array for empty input', () => {
    expect(tokenizeJson('')).toEqual([])
    expect(tokenizeJson('', { splitKeyColon: true })).toEqual([])
  })

  it('classifies all JSON token types with splitKeyColon disabled by default', () => {
    const input =
      '{"str": "hello", "num": 42, "boolT": true, "boolF": false, "empty": null}'
    const tokens = tokenizeJson(input)

    expect(joinTokens(tokens)).toBe(input)
    expect(tokens.filter((t) => t.type === 'key').map((t) => t.value)).toEqual([
      '"str":',
      '"num":',
      '"boolT":',
      '"boolF":',
      '"empty":',
    ])
    expect(
      tokens.filter((t) => t.type === 'string').map((t) => t.value)
    ).toEqual(['"hello"'])
    expect(
      tokens.filter((t) => t.type === 'number').map((t) => t.value)
    ).toEqual(['42'])
    expect(
      tokens.filter((t) => t.type === 'boolean').map((t) => t.value)
    ).toEqual(['true', 'false'])
    expect(tokens.filter((t) => t.type === 'null').map((t) => t.value)).toEqual(
      ['null']
    )

    const tokenTypes: Set<JsonTokenType> = new Set(tokens.map((t) => t.type))
    expect(tokenTypes).toEqual(
      new Set(['key', 'string', 'number', 'boolean', 'null', 'punctuation'])
    )
  })

  it('splits trailing key colons into punctuation tokens when splitKeyColon is true', () => {
    const options: TokenizeJsonOptions = { splitKeyColon: true }
    const input = '  "server_port" : 443,'
    const tokens = tokenizeJson(input, options)

    expect(joinTokens(tokens)).toBe(input)
    expect(tokens).toEqual([
      { type: 'punctuation', value: '  ' },
      { type: 'key', value: '"server_port" ' },
      { type: 'punctuation', value: ':' },
      { type: 'punctuation', value: ' ' },
      { type: 'number', value: '443' },
      { type: 'punctuation', value: ',' },
    ])
  })

  it('handles escaped quotes and unicode escapes inside keys and strings', () => {
    const input = '{"a\\"b": "line\\n\\u4e2d\\u6587\\"ok\\""}'
    const tokens = tokenizeJson(input)

    expect(joinTokens(tokens)).toBe(input)
    expect(tokens.find((t) => t.type === 'key')?.value).toBe('"a\\"b":')
    expect(tokens.find((t) => t.type === 'string')?.value).toBe(
      '"line\\n\\u4e2d\\u6587\\"ok\\""'
    )
  })

  it('handles negative, decimal, and scientific notation numbers', () => {
    const input = '[-1, 3.14, 1e10, -2.5E-3, 6.02e+23]'
    const tokens = tokenizeJson(input)

    expect(joinTokens(tokens)).toBe(input)
    expect(
      tokens.filter((t) => t.type === 'number').map((t) => t.value)
    ).toEqual(['-1', '3.14', '1e10', '-2.5E-3', '6.02e+23'])
  })

  it('preserves whitespace and indentation across multiline JSON', () => {
    const input =
      '{\n  "type": "vless",\n  "tls": {\n    "enabled": true\n  }\n}'
    const tokens = tokenizeJson(input)

    expect(joinTokens(tokens)).toBe(input)
  })

  it('handles partial and malformed JSON gracefully without throwing', () => {
    const malformedInputs = [
      '{"unterminated": "abc',
      '{"bare": undefined, trailing',
      '::: ??? <<<',
    ]

    for (const input of malformedInputs) {
      const tokens = tokenizeJson(input)
      expect(joinTokens(tokens)).toBe(input)
      expect(tokens.length).toBeGreaterThan(0)
    }
  })

  it('resets internal regex state across repeated calls', () => {
    const input = '{"k": 1}'
    const first = tokenizeJson(input)
    const second = tokenizeJson(input)
    const third = tokenizeJson(input, { splitKeyColon: true })

    expect(first).toEqual(second)
    expect(joinTokens(third)).toBe(input)
    expect(third.find((t) => t.type === 'key')?.value).toBe('"k"')
  })
})
