import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { WorkspaceCountBadge } from './workspace-count-badge'

describe('WorkspaceCountBadge', () => {
  it('hides when count is zero or negative and caps above 99 at 99+', () => {
    expect(renderToStaticMarkup(createElement(WorkspaceCountBadge, { count: 0 }))).toBe('')
    expect(renderToStaticMarkup(createElement(WorkspaceCountBadge, { count: -1 }))).toBe('')
    expect(renderToStaticMarkup(createElement(WorkspaceCountBadge, { count: 100 }))).toContain(
      '>99+<'
    )
  })

  it('renders restrained 12px corner badge for toolbar, borderless inline count, and home pill', () => {
    const toolbar = renderToStaticMarkup(
      createElement(WorkspaceCountBadge, { count: 23, variant: 'toolbar' })
    )
    expect(toolbar).toContain('h-3 min-w-3')
    expect(toolbar).toContain('-top-[3px] -right-[3px]')
    expect(toolbar).toContain('group-data-[active=true]:bg-primary')
    expect(toolbar).toContain('>23<')

    const inline = renderToStaticMarkup(
      createElement(WorkspaceCountBadge, { count: 21, variant: 'inline' })
    )
    expect(inline).toContain('text-brand-text')
    expect(inline).toContain('tabular-nums')
    expect(inline).not.toContain('absolute')
    expect(inline).not.toContain('rounded-full')
    expect(inline).toContain('>21<')

    const home = renderToStaticMarkup(
      createElement(WorkspaceCountBadge, { count: 8, variant: 'home' })
    )
    expect(home).toContain('bg-brand-soft')
    expect(home).toContain('>8<')
  })
})
