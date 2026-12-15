import { timelineViewport } from './observe-timeline-rect'
import type { Message } from '@cowoo/shared'
import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import {
  compareReadCursor,
  isCompletionUnread,
  isThreadActivelyViewedAndFocused,
  markThreadReadUpTo,
  readCursor,
  useReadThrough,
  type ReadCursor
} from '@/state/thread-read-state'
import { useThreadUnreadCount } from '@/state/thread-status-hooks'
import { useThreadStatusStore } from '@/state/thread-status-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { getLatestTerminalCompletedAt, isTerminalAgentMessage } from './thread-unread-snapshot'
import { BOTTOM_THRESHOLD_PX, type TimelineRowRef } from './use-timeline-scroll-anchor'

interface UseTimelineReadTrackerParams {
  readonly threadId: string | null
  readonly messages: readonly Message[]
  readonly rows: readonly TimelineRowRef[]
  readonly settled: boolean
  readonly scrollRef: RefObject<HTMLDivElement | null>
}

export function useTimelineReadTracker({
  threadId,
  messages,
  rows,
  settled,
  scrollRef
}: UseTimelineReadTrackerParams) {
  const rafRef = useRef<number | null>(null)
  const messagesRef = useRef(messages)
  const rowsRef = useRef(rows)
  messagesRef.current = messages
  rowsRef.current = rows
  const liveUnreadCount = useThreadUnreadCount(threadId)

  const evaluateReadProgress = useCallback(() => {
    if (!threadId || !settled) return
    if (!isThreadActivelyViewedAndFocused(threadId)) return
    const scrollEl = scrollRef.current
    if (!scrollEl || scrollEl.clientHeight <= 0) return

    const currentMessages = messagesRef.current
    const currentCursor = readCursor(useReadThrough.getState(), threadId)
    const unreadById = new Map<string, { readonly id: string; readonly completedAt: number }>()
    for (const msg of currentMessages) {
      if (!isTerminalAgentMessage(msg)) continue
      if (isCompletionUnread({ id: msg.id, completedAt: msg.completedAt }, currentCursor)) {
        unreadById.set(msg.id, { id: msg.id, completedAt: msg.completedAt })
      }
    }
    if (unreadById.size === 0) return

    const distanceToBottom = Math.max(
      0,
      scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight
    )
    if (distanceToBottom <= BOTTOM_THRESHOLD_PX) {
      const statusLatest =
        useThreadStatusStore.getState().byThreadId[threadId]?.recentCompletions[0]?.completedAt ?? 0
      const latestAt = Math.max(getLatestTerminalCompletedAt(currentMessages), statusLatest)
      if (latestAt > 0) markThreadReadUpTo(threadId, latestAt, null)
      return
    }

    // Use real DOM bottom edges so a single message taller than 1 screen is never marked read prematurely.
    const scrollRect = timelineViewport(scrollEl).getBoundingClientRect()
    const nodes = scrollEl.querySelectorAll<HTMLElement>('[data-timeline-row="true"]')
    const currentRows = rowsRef.current
    let minMountedIndex = Number.POSITIVE_INFINITY
    let maxRead: ReadCursor | null = null

    const consider = (candidate: { readonly id: string; readonly completedAt: number }) => {
      const next: ReadCursor = { at: candidate.completedAt, id: candidate.id }
      if (!maxRead || compareReadCursor(next, maxRead) > 0) {
        maxRead = next
      }
    }

    for (const node of nodes) {
      const rowIdxAttr = node.getAttribute('data-index')
      if (rowIdxAttr === null) continue
      const parsedIdx = Number(rowIdxAttr)
      if (!Number.isInteger(parsedIdx) || parsedIdx < 0 || parsedIdx >= currentRows.length) continue
      if (parsedIdx < minMountedIndex) minMountedIndex = parsedIdx

      const rect = node.getBoundingClientRect()
      if (rect.height <= 0 || rect.bottom > scrollRect.bottom + 2) continue
      for (const entry of currentRows[parsedIdx]!) {
        const unread = unreadById.get(entry.id)
        if (unread) consider(unread)
      }
    }

    if (Number.isFinite(minMountedIndex) && scrollEl.scrollTop > 0) {
      for (let i = 0; i < minMountedIndex && i < currentRows.length; i += 1) {
        for (const entry of currentRows[i]!) {
          const unread = unreadById.get(entry.id)
          if (unread) consider(unread)
        }
      }
    }

    if (maxRead !== null) {
      const chosen: ReadCursor = maxRead
      markThreadReadUpTo(threadId, chosen.at, chosen.id)
    }
  }, [scrollRef, settled, threadId])

  const scheduleEvaluate = useCallback(() => {
    if (rafRef.current !== null) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      evaluateReadProgress()
    })
  }, [evaluateReadProgress])

  // Re-evaluate on settle, message count updates, and live unread transitions (e.g. streaming -> done).
  useEffect(() => {
    if (!settled) return
    scheduleEvaluate()
  }, [liveUnreadCount, messages.length, scheduleEvaluate, settled])

  // Re-evaluate on focus, visibility, resize, and shell/external-session focus-guard transitions.
  useEffect(() => {
    if (!settled || !threadId) return
    const onFocusChange = () => scheduleEvaluate()
    window.addEventListener('focus', onFocusChange)
    window.addEventListener('resize', onFocusChange)
    document.addEventListener('visibilitychange', onFocusChange)
    const unsubShell = useUiShellStore.subscribe((next, prev) => {
      if (next.settingsOpen !== prev.settingsOpen || next.workspaceView !== prev.workspaceView) {
        scheduleEvaluate()
      }
    })
    const unsubExternal = useExternalSessionsStore.subscribe((next, prev) => {
      if (next.activeExternalSession !== prev.activeExternalSession) {
        scheduleEvaluate()
      }
    })
    return () => {
      window.removeEventListener('focus', onFocusChange)
      window.removeEventListener('resize', onFocusChange)
      document.removeEventListener('visibilitychange', onFocusChange)
      unsubShell()
      unsubExternal()
    }
  }, [scheduleEvaluate, settled, threadId])

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  return { onScrollReadCheck: scheduleEvaluate }
}
