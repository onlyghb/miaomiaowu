import { describe, expect, it } from 'vitest'
import { stripSearchParam } from './url-actions'

describe('stripSearchParam', () => {
  it('clears only the specified search param while preserving sibling params', () => {
    const next = stripSearchParam(
      { action: 'import', inspect: '42', tab: 'all' },
      'action'
    )
    expect(next).toEqual({ action: undefined, inspect: '42', tab: 'all' })
  })

  it('does not mutate the input object', () => {
    const original = { focus: '7', action: 'create' }
    const next = stripSearchParam(original, 'focus')
    expect(original).toEqual({ focus: '7', action: 'create' })
    expect(next).toEqual({ focus: undefined, action: 'create' })
  })
})
