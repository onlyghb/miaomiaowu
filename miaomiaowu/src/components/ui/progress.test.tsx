import { createRef } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Progress } from './progress'

describe('Progress', () => {
  it('is a plain React 19 function component and renders default props', () => {
    expect(typeof Progress).toBe('function')

    const html = renderToStaticMarkup(<Progress />)

    expect(html).toContain('data-slot="progress"')
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-valuemin="0"')
    expect(html).toContain('aria-valuemax="100"')
    expect(html).toContain('aria-valuenow="0"')
    expect(html).toContain('transform:translateX(-100%)')
  })

  it('computes percentage for custom value and max', () => {
    const html = renderToStaticMarkup(<Progress value={25} max={50} />)

    expect(html).toContain('aria-valuemax="50"')
    expect(html).toContain('aria-valuenow="50"')
    expect(html).toContain('transform:translateX(-50%)')
  })

  it('clamps percentage when value is below 0 or above max', () => {
    const lowHtml = renderToStaticMarkup(<Progress value={-25} max={100} />)
    expect(lowHtml).toContain('aria-valuenow="0"')
    expect(lowHtml).toContain('transform:translateX(-100%)')

    const highHtml = renderToStaticMarkup(<Progress value={180} max={100} />)
    expect(highHtml).toContain('aria-valuenow="100"')
    expect(highHtml).toContain('transform:translateX(0%)')
  })

  it('merges className, forwards extra div props, and accepts a ref prop', () => {
    const ref = createRef<HTMLDivElement>()
    const html = renderToStaticMarkup(
      <Progress
        ref={ref}
        value={40}
        className='custom-progress h-4'
        aria-label='下载进度'
        data-testid='update-progress'
      />
    )

    expect(html).toContain('h-4')
    expect(html).toContain('custom-progress')
    expect(html).toContain('aria-label="下载进度"')
    expect(html).toContain('data-testid="update-progress"')
    expect(html).toContain('aria-valuenow="40"')
    expect(html).toContain('transform:translateX(-60%)')
  })
})
