import { isThreadArchived, type Thread } from '@cowoo/shared'
import type { TFunction } from 'i18next'
import { memo, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { UnreadCountBadge } from '@/components/sidebar/SidebarStatusBadges'
import { useThreadRowStatus } from '@/components/sidebar/use-thread-row-status'
import { formatRelativeSessionTime } from '@/components/thread/SessionSourceIcon'
import { cn } from '@/lib/class-names'
import { useThreadActivityStore } from '@/state/thread-activity-store'
import { EMPTY_AGENTS, EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import { selectParticipatedTaskThreads } from './direct-chat-threads'
import {
  WORKSPACE_HOME_GROUP_PANEL_CLASS,
  WorkspaceHomeSectionHeader
} from './WorkspaceHomeSectionHeader'

interface DirectChatThreadsSectionProps {
  readonly projectId: string
  readonly directAgentId: string
}

const MENTION_SENTINEL = '\u0000'

function renderEmptyHint(agentName: string | null, t: TFunction) {
  const displayName = agentName ?? t('agent.genericName', 'Agent')
  const template = t(
    'sidebar.noParticipatedThreadsHint',
    'Mention @{{name}} in a task thread to collaborate.',
    { name: MENTION_SENTINEL }
  )
  const token = `@${MENTION_SENTINEL}`
  const idx = template.indexOf(token)
  if (idx === -1) {
    return t(
      'sidebar.noParticipatedThreadsHint',
      'Mention @{{name}} in a task thread to collaborate.',
      { name: displayName }
    )
  }
  const before = template.slice(0, idx)
  const after = template.slice(idx + token.length)
  return (
    <>
      {before}
      <span className="inline-flex items-center rounded bg-brand-soft px-1 py-px font-medium text-brand-text">
        @{displayName}
      </span>
      {after}
    </>
  )
}

export function DirectChatThreadsSection({
  projectId,
  directAgentId
}: DirectChatThreadsSectionProps) {
  const { t } = useTranslation()
  const projectThreads = useWorkspaceStore((s) => s.threadsByProject[projectId] ?? EMPTY_THREADS)
  const agentName = useWorkspaceStore(
    (s) =>
      (s.agentsByProject[projectId] ?? EMPTY_AGENTS).find((a) => a.id === directAgentId)?.name ??
      null
  )
  // Primitive signature avoids re-rendering the full list on unrelated thread preview updates.
  const participantKey = useThreadActivityStore((activities) => {
    let key = ''
    for (const thread of projectThreads) {
      if (thread.directAgentId || isThreadArchived(thread)) continue
      const participants =
        activities[thread.id]?.participantAgentIds ?? thread.activity?.participantAgentIds
      if (participants?.includes(directAgentId)) {
        key += key ? `,${thread.id}` : thread.id
      }
    }
    return key
  })

  const threads = useMemo(() => {
    if (!participantKey) return EMPTY_THREADS
    return selectParticipatedTaskThreads(
      projectThreads,
      useThreadActivityStore.getState(),
      directAgentId
    )
  }, [projectThreads, participantKey, directAgentId])

  return (
    <section>
      <WorkspaceHomeSectionHeader
        title={t('sidebar.participatedThreads', 'Participated Threads')}
        count={threads.length}
      />
      {threads.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-muted/20 px-3.5 py-5 text-center">
          <p className="text-xs font-medium text-foreground">
            {t('sidebar.noParticipatedThreadsTitle', 'No task threads yet')}
          </p>
          <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
            {renderEmptyHint(agentName, t)}
          </p>
        </div>
      ) : (
        <ul className={WORKSPACE_HOME_GROUP_PANEL_CLASS}>
          {threads.map((thread) => (
            <DirectChatThreadRow key={thread.id} projectId={projectId} thread={thread} />
          ))}
        </ul>
      )}
    </section>
  )
}

const DirectChatThreadRow = memo(function DirectChatThreadRow({
  projectId,
  thread
}: {
  readonly projectId: string
  readonly thread: Thread
}) {
  const { t } = useTranslation()
  const latestText = useThreadActivityStore((s) => s[thread.id]?.latestTextMessage?.text ?? '')
  const { RowIcon, running, waiting, unreadCount, waitingSummary, iconLabel } =
    useThreadRowStatus(thread)

  return (
    <li>
      <button
        type="button"
        title={thread.title}
        onClick={() => useWorkspaceStore.getState().selectThread(projectId, thread.id)}
        className="flex w-full items-start gap-2 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-accent/70 focus-visible:bg-accent/70"
      >
        <RowIcon
          strokeWidth={2.25}
          aria-hidden="true"
          className={cn(
            'mt-0.5 size-3.5 shrink-0',
            waiting
              ? 'text-status-attention'
              : running
                ? 'motion-safe:animate-spin text-brand-text'
                : unreadCount > 0
                  ? 'text-brand-text'
                  : 'text-muted-foreground'
          )}
        />
        {iconLabel && <span className="sr-only">{iconLabel}</span>}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center justify-between gap-2">
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium leading-[1.35] text-foreground">
              {thread.title}
            </span>
            {waiting ? (
              <span className="max-w-[72px] shrink-0 truncate whitespace-nowrap rounded-full bg-status-attention/15 px-1.5 py-0.5 text-[10px] leading-none font-medium text-status-attention">
                {t('sidebar.threadStatusWaiting', 'Waiting')}
              </span>
            ) : running ? (
              <span className="max-w-[72px] shrink-0 truncate whitespace-nowrap rounded-full bg-brand-soft px-1.5 py-0.5 text-[10px] leading-none font-medium text-brand-text">
                {t('sidebar.threadStatusRunning', 'Running')}
              </span>
            ) : (
              <span className="flex shrink-0 items-center gap-1.5">
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {formatRelativeSessionTime(thread.updatedAt)}
                </span>
                {unreadCount > 0 && <UnreadCountBadge count={unreadCount} />}
              </span>
            )}
          </span>
          {waiting && waitingSummary ? (
            <span className="truncate text-xs leading-[1.35] text-status-attention">
              {waitingSummary}
            </span>
          ) : (
            latestText && (
              <span className="truncate text-xs leading-[1.35] text-muted-foreground">
                {latestText}
              </span>
            )
          )}
        </span>
      </button>
    </li>
  )
})
