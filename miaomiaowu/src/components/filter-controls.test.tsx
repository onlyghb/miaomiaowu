import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ClearableSearchInput, FilterPillGroup } from './filter-controls'

function findElements(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
  acc: Array<ReactElement<Record<string, unknown>>> = []
): Array<ReactElement<Record<string, unknown>>> {
  if (!isValidElement(node)) return acc
  const el = node as ReactElement<Record<string, unknown>>
  if (predicate(el)) acc.push(el)
  const children = el.props.children as ReactNode
  if (Array.isArray(children)) {
    for (const child of children) {
      findElements(child, predicate, acc)
    }
  } else if (children) {
    findElements(children, predicate, acc)
  }
  return acc
}

describe('ClearableSearchInput', () => {
  it('renders search input with placeholder and aria-label and hides clear button when empty', () => {
    const html = renderToStaticMarkup(
      <ClearableSearchInput
        value=''
        onChange={vi.fn()}
        placeholder='搜索用户名、昵称或邮箱...'
        ariaLabel='搜索用户'
      />
    )

    expect(html).toContain('placeholder="搜索用户名、昵称或邮箱..."')
    expect(html).toContain('aria-label="搜索用户"')
    expect(html).toContain('h-9 pr-8 pl-9 text-sm')
    expect(html).not.toContain('aria-label="清除搜索"')
  })

  it('renders clear button when value is non-empty and invokes onChange on input and clear', () => {
    const onChange = vi.fn()
    const html = renderToStaticMarkup(
      <ClearableSearchInput
        value='alice'
        onChange={onChange}
        placeholder='搜索订阅名称、描述或模板...'
        ariaLabel='搜索订阅'
      />
    )

    expect(html).toContain('value="alice"')
    expect(html).toContain('aria-label="清除搜索"')

    const tree = ClearableSearchInput({
      value: 'alice',
      onChange,
      placeholder: '搜索订阅名称、描述或模板...',
      ariaLabel: '搜索订阅',
    })

    const inputs = findElements(
      tree,
      (el) => typeof el.props.onChange === 'function'
    )
    expect(inputs).toHaveLength(1)
    ;(inputs[0].props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: 'bob' },
    })
    expect(onChange).toHaveBeenCalledWith('bob')

    const clearButtons = findElements(
      tree,
      (el) => el.type === 'button' && el.props['aria-label'] === '清除搜索'
    )
    expect(clearButtons).toHaveLength(1)
    ;(clearButtons[0].props.onClick as () => void)()
    expect(onChange).toHaveBeenCalledWith('')
  })
})

describe('FilterPillGroup', () => {
  const OPTIONS = [
    { value: 'all', label: '全部' },
    { value: 'admin', label: '管理员' },
    { value: 'user', label: '普通用户' },
  ] as const

  it('renders group role, aria-label, aria-pressed states, and non-zero count badges excluding all', () => {
    const html = renderToStaticMarkup(
      <FilterPillGroup
        ariaLabel='角色筛选'
        options={OPTIONS}
        value='admin'
        onChange={vi.fn()}
        counts={{ all: 5, admin: 2, user: 0 }}
      />
    )

    expect(html).toContain('role="group"')
    expect(html).toContain('aria-label="角色筛选"')
    expect(html).toContain('aria-pressed="true"')
    expect(html).toContain('aria-pressed="false"')
    expect(html).toContain('>全部</span></button>')
    expect(html).toContain(
      '>管理员</span><span class="font-mono text-[11px] opacity-90">2</span>'
    )
    expect(html).toContain('>普通用户</span></button>')
  })

  it('calls onChange with clicked option value', () => {
    const onChange = vi.fn()
    const tree = FilterPillGroup({
      ariaLabel: '角色筛选',
      options: OPTIONS,
      value: 'all',
      onChange,
      counts: { all: 3, admin: 1, user: 2 },
    })

    const buttons = findElements(tree, (el) => el.type === 'button')
    expect(buttons).toHaveLength(3)
    ;(buttons[2].props.onClick as () => void)()
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('user')
  })
})
