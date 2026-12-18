import { afterEach, expect, it, vi } from 'vitest'
import { subscribeAuxiliaryCloseShortcut } from './auxiliary-close-shortcut'

afterEach(() => vi.unstubAllGlobals())

it('closes the panel preview first, then only the focused auxiliary window', () => {
  const preview = vi.fn()
  const dialogs = [
    {
      checkVisibility: () => true,
      getAttribute: () => 'open',
      querySelector: () => ({ click: preview })
    }
  ]
  vi.stubGlobal('document', { querySelectorAll: () => dialogs })
  const screenSnap = { close: vi.fn() }
  const tccGuide = { close: vi.fn() }
  const unsubscribe = vi.fn()
  const onCloseActiveTab = vi.fn((_listener: () => void) => unsubscribe)
  vi.stubGlobal('window', { cowooDesktop: { screenSnap, tccGuide, onCloseActiveTab } })
  expect(subscribeAuxiliaryCloseShortcut('screen-snap-overlay')).toBeUndefined()
  expect(onCloseActiveTab).not.toHaveBeenCalled()

  const off = subscribeAuxiliaryCloseShortcut('screen-snap-panel')
  const closePanel = onCloseActiveTab.mock.calls[0]![0]
  closePanel()
  expect(preview).toHaveBeenCalledOnce()
  expect(screenSnap.close).not.toHaveBeenCalled()
  dialogs.pop()
  closePanel()
  expect(screenSnap.close).toHaveBeenCalledOnce()
  expect(tccGuide.close).not.toHaveBeenCalled()
  off?.()
  expect(unsubscribe).toHaveBeenCalledOnce()

  subscribeAuxiliaryCloseShortcut('tcc-guide')
  onCloseActiveTab.mock.calls[1]![0]()
  expect(tccGuide.close).toHaveBeenCalledOnce()
  expect(screenSnap.close).toHaveBeenCalledOnce()
})
