import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject
} from 'react'
import {
  animateSortableDisplacement,
  attachPointerSessionListeners,
  findVerticalScrollContainer,
  measureSortableSlots,
  resolveSortableItemElement,
  snapshotSortableItemPositions,
  toSortRect
} from './agent-sort-dom'
import {
  buildFullActiveOrder,
  DRAG_THRESHOLD_PX,
  reorderVisibleIds,
  type SortRect
} from './agent-sort-geometry'
import {
  createPointerSortSession,
  evaluatePointerSortTarget,
  runVerticalAutoScroll,
  teardownPointerSortSession,
  updateHoverExpandTimer,
  type PointerSortSession
} from './agent-sort-session'

export interface ActiveAgentDrag {
  readonly draggedId: string
  readonly sourceIndex: number
  readonly targetIndex: number
  readonly isOverValidZone: boolean
  readonly itemWidth: number
  readonly itemHeight: number
}

export interface UseAgentPointerSortOptions {
  readonly mode: 'grid' | 'vertical'
  readonly fullActiveIds: readonly string[]
  readonly visibleIds: readonly string[]
  readonly disabled?: boolean
  readonly containerRef: RefObject<HTMLElement | null>
  readonly hoverExpandRef?: RefObject<HTMLElement | null>
  readonly onHoverExpand?: () => void
  readonly onCommit: (nextFullActiveIds: string[]) => void
}

