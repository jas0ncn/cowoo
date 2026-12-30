import type { ThreadDiscussion } from '@cowoo/shared'
import { useState, useLayoutEffect, useRef, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useWorkspaceStore, EMPTY_AGENTS } from '@/state/workspace-store'
import { composerDraftKey } from '@/state/composer-drafts'
import { useThreadDiscussionsStore, EMPTY_PEEK_MESSAGES } from '@/state/thread-discussions-store'
import { cn } from '@/lib/class-names'
import { useArchivedTask } from './discussion-controls'
import { DiscussionMessageRow } from './DiscussionMessageRow'
import { DiscussionSelectionQuoteButton } from './DiscussionSelectionQuoteButton'

export function DiscussionFeed({
  projectId,
  d,
  active,
  compact,
  filter,
  focusMessageId,
  focusRequestSeq
}: {
  projectId: string
  d: ThreadDiscussion
  active: boolean
  compact?: boolean
  filter?: string
  focusMessageId?: string
  focusRequestSeq?: number
}) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const agents = useWorkspaceStore((s) => s.agentsByProject[projectId] ?? EMPTY_AGENTS)
  const draftKey = useArchivedTask(projectId, d.threadId)
    ? undefined
    : composerDraftKey(projectId, d.threadId)
  const root = useRef<HTMLDivElement>(null)
  const cached = useThreadDiscussionsStore((s) => s.peekMessagesByDiscussion[d.id])
  const messages = cached ?? EMPTY_PEEK_MESSAGES
  const total = useThreadDiscussionsStore(
    (s) => s.peekTotalCountByDiscussion[d.id] ?? d.messageCount
  )
  const before = useThreadDiscussionsStore((s) => s.peekNextBeforeByDiscussion[d.id])
  const loading = useThreadDiscussionsStore(
    (s) => s.peekLoadingByDiscussion[d.id] || s.peekLoadingMoreByDiscussion[d.id]
  )
  const [error, setError] = useState(false)
  const [highlight, setHighlight] = useState<string>()
  const [unread, setUnread] = useState(0)
  const prepend = useRef<{ row: HTMLElement; top: number }>(undefined)
  useLayoutEffect(() => {
    const anchor = prepend.current
    if (!anchor || loading) return
    prepend.current = undefined
    if (root.current && anchor.row.isConnected) {
      root.current.scrollTop += anchor.row.getBoundingClientRect().top - anchor.top
    }
  }, [loading, messages])
  const follow = useRef(true)
  const previous = useRef<string>(undefined)
  const handled = useRef<number>(undefined)
  const matches = (m: (typeof messages)[number]) =>
    !filter || filter === m.fromAgentId || filter === m.toAgentId
  const visible = messages.filter(matches)
  const last = visible.at(-1)?.id

  function load(cursor?: string) {
    if (!daemon) return
    const row = root.current?.querySelector<HTMLElement>('[data-peer-id]')
    if (cursor && row) prepend.current = { row, top: row.getBoundingClientRect().top }
    setError(false)
    void useThreadDiscussionsStore
      .getState()
      .loadPeekMessages(daemon, d.threadId, d.id, { before: cursor })
      .catch(() => setError(true))
  }
  useEffect(() => {
    if (active && !cached && !loading && !error) load()
  }, [active, daemon, d.id, cached, loading, error])
  function bottom() {
    const node = root.current
    if (node) node.scrollTop = node.scrollHeight
    follow.current = true
    setUnread(0)
  }
  useLayoutEffect(() => {
    previous.current = undefined
    follow.current = true
    setUnread(0)
  }, [filter])
  useLayoutEffect(() => {
    if (!active || !last || last === previous.current) return
    const index = visible.findIndex((m) => m.id === previous.current)
    previous.current = last
    if (index < 0 || follow.current) bottom()
    else setUnread((n) => n + visible.length - index - 1)
  }, [active, last, filter])
  useLayoutEffect(() => {
    const node = root.current
    if (!active || !node || filter || !focusMessageId || handled.current === focusRequestSeq) return
    const row = node.querySelector<HTMLElement>(
      '[data-peer-id="' + CSS.escape(focusMessageId) + '"]'
    )
    if (!row) return
    handled.current = focusRequestSeq
    follow.current = false
    setUnread(0)
    row.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setHighlight(focusMessageId)
  }, [active, filter, focusMessageId, focusRequestSeq, messages])
  useEffect(() => {
    if (!highlight) return
    const timer = setTimeout(() => setHighlight(undefined), 2000)
    return () => clearTimeout(timer)
  }, [highlight, focusRequestSeq])
  const legacy = d.status === 'closed' && d.messageCount > 0 && !messages.length
  const start = compact ? Math.max(0, messages.length - 20) : 0
  return (
    <div className={cn('relative min-h-0', !compact && 'flex flex-1 flex-col')}>
      <div
        ref={root}
        className={cn(
          'space-y-2 [overflow-anchor:none] overflow-y-auto p-3 text-xs text-muted-foreground',
          compact ? 'max-h-56' : 'min-h-0 flex-1'
        )}
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 48
          if (follow.current) setUnread(0)
        }}
      >
        {(error || (!compact && before)) && (
          <Button
            className="w-full"
            variant="ghost"
            size="xs"
            disabled={loading}
            onClick={() => load(before)}
          >
            {t(error ? 'discussion.retry' : 'discussion.earlier')}
          </Button>
        )}
        {!error && !visible.length && (
          <p className="py-4 text-center">
            {t(
              !cached || loading
                ? 'discussion.loadingPeek'
                : legacy
                  ? 'discussion.legacy'
                  : 'discussion.emptyPeek'
            )}
          </p>
        )}
        {messages
          .slice(start)
          .map(
            (m, i) =>
              matches(m) && (
                <DiscussionMessageRow
                  key={m.id}
                  message={m}
                  agents={agents}
                  discussion={d}
                  projectId={projectId}
                  draftKey={draftKey}
                  highlighted={highlight === m.id}
                  seq={total - messages.length + start + i + 1}
                />
              )
          )}
      </div>
      {active && draftKey && (
        <DiscussionSelectionQuoteButton
          root={root}
          discussion={d}
          messages={messages}
          agents={agents}
          draftKey={draftKey}
        />
      )}
      {unread > 0 && (
        <Button
          className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full shadow-md"
          size="xs"
          onClick={bottom}
        >
          ↓ {t('discussion.newMessages', { count: unread })}
        </Button>
      )}
    </div>
  )
}
