import type { Agent, DaemonRuntimeInfo } from '@cowoo/shared'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { agentToneClass } from '@/components/avatar/AgentAvatar'
import { cn } from '@/lib/class-names'
import { EMPTY_PEEK_MESSAGES, useThreadDiscussionsStore } from '@/state/thread-discussions-store'

interface DiscussionPeekDrawerProps {
  readonly daemon: DaemonRuntimeInfo
  readonly threadId: string
  readonly discussionId: string
  readonly agentsById: ReadonlyMap<string, Agent>
}

export function DiscussionPeekDrawer({
  daemon,
  threadId,
  discussionId,
  agentsById
}: DiscussionPeekDrawerProps) {
  const { t } = useTranslation()
  const scrollRef = useRef<HTMLDivElement>(null)
  const messages = useThreadDiscussionsStore(
    (s) => s.peekMessagesByDiscussion[discussionId] ?? EMPTY_PEEK_MESSAGES
  )
  const loaded = useThreadDiscussionsStore(
    (s) => s.peekMessagesByDiscussion[discussionId] !== undefined
  )
  const loading = useThreadDiscussionsStore((s) => Boolean(s.peekLoadingByDiscussion[discussionId]))

  useEffect(() => {
    if (!loaded && !loading) {
      void useThreadDiscussionsStore
        .getState()
        .loadPeekMessages(daemon, threadId, discussionId)
        .catch(() => undefined)
    }
  }, [daemon, threadId, discussionId, loaded, loading])

  useEffect(() => {
    const node = scrollRef.current
    if (node) node.scrollTop = node.scrollHeight
  }, [messages.length])

  return (
    <div className="border-t border-border/60 bg-muted/25">
      <div ref={scrollRef} className="max-h-56 space-y-2 overflow-y-auto px-3 py-2.5">
        {loading && !loaded ? (
          <p className="text-xs text-muted-foreground">
            {t('discussion.loadingPeek', 'Loading internal discussion...')}
          </p>
        ) : messages.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {t('discussion.emptyPeek', 'No peer messages yet.')}
          </p>
        ) : (
          messages.map((msg) => {
            const fromAgent = agentsById.get(msg.fromAgentId)
            const toAgent = agentsById.get(msg.toAgentId)
            const time = new Date(msg.createdAt).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit'
            })
            return (
              <div
                key={msg.id}
                className="rounded-lg border border-border/50 bg-background/70 px-2.5 py-2"
              >
                <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                  <span className="flex min-w-0 items-center gap-1 truncate font-medium">
                    <span className={cn(fromAgent && agentToneClass(fromAgent))}>
                      {fromAgent?.name ?? msg.fromAgentId}
                    </span>
                    <span className="text-muted-foreground">→</span>
                    <span className={cn(toAgent && agentToneClass(toAgent))}>
                      {toAgent?.name ?? msg.toAgentId}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{time}</span>
                </div>
                <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground">
                  {msg.content}
                </p>
              </div>
            )
          })
        )}
      </div>
      <p className="border-t border-border/40 px-3 py-1.5 text-[11px] text-muted-foreground">
        {t(
          'discussion.ephemeralHint',
          'Internal peer messages are cleared automatically when the discussion closes.'
        )}
      </p>
    </div>
  )
}