export function useAgentPointerSort({
  mode,
  fullActiveIds,
  visibleIds,
  disabled = false,
  containerRef,
  hoverExpandRef,
  onHoverExpand,
  onCommit
}: UseAgentPointerSortOptions) {
  const [drag, setDrag] = useState<ActiveAgentDrag | null>(null)
  const overlayRef = useRef<HTMLDivElement | null>(null)
  const sessionRef = useRef<PointerSortSession | null>(null)
  const prevPositionsRef = useRef<Map<string, SortRect>>(new Map())
  const latestRef = useRef({ fullActiveIds, visibleIds, onHoverExpand, onCommit })
  latestRef.current = { fullActiveIds, visibleIds, onHoverExpand, onCommit }

  const positionOverlay = useCallback((session: PointerSortSession) => {
    const overlay = overlayRef.current
    if (!overlay) return
    overlay.style.transform = `translate3d(${session.lastX - session.grabX}px, ${session.lastY - session.grabY}px, 0)`
  }, [])

  const stopSession = useCallback((shouldSuppressClick: boolean) => {
    const session = sessionRef.current
    if (!session) return
    sessionRef.current = null
    if (teardownPointerSortSession(session, shouldSuppressClick)) setDrag(null)
  }, [])

  const syncTarget = useCallback(
    (session: PointerSortSession) => {
      const next = evaluatePointerSortTarget(session, mode)
      if (!next.changed) return
      setDrag((cur) =>
        cur
          ? {
              ...cur,
              sourceIndex: session.sourceIndex,
              targetIndex: next.targetIndex,
              isOverValidZone: next.isOverValidZone
            }
          : cur
      )
    },
    [mode]
  )

  const startPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>, agentId: string) => {
      if (disabled || latestRef.current.visibleIds.length < 2) return
      if (event.button !== 0 || !event.isPrimary) return
      if ((event.target as HTMLElement | null)?.closest('[data-agent-sort-ignore="true"]')) return
      const container = containerRef.current
      const sourceIndex = latestRef.current.visibleIds.indexOf(agentId)
      if (!container || sourceIndex === -1) return

      stopSession(false)
      const itemElement = resolveSortableItemElement(event.currentTarget)
      const session = createPointerSortSession(
        agentId,
        sourceIndex,
        event.clientX,
        event.clientY,
        toSortRect(itemElement.getBoundingClientRect()),
        toSortRect(container.getBoundingClientRect())
      )
      sessionRef.current = session

      session.cleanupListeners = attachPointerSessionListeners({
        onMove: (moveEvent) => {
          if (sessionRef.current !== session) return
          session.lastX = moveEvent.clientX
          session.lastY = moveEvent.clientY
          if (!session.active) {
            const distance = Math.hypot(
              moveEvent.clientX - session.startX,
              moveEvent.clientY - session.startY
            )
            if (distance < DRAG_THRESHOLD_PX) return
            const activeContainer = containerRef.current
            if (!activeContainer) return stopSession(false)
            session.active = true
            session.containerRect = toSortRect(activeContainer.getBoundingClientRect())
            session.slotRects = measureSortableSlots(activeContainer)
            session.scrollEl =
              mode === 'vertical' ? findVerticalScrollContainer(activeContainer) : null
            prevPositionsRef.current = snapshotSortableItemPositions(activeContainer)
            document.body.style.cursor = 'grabbing'
            document.body.style.userSelect = 'none'
            setDrag({
              draggedId: session.agentId,
              sourceIndex: session.sourceIndex,
              targetIndex: session.sourceIndex,
              isOverValidZone: true,
              itemWidth: session.itemRect.width,
              itemHeight: session.itemRect.height
            })
            if (mode === 'vertical') {
              runVerticalAutoScroll(
                session,
                () => sessionRef.current === session,
                () => syncTarget(session)
              )
            }
          }
          positionOverlay(session)
          syncTarget(session)
          updateHoverExpandTimer(session, hoverExpandRef?.current, latestRef.current.onHoverExpand)
        },
        onUp: () => {
          if (sessionRef.current !== session) return
          const { active, isOverValidZone, targetIndex, sourceIndex: src, agentId: id } = session
          stopSession(active)
          if (active && isOverValidZone && targetIndex !== src) {
            const { fullActiveIds: full, visibleIds: visible, onCommit: commit } = latestRef.current
            commit(buildFullActiveOrder(full, visible, id, targetIndex))
          }
        },
        onCancel: () => {
          if (sessionRef.current === session) stopSession(session.active)
        },
        onKeyDown: (keyEvent) => {
          if (keyEvent.key !== 'Escape' || sessionRef.current !== session) return
          if (session.active) {
            keyEvent.preventDefault()
            keyEvent.stopPropagation()
          }
          stopSession(session.active)
        }
      })
    },
    [containerRef, disabled, hoverExpandRef, mode, positionOverlay, stopSession, syncTarget]
  )

  useLayoutEffect(() => {
    const session = sessionRef.current
    if (session?.active) positionOverlay(session)
    const container = containerRef.current
    if (container && drag) {
      prevPositionsRef.current = animateSortableDisplacement(container, prevPositionsRef.current)
    }
  }, [containerRef, drag, positionOverlay])

  const fullIdsKey = fullActiveIds.join('\0')
  const visibleIdsKey = visibleIds.join('\0')
  useEffect(() => {
    const session = sessionRef.current
    if (!session?.active) return
    const { fullActiveIds: liveFull, visibleIds: liveVisible } = latestRef.current
    const nextSource = liveVisible.indexOf(session.agentId)
    if (!liveFull.includes(session.agentId) || nextSource === -1) return stopSession(false)
    session.sourceIndex = nextSource
    const rafId = window.requestAnimationFrame(() => {
      const container = containerRef.current
      if (sessionRef.current !== session || !container) return
      session.containerRect = toSortRect(container.getBoundingClientRect())
      session.slotRects = measureSortableSlots(container)
      syncTarget(session)
    })
    return () => window.cancelAnimationFrame(rafId)
  }, [containerRef, fullIdsKey, stopSession, syncTarget, visibleIdsKey])

  useEffect(() => () => stopSession(false), [stopSession])

  const previewIds = useMemo(() => {
    if (!drag || !drag.isOverValidZone) return visibleIds
    return reorderVisibleIds(visibleIds, drag.draggedId, drag.targetIndex)
  }, [drag, visibleIds])

  return { drag, overlayRef, previewIds, startPointerDown }
}
