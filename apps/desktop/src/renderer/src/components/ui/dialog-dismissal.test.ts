import { afterEach, expect, it, vi } from 'vitest'
import { canDismissOnEscape, requestTopDialogClose } from './dialog-dismissal'

afterEach(() => vi.unstubAllGlobals())

function dialog(click?: () => void, state = 'open') {
  return {
    checkVisibility: () => true,
    getAttribute: (name: string) => (name === 'data-state' ? state : null),
    querySelector: (selector: string) =>
      click && selector === ':scope > [data-slot="dialog-dismiss"]' ? { click } : null
  }
}

it('targets only the top visible dialog even when it refuses to close', () => {
  const parent = vi.fn()
  const busy = vi.fn()
  const dialogs = [dialog(parent), dialog(busy), { checkVisibility: () => false }]
  vi.stubGlobal('document', { querySelectorAll: () => dialogs })
  expect(requestTopDialogClose()).toBe(true)
  expect(busy).toHaveBeenCalledOnce()
  expect(parent).not.toHaveBeenCalled()
  dialogs.splice(1)
  expect(requestTopDialogClose()).toBe(true)
  expect(parent).toHaveBeenCalledOnce()
  dialogs.pop()
  expect(requestTopDialogClose()).toBe(false)
})

it('absorbs the shortcut while a dialog is saving or animating out', () => {
  const click = vi.fn()
  for (const top of [dialog(), dialog(click, 'closed')]) {
    vi.stubGlobal('document', { querySelectorAll: () => [dialog(click), top] })
    expect(requestTopDialogClose()).toBe(true)
  }
  expect(click).not.toHaveBeenCalled()
})

it('allows only an unhandled Escape outside dialogs to dismiss a drawer or settings', () => {
  const event = { key: 'Escape', defaultPrevented: false }
  for (const role of ['dialog', 'alertdialog']) {
    vi.stubGlobal('document', {
      querySelector: (selector: string) => (selector.includes(`[role="${role}"]`) ? {} : null)
    })
    expect(canDismissOnEscape(event)).toBe(false)
  }
  vi.stubGlobal('document', { querySelector: () => null })
  expect(canDismissOnEscape({ ...event, defaultPrevented: true })).toBe(false)
  expect(canDismissOnEscape({ ...event, key: 'Enter' })).toBe(false)
  expect(canDismissOnEscape(event)).toBe(true)
})
