import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { QueryErrorAlert } from './query-error-alert'

function findElement(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean
): ReactElement<Record<string, unknown>> | null {
  if (!isValidElement(node)) return null
  const el = node as ReactElement<Record<string, unknown>>
  if (predicate(el)) return el
  const children = el.props.children as ReactNode
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findElement(child, predicate)
      if (found) return found
    }
  } else if (children) {
    return findElement(children, predicate)
  }
  return null
}

describe('QueryErrorAlert', () => {
  it('renders full default mode with title, description, type=button, and retry button', () => {
    const onRetry = vi.fn()
    const html = renderToStaticMarkup(
      <QueryErrorAlert
        title='加载订阅链接失败'
        description='无法获取订阅列表，请检查网络连接后重试。'
        onRetry={onRetry}
      />
    )

    expect(html).toContain('role="alert"')
    expect(html).toContain('data-slot="alert-title"')
    expect(html).toContain('加载订阅链接失败')
    expect(html).toContain('无法获取订阅列表，请检查网络连接后重试。')
    expect(html).toContain('type="button"')
    expect(html).toContain('重试')
    expect(html).toContain('mt-2 shrink-0 sm:mt-0')
    expect(html).not.toContain('py-2.5')
    expect(html).not.toContain('animate-spin')
  })

  it('renders compact mode without title element when title is omitted', () => {
    const html = renderToStaticMarkup(
      <QueryErrorAlert
        compact
        description='无法加载节点标签，请重试后再保存。'
        onRetry={vi.fn()}
      />
    )

    expect(html).toContain('py-2.5')
    expect(html).toContain('text-xs')
    expect(html).toContain('h-7 px-2 text-xs')
    expect(html).toContain('无法加载节点标签，请重试后再保存。')
    expect(html).toContain('type="button"')
    expect(html).not.toContain('data-slot="alert-title"')
  })

  it('omits AlertTitle when title is an empty string', () => {
    const html = renderToStaticMarkup(
      <QueryErrorAlert title='' description='加载失败' onRetry={vi.fn()} />
    )

    expect(html).not.toContain('data-slot="alert-title"')
    expect(html).toContain('加载失败')
  })

  it('disables the retry button and spins the icon while isRetrying is true', () => {
    const html = renderToStaticMarkup(
      <QueryErrorAlert
        compact
        description='无法加载节点列表，请重试后再保存。'
        isRetrying
        onRetry={vi.fn()}
      />
    )

    expect(html).toContain('disabled=""')
    expect(html).toContain('animate-spin')
  })

  it('invokes onRetry when retry button is clicked', () => {
    const onRetry = vi.fn()
    const tree = QueryErrorAlert({
      title: '加载失败',
      description: '请重试',
      onRetry,
    })

    const retryButton = findElement(
      tree,
      (el) => typeof el.props.onClick === 'function'
    )
    expect(retryButton).not.toBeNull()
    expect(retryButton?.props.type).toBe('button')
    expect(retryButton?.props.disabled).toBe(false)
    ;(retryButton?.props.onClick as () => void)()
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
