import { afterEach, expect, it, vi } from 'vitest'
import { toQuote } from './scroll-to-quote-offset'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function setup(reduced = false) {
  vi.useFakeTimers()
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) =>
    setTimeout(() => fn(performance.now()), 16)
  )
  vi.stubGlobal('cancelAnimationFrame', clearTimeout)
  vi.stubGlobal('window', { matchMedia: () => ({ matches: reduced }) })
  vi.stubGlobal('CSS', { escape: (id: string) => id })
  vi.stubGlobal('NodeFilter', { SHOW_TEXT: 4 })
  const setStart = vi.fn()
  vi.stubGlobal('document', {
    createTreeWalker: () => ({ nextNode: () => ({ textContent: 'target' }) }),
    createRange: () => ({
      setStart,
      collapse: vi.fn(),
      getBoundingClientRect: () => ({ top: 180, height: 20 })
    })
  })
  const row = { animate: vi.fn() }
  const container = Object.assign(new EventTarget(), {
    scrollTop: 500,
    clientHeight: 400,
    getBoundingClientRect: () => ({ top: 10 }),
    querySelector: vi.fn((): typeof row | null => null)
  })
  const list = { scrollToIndex: vi.fn(), scrollToOffset: vi.fn(), isScrolling: false }
  const jump = () =>
    toQuote(
      container as unknown as HTMLElement,
      list as unknown as Parameters<typeof toQuote>[1],
      7,
      'source',
      2
    )
  return { row, container, list, jump, setStart }
}

it('waits for a distant row and both scrolls before shaking the source', () => {
  const { row, container, list, jump, setStart } = setup()
  jump()
  expect(list.scrollToIndex).toHaveBeenCalledWith(7, { align: 'center', behavior: 'smooth' })
  vi.advanceTimersByTime(100)
  list.isScrolling = true
  container.querySelector.mockReturnValue(row)
  vi.advanceTimersByTime(100)
  expect(list.scrollToOffset).not.toHaveBeenCalled()
  list.isScrolling = false
  vi.advanceTimersByTime(48)
  expect(setStart).toHaveBeenCalledWith(expect.anything(), 2)
  expect(list.scrollToOffset).toHaveBeenCalledWith(470, { behavior: 'smooth' })
  expect(row.animate).not.toHaveBeenCalled()
  vi.advanceTimersByTime(100)
  expect(row.animate).toHaveBeenCalledTimes(1)
})

it('skips the index jump for a mounted source and respects reduced motion', () => {
  const { row, container, list, jump } = setup(true)
  container.querySelector.mockReturnValue(row)
  jump()
  vi.advanceTimersByTime(100)
  expect(list.scrollToIndex).not.toHaveBeenCalled()
  expect(list.scrollToOffset).toHaveBeenCalledWith(470, { behavior: 'instant' })
  expect(row.animate).not.toHaveBeenCalled()
})

it('does not recenter after a wheel gesture interrupts the jump', () => {
  const { container, list, row, jump } = setup()
  jump()
  container.dispatchEvent(new Event('wheel'))
  container.querySelector.mockReturnValue(row)
  vi.advanceTimersByTime(200)
  expect(list.scrollToOffset).not.toHaveBeenCalled()
  expect(row.animate).not.toHaveBeenCalled()
})
