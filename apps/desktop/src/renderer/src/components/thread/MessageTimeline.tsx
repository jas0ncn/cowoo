import { agentMentionPattern, isThreadArchived, type Agent } from '@cowoo/shared'
import {
  observeElementRect,
  useVirtualizer,
  type VirtualizerOptions
} from '@tanstack/react-virtual'
import { ArrowDown, Loader2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { groupTimelineMessages, messageOrder } from '@/state/thread-message-order'
import { EMPTY_MESSAGES, useThreadMessagesStore } from '@/state/thread-messages-store'
import { EMPTY_AGENTS, EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import { DirectChatEmptyPlaceholder, EmptyThreadPlaceholder } from './EmptyThreadPlaceholder'
import { TimelineMessage } from './TimelineMessage'

interface MessageTimelineProps {
  readonly directAgent?: Agent
  readonly projectId: string | null
  readonly threadId: string | null
}

function jumpToBottomBehavior() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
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
  const didScrollToHistory = useRef(false)
  const [showJumpButton, setShowJumpButton] = useState(false)

  const order = useThreadMessagesStore((s) =>
    messageOrder((threadId && s.messagesByThread[threadId]) || EMPTY_MESSAGES)
  )
  const rows = useMemo(() => groupTimelineMessages(order), [order])
  const getItemKey = useCallback((index: number) => rows[index]?.[0]?.id ?? index, [rows])
  const isLoading = useThreadMessagesStore((s) =>
    threadId ? Boolean(s.loadingByThread[threadId]) : false
  )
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
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    observeElementRect: observeTimelineRect,
    estimateSize: () => 120,
    overscan: 6,
    paddingStart: 20,
    paddingEnd: 20,
    anchorTo: 'end',
    followOnAppend: didScrollToHistory.current,
    scrollEndThreshold: 80,
    getItemKey
  })
  const pendingJump = useComposerDiffRefsStore((s) => s.pendingMessageJump)
  useEffect(() => {
    if (!pendingJump || pendingJump.threadId !== threadId) return
    const idx = rows.findIndex((row) => row.some((entry) => entry.id === pendingJump.messageId))
    if (idx < 0 || !useComposerDiffRefsStore.getState().consumeMessageJump(pendingJump)) return
    didScrollToHistory.current = true
    virtualizer.scrollToIndex(idx, { align: 'center' })
  }, [pendingJump, threadId, rows, virtualizer])

  useEffect(() => {
    if (isLoading || !hasRows || didScrollToHistory.current) return
    const frame = requestAnimationFrame(() => {
      if (didScrollToHistory.current) return
      didScrollToHistory.current = true
      virtualizer.scrollToEnd({ behavior: 'instant' })
    })
    return () => cancelAnimationFrame(frame)
  }, [hasRows, isLoading, virtualizer])

  const virtualItems = virtualizer.getVirtualItems()

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={(event) => {
          const el = event.currentTarget
          setShowJumpButton(el.scrollHeight - el.scrollTop - el.clientHeight > 80)
        }}
        className={hasRows ? 'flex-1 overflow-y-auto' : 'flex-1 overflow-y-auto py-5'}
      >
        <div className="thread-content-column">
          {isLoading && rows.length === 0 ? (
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
            <div style={{ height: `${virtualizer.getTotalSize()}px` }} className="relative w-full">
              {virtualItems.map((virtualRow) => {
                const row = rows[virtualRow.index]
                if (!row || !projectId || !threadId) return null
                return (
                  <div
                    key={virtualRow.key}
                    className="group/message"
                    data-index={virtualRow.index}
                    ref={virtualizer.measureElement}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${virtualRow.start}px)`
                    }}
                  >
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

      {hasRows && showJumpButton && (
        <Button
          type="button"
          variant="secondary"
          size="icon-sm"
          onClick={() => virtualizer.scrollToEnd({ behavior: jumpToBottomBehavior() })}
          aria-label={t('workspace.jumpToBottom', 'Jump to bottom')}
          className="absolute right-8 bottom-3 z-20 size-8 rounded-full border border-border bg-card shadow-md"
        >
          <ArrowDown className="size-4" />
        </Button>
      )}
    </div>
  )
}
