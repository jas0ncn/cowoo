import { afterEach, expect, it, vi } from 'vitest'
import {
  listenForPickerDismissal,
  notifyScreenSnapOverlayPress
} from './screen-snap-picker-dismissal'

function setup() {
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', new EventTarget())
  const picker = new EventTarget() as HTMLElement
  const dismiss = vi.fn()
  const dispose = listenForPickerDismissal(picker, dismiss)
  return { picker, dismiss, dispose }
}

afterEach(() => vi.unstubAllGlobals())

it('leaves trigger and menu presses to the picker and passes outside presses to the clicked control', () => {
  const { picker, dismiss, dispose } = setup()
  try {
    const inside = new Event('pointerdown')
    inside.composedPath = () => [new EventTarget(), picker, document]
    document.dispatchEvent(inside)
    expect(dismiss).not.toHaveBeenCalled()

    const clicked = vi.fn()
    document.addEventListener('pointerdown', clicked)
    const outside = new Event('pointerdown', { cancelable: true })
    document.dispatchEvent(outside)
    expect(dismiss).toHaveBeenCalledOnce()
    expect(clicked).toHaveBeenCalledOnce()
    expect(outside.defaultPrevented).toBe(false)
  } finally {
    dispose()
  }
})

it('dismisses on loss of window focus and removes listeners after closing', () => {
  const { dismiss, dispose } = setup()
  window.dispatchEvent(new Event('blur'))
  dispose()
  window.dispatchEvent(new Event('blur'))
  document.dispatchEvent(new Event('pointerdown'))
  expect(dismiss).toHaveBeenCalledOnce()
})

it('dismisses only the currently open picker on a press in the non-focusable overlay', async () => {
  const previous = setup()
  previous.dispose()
  const current = setup()
  try {
    notifyScreenSnapOverlayPress()
    await vi.waitFor(() => expect(current.dismiss).toHaveBeenCalledOnce())
    expect(previous.dismiss).not.toHaveBeenCalled()
  } finally {
    current.dispose()
  }
})
