import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { Popover, PopoverContent } from './popover'

// Render the real Radix content inline because the Node test has no portal target.
vi.mock('radix-ui', async (importOriginal) => {
  const radix = await importOriginal<typeof import('radix-ui')>()
  const { Fragment } = await import('react')
  return { ...radix, Popover: { ...radix.Popover, Portal: Fragment } }
})

it('gives an open Radix popover its own hidden shortcut target before the controls', () => {
  const html = renderToStaticMarkup(
    createElement(
      Popover,
      { defaultOpen: true },
      createElement(PopoverContent, null, createElement('button', null, 'Choose'))
    )
  )
  const firstControl = /<div[^>]*role="dialog"[^>]*>(<button[^>]*>)/.exec(html)?.[1]
  expect(firstControl).toContain('data-slot="dialog-dismiss"')
  expect(firstControl).toContain('hidden=""')
})
