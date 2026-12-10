import type { Virtualizer } from '@tanstack/react-virtual'
import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

export const UNREAD_ANCHOR_TOP_GAP_PX = 20
const DRIFT_LOCK_QUIET_MS = 1200
const USER_SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])

export function useTimelineDriftPin({
  scrollRef,
  contentRef,
  virtualizer,
  onSyncMetrics
}: {
  readonly scrollRef: RefObject<HTMLDivElement | null>
  readonly contentRef: RefObject<HTMLDivElement | null>
  readonly virtualizer: Virtualizer<HTMLDivElement, HTMLDivElement>
  readonly onSyncMetrics: () => void
}) {
  const driftLockedRef = useRef(false)
  const anchorRowIndexRef = useRef<number | null>(null)
  const quietTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const onSyncMetricsRef = useRef(onSyncMetrics)
  onSyncMetricsRef.current = onSyncMetrics

  const releaseDriftLock = useCallback(() => {
    if (!driftLockedRef.current) return
    driftLockedRef.current = false
    anchorRowIndexRef.current = null
    if (quietTimerRef.current !== null) {
      clearTimeout(quietTimerRef.current)
      quietTimerRef.current = null
    }
    onSyncMetricsRef.current()
  }, [])

  const armQuietTimer = useCallback(() => {
    if (quietTimerRef.current !== null) clearTimeout(quietTimerRef.current)
    quietTimerRef.current = setTimeout(() => {
      quietTimerRef.current = null
      releaseDriftLock()
    }, DRIFT_LOCK_QUIET_MS)
  }, [releaseDriftLock])

  const pinAnchorRow = useCallback(
    (index: number) => {
      const el = scrollRef.current
      if (!el) return
      const itemStart =
        virtualizer.measurementsCache[index]?.start ??
        virtualizer.getOffsetForIndex(index, 'start')?.[0]
      if (itemStart === undefined) return
      const contentHeight = Math.max(el.scrollHeight, virtualizer.getTotalSize())
      const maxScrollTop = Math.max(0, contentHeight - el.clientHeight)
      const desired = Math.max(0, Math.min(maxScrollTop, itemStart - UNREAD_ANCHOR_TOP_GAP_PX))
      if (Math.abs(el.scrollTop - desired) > 1) {
        virtualizer.scrollToOffset(desired, { align: 'start', behavior: 'instant' })
      }
      onSyncMetricsRef.current()
    },
    [scrollRef, virtualizer]
  )

  const lockToRow = useCallback(
    (index: number) => {
      anchorRowIndexRef.current = index
      driftLockedRef.current = true
      pinAnchorRow(index)
      armQuietTimer()
    },
    [armQuietTimer, pinAnchorRow]
  )

  const totalSize = virtualizer.getTotalSize()
  useLayoutEffect(() => {
    if (!driftLockedRef.current || anchorRowIndexRef.current === null) return
    pinAnchorRow(anchorRowIndexRef.current)
    armQuietTimer()
  }, [armQuietTimer, pinAnchorRow, totalSize])

  useEffect(() => {
    const contentEl = contentRef.current
    if (!contentEl || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (!driftLockedRef.current || anchorRowIndexRef.current === null) return
      pinAnchorRow(anchorRowIndexRef.current)
      armQuietTimer()
    })
    observer.observe(contentEl)
    return () => observer.disconnect()
  }, [armQuietTimer, contentRef, pinAnchorRow])

  useEffect(() => {
    const scrollEl = scrollRef.current
    if (!scrollEl) return
    const onGesture = () => releaseDriftLock()
    const onKeyDown = (event: KeyboardEvent) => {
      if (USER_SCROLL_KEYS.has(event.key)) releaseDriftLock()
    }
    scrollEl.addEventListener('wheel', onGesture, { passive: true })
    scrollEl.addEventListener('pointerdown', onGesture, { passive: true })
    scrollEl.addEventListener('touchstart', onGesture, { passive: true })
    scrollEl.addEventListener('keydown', onKeyDown)
    return () => {
      scrollEl.removeEventListener('wheel', onGesture)
      scrollEl.removeEventListener('pointerdown', onGesture)
      scrollEl.removeEventListener('touchstart', onGesture)
      scrollEl.removeEventListener('keydown', onKeyDown)
    }
  }, [releaseDriftLock, scrollRef])

  useEffect(() => {
    return () => {
      if (quietTimerRef.current !== null) clearTimeout(quietTimerRef.current)
    }
  }, [])

  return { driftLockedRef, anchorRowIndexRef, lockToRow, pinAnchorRow, releaseDriftLock }
}
