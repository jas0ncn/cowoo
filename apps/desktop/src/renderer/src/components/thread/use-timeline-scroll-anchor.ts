import { timelineViewport } from './observe-timeline-rect'
import { pulseMessage } from './pulse-message'
import type { Message } from '@cowoo/shared'
import type { Virtualizer } from '@tanstack/react-virtual'
import { toQuote, toUnread, timelineJumpBehavior } from './scroll-to-quote-offset'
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
  const cancelQuote = useRef<(() => void) | undefined>(undefined)
  useLayoutEffect(() => () => cancelQuote.current?.(), [threadId])
  const initialUserSentSeqRef = useRef(userSentSeq)

  const syncScrollMetrics = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const clientHeight = timelineViewport(el).clientHeight
    const awayFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight > BOTTOM_THRESHOLD_PX
    const atBottom = !awayFromBottom
    setActiveThreadBottomState(threadId, atBottom, settledRef.current)
    onAutoFollowChange(settledRef.current && atBottom && !driftLockedMirrorRef.current)
    setMetrics((prev) =>
      prev.scrollTop === el.scrollTop &&
      prev.clientHeight === clientHeight &&
      prev.awayFromBottom === awayFromBottom
        ? prev
        : { scrollTop: el.scrollTop, clientHeight, awayFromBottom }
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
    cancelQuote.current?.()
    releaseDriftLock()
  }, [releaseDriftLock, userSentSeq])

  // P1: Explicit diff-reference jump takes highest priority both on entry and live.
  useLayoutEffect(() => {
    if (!historyReady || !pendingJump || pendingJump.threadId !== threadId) return
    const { messageId, offset } = pendingJump
    const idx = findTimelineRowIndex(rows, messageId)
    if (idx < 0 || !useComposerDiffRefsStore.getState().consumeMessageJump(pendingJump)) return
    if (settleFrameRef.current !== null) {
      cancelAnimationFrame(settleFrameRef.current)
      settleFrameRef.current = null
    }
    releaseDriftLock()
    positionedRef.current = true
    settledRef.current = true
    setSettled(true)
    cancelQuote.current?.()
    const container = scrollRef.current
    if (container && offset !== undefined) {
      cancelQuote.current = toQuote(container, virtualizer, idx, messageId, offset)
    } else {
      virtualizer.scrollToIndex(idx, { align: 'center', behavior: 'instant' })
      if (container) cancelQuote.current = pulseMessage(container, messageId)
    }
    syncScrollMetrics()
  }, [
    historyReady,
    pendingJump,
    releaseDriftLock,
    rows,
    scrollRef,
    syncScrollMetrics,
    threadId,
    virtualizer
  ])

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
      cancelQuote.current?.()
      releaseDriftLock()
      const idx = findTimelineRowIndex(rows, messageId)
      if (idx < 0) return
      toUnread(scrollRef.current, virtualizer, idx, UNREAD_ANCHOR_TOP_GAP_PX)
    },
    [releaseDriftLock, rows, scrollRef, virtualizer]
  )

  const jumpToBottom = useCallback(() => {
    cancelQuote.current?.()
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
