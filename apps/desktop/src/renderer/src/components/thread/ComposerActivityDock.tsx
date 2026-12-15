import { agentMentionPattern } from '@cowoo/shared'
import { memo, useLayoutEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { useComposerDiffRefsStore } from '@/state/composer-diff-refs'
import { isLiveAgentTurn } from '@/state/thread-message-order'
import { EMPTY_MESSAGES, useThreadMessagesStore } from '@/state/thread-messages-store'
import { EMPTY_AGENTS, useWorkspaceStore } from '@/state/workspace-store'
import { MessageItem } from './MessageItem'

export const ComposerActivityDock = memo(function ComposerActivityDock({
  projectId,
  threadId
}: {
  readonly projectId: string
  readonly threadId: string
}) {
  const { t } = useTranslation()
  const card = useRef<HTMLElement>(null)
  const turns = useThreadMessagesStore(
    useShallow((s) => (s.messagesByThread[threadId] ?? EMPTY_MESSAGES).filter(isLiveAgentTurn))
  )
  const agents = useWorkspaceStore((s) => s.agentsByProject[projectId] ?? EMPTY_AGENTS)
  const agentLookup = useMemo(() => {
    const agentsById = new Map(agents.map((agent) => [agent.id, agent]))
    const agentsByLowerName = new Map(agents.map((agent) => [agent.name.toLowerCase(), agent]))
    return {
      agentsById,
      agentsByLowerName,
      mentionPattern: agentMentionPattern(agentsByLowerName.keys())
    }
  }, [agents])
  const pendingJump = useComposerDiffRefsStore((s) => s.pendingMessageJump)

  useLayoutEffect(() => {
    if (!pendingJump || pendingJump.threadId !== threadId) return
    const target = card.current?.querySelector(
      `[data-message-id="${CSS.escape(pendingJump.messageId)}"]`
    )
    if (target && useComposerDiffRefsStore.getState().consumeMessageJump(pendingJump)) {
      target.scrollIntoView({ block: 'nearest' })
    }
  }, [pendingJump, threadId, turns])

  if (turns.length === 0) return null

  return (
    <section
      ref={card}
      aria-label={t('workspace.running')}
      className="thread-content-column relative max-h-[min(14rem,30dvh)] shrink-0 divide-y divide-border/50 overflow-y-auto overscroll-contain rounded-xl border border-border/65 bg-card"
    >
      {turns.map((turn) => (
        <div key={turn.id} className="px-3">
          <MessageItem projectId={projectId} message={turn} {...agentLookup} />
        </div>
      ))}
    </section>
  )
})
