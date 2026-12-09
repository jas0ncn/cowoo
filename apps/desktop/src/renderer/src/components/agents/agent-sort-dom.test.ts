import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  attachPointerSessionListeners,
  resolveSortableItemElement,
  suppressTrailingClick
} from './agent-sort-dom'

interface RecordedListener {
  readonly type: string
  readonly listener: EventListener
  readonly capture: boolean
}

function installMockWindow() {
  const listeners: RecordedListener[] = []
  const mockWindow = {
    addEventListener(
      type: string,
      listener: EventListener,
      options?: boolean | AddEventListenerOptions
    ) {
      const capture = typeof options === 'boolean' ? options : Boolean(options?.capture)
      listeners.push({ type, listener, capture })
    },
    removeEventListener(
      type: string,
      listener: EventListener,
      options?: boolean | EventListenerOptions
    ) {
      const capture = typeof options === 'boolean' ? options : Boolean(options?.capture)
      const index = listeners.findIndex(
        (entry) => entry.type === type && entry.listener === listener && entry.capture === capture
      )
      if (index !== -1) listeners.splice(index, 1)
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    dispatch(type: string, event: Partial<Event>, capturePhase: boolean) {
      for (const entry of listeners.slice()) {
        if (entry.type === type && entry.capture === capturePhase) {
          entry.listener(event as Event)
        }
      }
    }
  }
  vi.stubGlobal('window', mockWindow)
  return { mockWindow, listeners }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('agent-sort-dom pointer listeners', () => {
  it('registers blur without capture and ignores descendant element blur events', () => {
    const { mockWindow, listeners } = installMockWindow()
    const onMove = vi.fn()
    const onUp = vi.fn()
    const onCancel = vi.fn()
    const onKeyDown = vi.fn()

    const cleanup = attachPointerSessionListeners({ onMove, onUp, onCancel, onKeyDown })

    const blurEntry = listeners.find((entry) => entry.type === 'blur')
    expect(blurEntry).toBeDefined()
    expect(blurEntry?.capture).toBe(false)

    // Simulating an element blur during mousedown focus transfer must never cancel the drag.
    const fakeInputElement = { nodeName: 'INPUT' } as unknown as EventTarget
    mockWindow.dispatch('blur', { target: fakeInputElement }, true)
    mockWindow.dispatch('blur', { target: fakeInputElement }, false)
    expect(onCancel).not.toHaveBeenCalled()

    // Only a true window-level blur cancels the active drag session.
    mockWindow.dispatch('blur', { target: mockWindow as unknown as EventTarget }, false)
    expect(onCancel).toHaveBeenCalledTimes(1)

    cleanup()
    expect(listeners).toHaveLength(0)
  })

  it('suppresses a trailing synthetic click in capture phase and detaches after timeout', () => {
    vi.useFakeTimers()
    const { mockWindow, listeners } = installMockWindow()

    suppressTrailingClick(100)
    expect(listeners.some((entry) => entry.type === 'click' && entry.capture)).toBe(true)

    const preventDefault = vi.fn()
    const stopPropagation = vi.fn()
    mockWindow.dispatch('click', { preventDefault, stopPropagation }, true)
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(stopPropagation).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(100)
    expect(listeners).toHaveLength(0)
  })

  it('resolves the enclosing sortable card element when drag starts from a nested grip handle', () => {
    const cardElement = { tagName: 'DIV' } as unknown as HTMLElement
    const handleElement = {
      tagName: 'BUTTON',
      closest: vi.fn((selector: string) =>
        selector === '[data-agent-sort-item="true"]' ? cardElement : null
      )
    } as unknown as HTMLElement
    expect(resolveSortableItemElement(handleElement)).toBe(cardElement)

    const standaloneElement = {
      tagName: 'BUTTON',
      closest: vi.fn(() => null)
    } as unknown as HTMLElement
    expect(resolveSortableItemElement(standaloneElement)).toBe(standaloneElement)
  })
})
