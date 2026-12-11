import type { Message } from '@cowoo/shared'
import type { Virtualizer } from '@tanstack/react-virtual'
import { scrollToQuoteOffset } from './scroll-to-quote-offset'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { readCursor, setActiveThreadBottomState, useReadThrough } from '@/state/thread-read-state'
import { useThreadStatusStore } from '@/state/thread-status-store'
import { computeEntryUnreadSnapshot, type EntryUnreadSnapshot } from './thread-unread-snapshot'
import { UNREAD_ANCHOR_TOP_GAP_PX, useTimelineDriftPin } from './use-timeline-drift-pin'

export { UNREAD_ANCHOR_TOP_GAP_PX }
export const BOTTOM_THRESHOLD_PX = 80

export type TimelineRowRef = readonly { readonly id: string }[]

export function findTimelineRowIndex(rows: readonly TimelineRowRef[], messageId: string): number {
  return rows.findIndex((row) => row.some((entry) => entry.id === messageId))
}

export function timelineJumpBehavior(): ScrollBehavior {
  return typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'instant'
    : 'smooth'
}

export interface TimelineScrollMetrics {
  readonly scrollTop: number
  readonly clientHeight: number
  readonly awayFromBottom: boolean
}

interface UseTimelineScrollAnchorParams {
  readonly threadId: string | null
  readonly messages: readonly Message[]
  readonly rows: readonly TimelineRowRef[]
  readonly historyReady: boolean
  readonly scrollRef: RefObject<HTMLDivElement | null>
  readonly contentRef: RefObject<HTMLDivElement | null>
  readonly virtualizer: Virtualizer<HTMLDivElement, HTMLDivElement>
  readonly onAutoFollowChange: (allow: boolean) => void
}

