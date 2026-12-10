import {
  intersectSortRects,
  shiftSortRectY,
  suppressTrailingClick,
  toSortRect
} from './agent-sort-dom'
import {
  computeAutoScrollDelta,
  HOVER_EXPAND_DELAY_MS,
  isPointInRect,
  isPointInSortBounds,
  resolveHorizontalGridDropIndex,
  resolveVerticalListDropIndex,
  type SortRect
} from './agent-sort-geometry'

export interface PointerSortSession {
  readonly agentId: string
  readonly startX: number
  readonly startY: number
  readonly itemRect: SortRect
  grabX: number
  grabY: number
  lastX: number
  lastY: number
  active: boolean
  sourceIndex: number
  targetIndex: number
  isOverValidZone: boolean
  containerRect: SortRect
  slotRects: SortRect[]
  scrollEl: HTMLElement | null
  rafId: number | null
  hoverExpandTimer: number | null
  cleanupListeners: (() => void) | null
}

export function createPointerSortSession(
  agentId: string,
  sourceIndex: number,
  clientX: number,
  clientY: number,
  itemRect: SortRect,
  containerRect: SortRect
): PointerSortSession {
  return {
    agentId,
    startX: clientX,
    startY: clientY,
    itemRect,
    grabX: clientX - itemRect.left,
    grabY: clientY - itemRect.top,
    lastX: clientX,
    lastY: clientY,
    active: false,
    sourceIndex,
    targetIndex: sourceIndex,
    isOverValidZone: true,
    containerRect,
    slotRects: [],
    scrollEl: null,
    rafId: null,
    hoverExpandTimer: null,
    cleanupListeners: null
  }
}

export function teardownPointerSortSession(
  session: PointerSortSession,
  shouldSuppressClick: boolean
): boolean {
  if (session.rafId !== null) window.cancelAnimationFrame(session.rafId)
  if (session.hoverExpandTimer !== null) window.clearTimeout(session.hoverExpandTimer)
  session.cleanupListeners?.()
  if (!session.active) return false
  document.body.style.cursor = ''
  document.body.style.userSelect = ''
  if (shouldSuppressClick) suppressTrailingClick()
  return true
}

export function evaluatePointerSortTarget(
  session: PointerSortSession,
  mode: 'grid' | 'vertical'
): { changed: boolean; targetIndex: number; isOverValidZone: boolean } {
  const point = { x: session.lastX, y: session.lastY }
  const bounds =
    mode === 'vertical' && session.scrollEl
      ? intersectSortRects(
          session.containerRect,
          toSortRect(session.scrollEl.getBoundingClientRect())
        )
      : session.containerRect
  const isOverValidZone = isPointInSortBounds(point, bounds)
  const targetIndex = isOverValidZone
    ? mode === 'grid'
      ? resolveHorizontalGridDropIndex(point, session.slotRects)
      : resolveVerticalListDropIndex(point, session.slotRects)
    : session.sourceIndex
  const changed = targetIndex !== session.targetIndex || isOverValidZone !== session.isOverValidZone
  session.targetIndex = targetIndex
  session.isOverValidZone = isOverValidZone
  return { changed, targetIndex, isOverValidZone }
}

export function updateHoverExpandTimer(
  session: PointerSortSession,
  expandElement: HTMLElement | null | undefined,
  onHoverExpand: (() => void) | undefined
): void {
  if (!expandElement || !onHoverExpand) return
  const over = isPointInRect(
    { x: session.lastX, y: session.lastY },
    toSortRect(expandElement.getBoundingClientRect())
  )
  if (over && session.hoverExpandTimer === null) {
    session.hoverExpandTimer = window.setTimeout(() => {
      session.hoverExpandTimer = null
      onHoverExpand()
    }, HOVER_EXPAND_DELAY_MS)
  } else if (!over && session.hoverExpandTimer !== null) {
    window.clearTimeout(session.hoverExpandTimer)
    session.hoverExpandTimer = null
  }
}

export function runVerticalAutoScroll(
  session: PointerSortSession,
  isCurrent: () => boolean,
  onScrolled: () => void
): void {
  if (!session.scrollEl) return
  const tick = () => {
    if (!isCurrent() || !session.active || !session.scrollEl) return
    const delta = computeAutoScrollDelta(
      session.lastY,
      toSortRect(session.scrollEl.getBoundingClientRect())
    )
    if (delta !== 0) {
      const prev = session.scrollEl.scrollTop
      session.scrollEl.scrollTop = prev + delta
      const actual = session.scrollEl.scrollTop - prev
      if (actual !== 0) {
        session.containerRect = shiftSortRectY(session.containerRect, -actual)
        session.slotRects = session.slotRects.map((rect) => shiftSortRectY(rect, -actual))
        onScrolled()
      }
    }
    session.rafId = window.requestAnimationFrame(tick)
  }
  session.rafId = window.requestAnimationFrame(tick)
}
