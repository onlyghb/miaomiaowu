export type JsonTokenType =
  | 'key'
  | 'string'
  | 'number'
  | 'boolean'
  | 'null'
  | 'punctuation'

export interface JsonToken {
  type: JsonTokenType
  value: string
}

export interface TokenizeJsonOptions {
  splitKeyColon?: boolean
}

const JSON_TOKEN_REGEX =
  /("(?:\\u[\da-fA-F]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|[{}[\],:])/g

export function tokenizeJson(
  input: string,
  options: TokenizeJsonOptions = {}
): JsonToken[] {
  const { splitKeyColon = false } = options
  const tokens: JsonToken[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  JSON_TOKEN_REGEX.lastIndex = 0
  while ((match = JSON_TOKEN_REGEX.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({
        type: 'punctuation',
        value: input.slice(lastIndex, match.index),
      })
    }
    const value = match[0]
    if (value.startsWith('"')) {
      if (value.endsWith(':')) {
        if (splitKeyColon) {
          const colonIdx = value.lastIndexOf(':')
          tokens.push({ type: 'key', value: value.slice(0, colonIdx) })
          tokens.push({ type: 'punctuation', value: value.slice(colonIdx) })
        } else {
          tokens.push({ type: 'key', value })
        }
      } else {
        tokens.push({ type: 'string', value })
      }
    } else if (value === 'true' || value === 'false') {
      tokens.push({ type: 'boolean', value })
    } else if (value === 'null') {
      tokens.push({ type: 'null', value })
    } else if (/^-?\d/.test(value)) {
      tokens.push({ type: 'number', value })
    } else {
      tokens.push({ type: 'punctuation', value })
    }
    lastIndex = match.index + value.length
  }

  if (lastIndex < input.length) {
    tokens.push({ type: 'punctuation', value: input.slice(lastIndex) })
  }

  return tokens
}
