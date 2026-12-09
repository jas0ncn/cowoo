import type { Message } from '@cowoo/shared'
import type { Virtualizer } from '@tanstack/react-virtual'
import { ArrowDown } from 'lucide-react'
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { markThreadReadUpTo, useThreadReadCursor } from '@/state/thread-read-state'
import { useThreadUnreadCount } from '@/state/thread-status-hooks'
import { formatUnreadCount } from '@/state/thread-status-selectors'
import { useThreadStatusStore } from '@/state/thread-status-store'
import {
  findFirstLiveUnreadMessageId,
  getLatestTerminalCompletedAt,
  resolveTimelineJumpState,
  type EntryUnreadSnapshot
} from './thread-unread-snapshot'
import {
  findTimelineRowIndex,
  type TimelineRowRef,
  type TimelineScrollMetrics
} from './use-timeline-scroll-anchor'

interface TimelineJumpControlProps {
  readonly threadId: string | null
  readonly messages: readonly Message[]
  readonly rows: readonly TimelineRowRef[]
  readonly entrySnapshot: EntryUnreadSnapshot | null
  readonly settled: boolean
  readonly metrics: TimelineScrollMetrics
  readonly virtualizer: Virtualizer<HTMLDivElement, HTMLDivElement>
  readonly onJumpToMessage: (messageId: string) => void
  readonly onJumpToBottom: () => void
}

export function TimelineJumpControl({
  threadId,
  messages,
  rows,
  entrySnapshot,
  settled,
  metrics,
  virtualizer,
  onJumpToMessage,
  onJumpToBottom
}: TimelineJumpControlProps) {
  const { t } = useTranslation()
  const liveUnreadCount = useThreadUnreadCount(threadId)
  const liveCursor = useThreadReadCursor(threadId)

  const firstLiveUnreadId = useMemo(
    () => (liveUnreadCount > 0 ? findFirstLiveUnreadMessageId(messages, liveCursor) : null),
    [liveUnreadCount, messages, liveCursor]
  )
  const jumpTargetMessageId = firstLiveUnreadId ?? entrySnapshot?.firstUnreadMessageId ?? null
  const jumpTargetRowIdx = useMemo(
    () => (jumpTargetMessageId ? findTimelineRowIndex(rows, jumpTargetMessageId) : -1),
    [jumpTargetMessageId, rows]
  )
  const jumpTargetStart =
    jumpTargetRowIdx >= 0
      ? (virtualizer.measurementsCache[jumpTargetRowIdx]?.start ??
        virtualizer.getOffsetForIndex(jumpTargetRowIdx, 'start')?.[0] ??
        null)
      : null

  const mode =
    settled && rows.length > 0
      ? resolveTimelineJumpState({
          liveUnreadCount,
          awayFromBottom: metrics.awayFromBottom,
          targetStart: jumpTargetStart,
          scrollTop: metrics.scrollTop,
          clientHeight: metrics.clientHeight
        })
      : 'hidden'

  const handleJumpToUnread = useCallback(() => {
    if (jumpTargetMessageId) onJumpToMessage(jumpTargetMessageId)
  }, [jumpTargetMessageId, onJumpToMessage])

  const handleJumpToBottomAndMarkRead = useCallback(() => {
    if (threadId) {
      const statusLatest =
        useThreadStatusStore.getState().byThreadId[threadId]?.recentCompletions[0]?.completedAt ?? 0
      const latestAt = Math.max(getLatestTerminalCompletedAt(messages), statusLatest)
      if (latestAt > 0) markThreadReadUpTo(threadId, latestAt, null)
    }
    onJumpToBottom()
  }, [messages, onJumpToBottom, threadId])

  if (mode === 'hidden') return null

  if (mode === 'scroll_to_bottom') {
    return (
      <Button
        type="button"
        variant="secondary"
        size="icon-sm"
        onClick={onJumpToBottom}
        aria-label={t('workspace.jumpToBottom', 'Jump to bottom')}
        className="absolute right-8 bottom-3 z-20 size-8 rounded-full border border-border bg-card shadow-floating"
      >
        <ArrowDown className="size-4" />
      </Button>
    )
  }

  const displayCount = formatUnreadCount(liveUnreadCount)
  const label =
    mode === 'jump_to_unread'
      ? t('workspace.jumpToNewMessages', { count: liveUnreadCount, displayCount })
      : t('workspace.jumpToUnreadBottom', { count: liveUnreadCount, displayCount })

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={mode === 'jump_to_unread' ? handleJumpToUnread : handleJumpToBottomAndMarkRead}
      aria-label={label}
      className="absolute right-8 bottom-3 z-20 h-8 gap-1.5 rounded-full border-brand/35 bg-card px-3 text-xs font-medium text-brand-text shadow-floating hover:bg-brand-soft/60 hover:text-brand-text"
    >
      <ArrowDown className="size-3.5 shrink-0" />
      <span className="whitespace-nowrap tabular-nums">{label}</span>
    </Button>
  )
}
