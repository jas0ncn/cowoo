import { agentMentionPattern, isThreadArchived, type Agent } from '@cowoo/shared'
import {
  observeElementRect,
  useVirtualizer,
  type VirtualizerOptions
} from '@tanstack/react-virtual'
import { Loader2 } from 'lucide-react'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { EMPTY_HANDOFFS, useThreadHandoffsStore } from '@/state/thread-handoffs-store'
import { groupTimelineMessages, messageOrder } from '@/state/thread-message-order'
import { EMPTY_MESSAGES, useThreadMessagesStore } from '@/state/thread-messages-store'
import { EMPTY_AGENTS, EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import { DirectChatEmptyPlaceholder, EmptyThreadPlaceholder } from './EmptyThreadPlaceholder'
import { TimelineJumpControl } from './TimelineJumpControl'
import { TimelineMessage } from './TimelineMessage'
import { UnreadMessagesDivider } from './UnreadMessagesDivider'
import { useTimelineReadTracker } from './use-timeline-read-tracker'
import { BOTTOM_THRESHOLD_PX, useTimelineScrollAnchor } from './use-timeline-scroll-anchor'

interface MessageTimelineProps {
  readonly directAgent?: Agent
  readonly projectId: string | null
  readonly threadId: string | null
}

const observeTimelineRect: VirtualizerOptions<
  HTMLDivElement,
  HTMLDivElement
>['observeElementRect'] = (virtualizer, updateRect) => {
  const element = virtualizer.scrollElement
  let previousHeight: number | undefined
  return observeElementRect(virtualizer, (rect) => {
    // Composer growth can shrink the viewport without changing any message heights.
    const keepAtBottom =
      element &&
      previousHeight !== undefined &&
      rect.height < previousHeight &&
      element.scrollHeight - element.scrollTop - previousHeight <= 1

    previousHeight = rect.height
    updateRect(rect)
    if (keepAtBottom) virtualizer.scrollToEnd({ behavior: 'instant' })
  })
}

export function MessageTimeline({ projectId, threadId, directAgent }: MessageTimelineProps) {
  const { t } = useTranslation()
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const [allowAutoFollow, setAllowAutoFollow] = useState(false)

  const threadMessages = useThreadMessagesStore((s) =>
    threadId ? s.messagesByThread[threadId] : undefined
  )
  const messages = threadMessages ?? EMPTY_MESSAGES
  const order = useMemo(() => messageOrder(messages), [messages])
  const pendingHandoffSources = useThreadHandoffsStore(
    useShallow((s) =>
      ((threadId && s.handoffsByThread[threadId]) || EMPTY_HANDOFFS)
        .filter((item) => item.status === 'pending_confirm')
        .map((item) => item.sourceMessageId)
    )
  )
  const rows = useMemo(
    () => groupTimelineMessages(order, new Set(pendingHandoffSources)),
    [order, pendingHandoffSources]
  )
  const getItemKey = useCallback((index: number) => rows[index]?.[0]?.id ?? index, [rows])
  const isLoading = useThreadMessagesStore((s) =>
    threadId ? Boolean(s.loadingByThread[threadId]) : false
  )
  const historyReady = Boolean(threadId) && !isLoading && threadMessages !== undefined
  const agents = useWorkspaceStore((s) =>
    projectId ? (s.agentsByProject[projectId] ?? EMPTY_AGENTS) : EMPTY_AGENTS
  )
  const threadArchived = useWorkspaceStore((s) =>
    projectId && threadId
      ? isThreadArchived(
          (s.threadsByProject[projectId] ?? EMPTY_THREADS).find((item) => item.id === threadId)
        )
      : false
  )
  const heading = useWorkspaceStore((s) => {
    if (projectId && threadId) {
      const title = (s.threadsByProject[projectId] ?? EMPTY_THREADS).find(
        (item) => item.id === threadId
      )?.title
      if (title) return title
    }
    if (projectId) {
      const name = s.projects.find((p) => p.id === projectId)?.name
      if (name) return name
    }
    return t('workspace.welcomeTitle', 'Cowoo Workspace')
  })

  const agentsById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents])
  const agentsByLowerName = useMemo(
    () => new Map(agents.map((agent) => [agent.name.toLowerCase(), agent])),
    [agents]
  )
  const mentionPattern = useMemo(
    () => agentMentionPattern(agentsByLowerName.keys()),
    [agentsByLowerName]
  )

  const hasRows = rows.length > 0
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    observeElementRect: observeTimelineRect,
    estimateSize: () => 120,
    overscan: 6,
    paddingStart: 20,
    paddingEnd: 20,
    anchorTo: allowAutoFollow ? 'end' : 'start',
    followOnAppend: allowAutoFollow,
    scrollEndThreshold: BOTTOM_THRESHOLD_PX,
    getItemKey
  })

  const { entrySnapshot, settled, metrics, onScroll, jumpToMessage, jumpToBottom } =
    useTimelineScrollAnchor({
      threadId,
      messages,
      rows,
      historyReady,
      scrollRef,
      contentRef,
      virtualizer,
      onAutoFollowChange: setAllowAutoFollow
    })

  const { onScrollReadCheck } = useTimelineReadTracker({
    threadId,
    messages,
    rows,
    settled,
    scrollRef
  })

  const virtualItems = virtualizer.getVirtualItems()
  const showLoading = (isLoading || (Boolean(threadId) && threadMessages === undefined)) && !hasRows

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={() => {
          onScroll()
          onScrollReadCheck()
        }}
        className={hasRows ? 'flex-1 overflow-y-auto' : 'flex-1 overflow-y-auto py-5'}
      >
        <div className="thread-content-column">
          {showLoading ? (
            <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              <span>{t('workspace.loadingMessages', 'Loading conversation...')}</span>
            </div>
          ) : rows.length === 0 ? (
            directAgent ? (
              <DirectChatEmptyPlaceholder agent={directAgent} />
            ) : (
              <EmptyThreadPlaceholder
                projectId={projectId}
                threadId={threadId}
                heading={heading}
                agents={agents}
                readOnly={threadArchived}
              />
            )
          ) : (
            <div
              ref={contentRef}
              style={{ height: `${virtualizer.getTotalSize()}px` }}
              className="relative w-full"
            >
              {virtualItems.map((virtualRow) => {
                const row = rows[virtualRow.index]
                if (!row || !projectId || !threadId) return null
                const showUnreadDivider = Boolean(
                  entrySnapshot &&
                  row.some((entry) => entry.id === entrySnapshot.firstUnreadMessageId)
                )
                return (
                  <div
                    key={virtualRow.key}
                    className="group/message"
                    data-index={virtualRow.index}
                    data-timeline-row="true"
                    ref={virtualizer.measureElement}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${virtualRow.start}px)`
                    }}
                  >
                    {showUnreadDivider && entrySnapshot && (
                      <UnreadMessagesDivider count={entrySnapshot.initialUnreadCount} />
                    )}
                    <TimelineMessage
                      threadId={threadId}
                      entries={row}
                      projectId={projectId}
                      agentsById={agentsById}
                      agentsByLowerName={agentsByLowerName}
                      mentionPattern={mentionPattern}
                      isDirectChat={Boolean(directAgent)}
                    />
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      <TimelineJumpControl
        threadId={threadId}
        messages={messages}
        rows={rows}
        entrySnapshot={entrySnapshot}
        settled={settled}
        metrics={metrics}
        virtualizer={virtualizer}
        onJumpToMessage={jumpToMessage}
        onJumpToBottom={jumpToBottom}
      />
    </div>
  )
}
