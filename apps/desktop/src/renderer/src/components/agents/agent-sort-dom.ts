import type { SortRect } from './agent-sort-geometry'

export function toSortRect(rect: DOMRect): SortRect {
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height
  }
}

export function shiftSortRectY(rect: SortRect, deltaY: number): SortRect {
  if (deltaY === 0) return rect
  return {
    left: rect.left,
    top: rect.top + deltaY,
    right: rect.right,
    bottom: rect.bottom + deltaY,
    width: rect.width,
    height: rect.height
  }
}

export function intersectSortRects(a: SortRect, b: SortRect): SortRect {
  const left = Math.max(a.left, b.left)
  const top = Math.max(a.top, b.top)
  const right = Math.min(a.right, b.right)
  const bottom = Math.min(a.bottom, b.bottom)
  if (right <= left || bottom <= top) return a
  return { left, top, right, bottom, width: right - left, height: bottom - top }
}

export function resolveSortableItemElement(target: HTMLElement): HTMLElement {
  return target.closest<HTMLElement>('[data-agent-sort-item="true"]') ?? target
}

export function measureSortableSlots(container: HTMLElement): SortRect[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-agent-sort-item="true"]')).map(
    (element) => toSortRect(element.getBoundingClientRect())
  )
}

export function findVerticalScrollContainer(element: HTMLElement | null): HTMLElement | null {
  let node = element?.parentElement ?? null
  while (node) {
    const overflowY = window.getComputedStyle(node).overflowY
    if (overflowY === 'auto' || overflowY === 'scroll') return node
    node = node.parentElement
  }
  return null
}

function blockSyntheticClick(event: MouseEvent): void {
  event.preventDefault()
  event.stopPropagation()
}

// Block the trailing synthetic click after a completed or cancelled drag.
export function suppressTrailingClick(durationMs = 100): void {
  window.addEventListener('click', blockSyntheticClick, true)
  window.setTimeout(() => {
    window.removeEventListener('click', blockSyntheticClick, true)
  }, durationMs)
}

export function attachPointerSessionListeners(handlers: {
  onMove: (event: PointerEvent) => void
  onUp: () => void
  onCancel: () => void
  onKeyDown: (event: KeyboardEvent) => void
}): () => void {
  // Listen in bubble phase and guard target === window so inner element blur never cancels drag.
  const handleWindowBlur = (event: Event) => {
    if (event.target === window) handlers.onCancel()
  }
  window.addEventListener('pointermove', handlers.onMove, true)
  window.addEventListener('pointerup', handlers.onUp, true)
  window.addEventListener('pointercancel', handlers.onCancel, true)
  window.addEventListener('blur', handleWindowBlur, false)
  window.addEventListener('keydown', handlers.onKeyDown, true)
  return () => {
    window.removeEventListener('pointermove', handlers.onMove, true)
    window.removeEventListener('pointerup', handlers.onUp, true)
    window.removeEventListener('pointercancel', handlers.onCancel, true)
    window.removeEventListener('blur', handleWindowBlur, false)
    window.removeEventListener('keydown', handlers.onKeyDown, true)
  }
}

export function snapshotSortableItemPositions(container: HTMLElement): Map<string, SortRect> {
  const positions = new Map<string, SortRect>()
  for (const element of container.querySelectorAll<HTMLElement>('[data-agent-sort-id]')) {
    const id = element.dataset.agentSortId
    if (id) positions.set(id, toSortRect(element.getBoundingClientRect()))
  }
  return positions
}

export function animateSortableDisplacement(
  container: HTMLElement,
  previousPositions: ReadonlyMap<string, SortRect>
): Map<string, SortRect> {
  const nextPositions = snapshotSortableItemPositions(container)
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return nextPositions

  for (const element of container.querySelectorAll<HTMLElement>('[data-agent-sort-id]')) {
    const id = element.dataset.agentSortId
    if (!id) continue
    const prev = previousPositions.get(id)
    const next = nextPositions.get(id)
    if (!prev || !next) continue
    const dx = prev.left - next.left
    const dy = prev.top - next.top
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue
    element.style.transition = 'none'
    element.style.transform = `translate3d(${dx}px, ${dy}px, 0)`
    void element.offsetWidth
    element.style.transition = 'transform 150ms ease-out'
    element.style.transform = ''
    const cleanup = () => {
      element.style.transition = ''
      element.removeEventListener('transitionend', cleanup)
    }
    element.addEventListener('transitionend', cleanup)
  }
  return nextPositions
}
