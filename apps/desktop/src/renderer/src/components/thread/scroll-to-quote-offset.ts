import { timelineViewport } from './observe-timeline-rect'
import type { Virtualizer } from '@tanstack/react-virtual'

export function timelineJumpBehavior(): ScrollBehavior {
  return typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'instant'
    : 'smooth'
}

export function toUnread(
  el: HTMLDivElement | null,
  virtualizer: Virtualizer<HTMLDivElement, HTMLDivElement>,
  idx: number,
  gap: number
) {
  const start =
    virtualizer.measurementsCache[idx]?.start ?? virtualizer.getOffsetForIndex(idx, 'start')?.[0]
  if (el && start !== undefined) {
    const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight)
    const target = Math.max(0, Math.min(maxScrollTop, start - gap))
    el.scrollTo({ top: target, behavior: timelineJumpBehavior() })
  } else {
    virtualizer.scrollToIndex(idx, { align: 'start', behavior: timelineJumpBehavior() })
  }
}

function quoteTop(body: Element, offset: number) {
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT)
  let remaining = offset
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0
    if (remaining > length || length === 0) {
      remaining -= length
      continue
    }
    const range = document.createRange()
    range.setStart(node, remaining)
    range.collapse(true)
    const rect = range.getBoundingClientRect()
    if (rect.height) return rect.top
    break
  }
  const rect = body.getBoundingClientRect()
  return rect.top + rect.height / 2
}

export function toQuote(
  container: HTMLElement,
  virtualizer: Virtualizer<HTMLDivElement, HTMLDivElement>,
  index: number,
  messageId: string,
  offset: number
) {
  const behavior = timelineJumpBehavior()
  const id = CSS.escape(messageId)
  const findTarget = () => container.querySelector(`[data-message-id="${id}"]`)
  const center = (target: Element) => {
    const body = container.querySelector(`[data-quote-source="${id}"]`) ?? target
    const delta =
      quoteTop(body, offset) -
      container.getBoundingClientRect().top -
      timelineViewport(container).clientHeight / 2
    virtualizer.scrollToOffset(container.scrollTop + delta, { behavior })
  }

  const target = findTarget()
  if (target) center(target)
  else virtualizer.scrollToIndex(index, { align: 'center', behavior })

  // Offscreen rows mount asynchronously and can resize during the index scroll.
  let centered = Boolean(target)
  let previous = container.scrollTop
  let stableFrames = 0
  let frame: number
  const deadline = performance.now() + 4000
  const events = ['wheel', 'pointerdown', 'touchstart', 'keydown']
  function cancel() {
    cancelAnimationFrame(frame)
    for (const event of events) container.removeEventListener(event, cancel)
  }
  function settle(now: number) {
    if (now > deadline) return cancel()
    stableFrames =
      !virtualizer.isScrolling && previous === container.scrollTop ? stableFrames + 1 : 0
    previous = container.scrollTop
    if (stableFrames >= 3) {
      const row = findTarget()
      if (row && !centered) {
        center(row)
        centered = true
        stableFrames = 0
      } else if (row) {
        cancel()
        if (behavior === 'smooth') {
          row.animate?.(
            [0, -4, 4, -2, 2, 0].map((x) => ({ translate: `${x}px 0`, easing: 'ease-in-out' })),
            { duration: 320 }
          )
        }
        return
      }
    }
    frame = requestAnimationFrame(settle)
  }
  for (const event of events) container.addEventListener(event, cancel, { passive: true })
  frame = requestAnimationFrame(settle)
  return cancel
}