export function useTimelineScrollAnchor({
  threadId,
  messages,
  rows,
  historyReady,
  scrollRef,
  contentRef,
  virtualizer,
  onAutoFollowChange
}: UseTimelineScrollAnchorParams) {
  const [entrySnapshot, setEntrySnapshot] = useState<EntryUnreadSnapshot | null>(null)
  const [settled, setSettled] = useState(false)
  const [metrics, setMetrics] = useState<TimelineScrollMetrics>({
    scrollTop: 0,
    clientHeight: 0,
    awayFromBottom: false
  })

  const pendingJump = useComposerDiffRefsStore((s) => s.pendingMessageJump)
  const userSentSeq = useThreadStatusStore((s) =>
    threadId ? (s.userSentSeqByThread[threadId] ?? 0) : 0
  )

  const snapshotCapturedRef = useRef(false)
  const entrySnapshotRef = useRef<EntryUnreadSnapshot | null>(null)
  const positionedRef = useRef(false)
  const settledRef = useRef(false)
  const driftLockedMirrorRef = useRef(false)
  const settleFrameRef = useRef<number | null>(null)
  const initialUserSentSeqRef = useRef(userSentSeq)

  const syncScrollMetrics = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const distance = Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight)
    const awayFromBottom = distance > BOTTOM_THRESHOLD_PX
    const atBottom = !awayFromBottom
    setActiveThreadBottomState(threadId, atBottom, settledRef.current)
    onAutoFollowChange(settledRef.current && atBottom && !driftLockedMirrorRef.current)
    setMetrics((prev) =>
      prev.scrollTop === el.scrollTop &&
      prev.clientHeight === el.clientHeight &&
      prev.awayFromBottom === awayFromBottom
        ? prev
        : { scrollTop: el.scrollTop, clientHeight: el.clientHeight, awayFromBottom }
    )
  }, [onAutoFollowChange, scrollRef, threadId])

  const { driftLockedRef, anchorRowIndexRef, lockToRow, pinAnchorRow, releaseDriftLock } =
    useTimelineDriftPin({
      scrollRef,
      contentRef,
      virtualizer,
      onSyncMetrics: () => {
        driftLockedMirrorRef.current = driftLockedRef.current
        syncScrollMetrics()
      }
    })
  driftLockedMirrorRef.current = driftLockedRef.current

  useEffect(() => {
    if (userSentSeq === initialUserSentSeqRef.current) return
    initialUserSentSeqRef.current = userSentSeq
    entrySnapshotRef.current = null
    setEntrySnapshot(null)
    releaseDriftLock()
  }, [releaseDriftLock, userSentSeq])

  // P1: Explicit diff-reference jump takes highest priority both on entry and live.
  useLayoutEffect(() => {
    if (!historyReady || !pendingJump || pendingJump.threadId !== threadId) return
    const idx = findTimelineRowIndex(rows, pendingJump.messageId)
    if (idx < 0 || !useComposerDiffRefsStore.getState().consumeMessageJump(pendingJump)) return
    if (settleFrameRef.current !== null) {
      cancelAnimationFrame(settleFrameRef.current)
      settleFrameRef.current = null
    }
    releaseDriftLock()
    positionedRef.current = true
    settledRef.current = true
    setSettled(true)
    virtualizer.scrollToIndex(idx, { align: 'center', behavior: 'instant' })
    if (pendingJump.offset !== undefined) {
      const offset = pendingJump.offset
      requestAnimationFrame(() =>
        scrollToQuoteOffset(scrollRef.current, pendingJump.messageId, offset)
      )
    }
    syncScrollMetrics()
  }, [historyReady, pendingJump, releaseDriftLock, rows, syncScrollMetrics, threadId, virtualizer])

  // Entry snapshot + P2 (unread start with 20px top breathing gap) / P3 (bottom).
  useLayoutEffect(() => {
    if (!historyReady || !threadId || positionedRef.current) return

    let snapshot = entrySnapshotRef.current
    if (!snapshotCapturedRef.current) {
      snapshotCapturedRef.current = true
      snapshot = computeEntryUnreadSnapshot(
        messages,
        readCursor(useReadThrough.getState(), threadId)
      )
      entrySnapshotRef.current = snapshot
      setEntrySnapshot(snapshot)
    }

    if (rows.length === 0) {
      positionedRef.current = true
      settledRef.current = true
      setSettled(true)
      setActiveThreadBottomState(threadId, true, true)
      onAutoFollowChange(true)
      return
    }

    const targetIdx = snapshot ? findTimelineRowIndex(rows, snapshot.firstUnreadMessageId) : -1

    if (targetIdx >= 0) {
      positionedRef.current = true
      onAutoFollowChange(false)
      lockToRow(targetIdx)
      driftLockedMirrorRef.current = true
      // Keep settle rAF in a ref cancelled only on unmount; setEntrySnapshot above re-renders before the next frame.
      if (settleFrameRef.current !== null) cancelAnimationFrame(settleFrameRef.current)
      settleFrameRef.current = requestAnimationFrame(() => {
        settleFrameRef.current = null
        if (driftLockedRef.current && anchorRowIndexRef.current !== null) {
          pinAnchorRow(anchorRowIndexRef.current)
        }
        settledRef.current = true
        setSettled(true)
        syncScrollMetrics()
      })
      return
    }

    positionedRef.current = true
    settledRef.current = true
    setSettled(true)
    onAutoFollowChange(true)
    virtualizer.scrollToEnd({ behavior: 'instant' })
    setActiveThreadBottomState(threadId, true, true)
    syncScrollMetrics()
  }, [
    anchorRowIndexRef,
    driftLockedRef,
    historyReady,
    lockToRow,
    messages,
    onAutoFollowChange,
    pinAnchorRow,
    rows,
    syncScrollMetrics,
    threadId,
    virtualizer
  ])

  useEffect(() => {
    return () => {
      if (settleFrameRef.current !== null) {
        cancelAnimationFrame(settleFrameRef.current)
        settleFrameRef.current = null
      }
      setActiveThreadBottomState(null, false, false)
    }
  }, [])

  const jumpToMessage = useCallback(
    (messageId: string) => {
      releaseDriftLock()
      const idx = findTimelineRowIndex(rows, messageId)
      if (idx < 0) return
      const el = scrollRef.current
      const start =
        virtualizer.measurementsCache[idx]?.start ??
        virtualizer.getOffsetForIndex(idx, 'start')?.[0]
      if (el && start !== undefined) {
        const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight)
        const target = Math.max(0, Math.min(maxScrollTop, start - UNREAD_ANCHOR_TOP_GAP_PX))
        el.scrollTo({ top: target, behavior: timelineJumpBehavior() })
      } else {
        virtualizer.scrollToIndex(idx, { align: 'start', behavior: timelineJumpBehavior() })
      }
    },
    [releaseDriftLock, rows, scrollRef, virtualizer]
  )

  const jumpToBottom = useCallback(() => {
    releaseDriftLock()
    virtualizer.scrollToEnd({ behavior: timelineJumpBehavior() })
  }, [releaseDriftLock, virtualizer])

  return {
    entrySnapshot,
    settled,
    metrics,
    onScroll: syncScrollMetrics,
    jumpToMessage,
    jumpToBottom
  }
}
