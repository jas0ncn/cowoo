import type { InteractionResponseInput, PendingInteraction } from '@cowoo/shared'
import { HelpCircle, ShieldAlert } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import { cn } from '@/lib/class-names'
import { EMPTY_INTERACTIONS, useThreadInteractionsStore } from '@/state/thread-interactions-store'
import { EMPTY_AGENTS, useWorkspaceStore } from '@/state/workspace-store'
import { ApprovalInteractionCard } from './ApprovalInteractionCard'
import {
  AskUserInteractionCard,
  EMPTY_ASK_USER_DRAFT,
  type AskUserDraft
} from './AskUserInteractionCard'
import { ConnectorAuthInteractionCard } from './ConnectorAuthInteractionCard'

interface InteractionBannerDockProps {
  readonly projectId: string
  readonly threadId: string
}

export const InteractionBannerDock = memo(function InteractionBannerDock({
  projectId,
  threadId
}: InteractionBannerDockProps) {
  const { t } = useTranslation()
  const interactions = useThreadInteractionsStore(
    (s) => s.interactionsByThread[threadId] ?? EMPTY_INTERACTIONS
  )
  const busyRequestId = useThreadInteractionsStore((s) => s.busyRequestId)
  const respond = useThreadInteractionsStore((s) => s.respond)
  const agents = useWorkspaceStore((s) => s.agentsByProject[projectId] ?? EMPTY_AGENTS)

  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null)
  const [draftsByRequestId, setDraftsByRequestId] = useState<Record<string, AskUserDraft>>({})

  const agentsById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents])

  if (interactions.length === 0) {
    return null
  }

  const active: PendingInteraction =
    interactions.find((item) => item.requestId === selectedRequestId) ?? interactions[0]!

  const handleRespond = (response: InteractionResponseInput) => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    void respond(daemon, active, response).then(() => {
      setDraftsByRequestId((prev) => {
        if (!(active.requestId in prev)) return prev
        const next = { ...prev }
        delete next[active.requestId]
        return next
      })
    })
  }

  return (
    <div className="shrink-0 pt-2">
      <div className="thread-content-column space-y-2">
        <div className="overflow-hidden rounded-2xl border border-border/80 bg-card px-4 py-3.5 shadow-[0_2px_12px_rgba(0,0,0,0.04)]">
          {interactions.length > 1 && (
            <div className="mb-3 flex flex-wrap items-center gap-1.5 border-b border-border pb-2.5">
              <span className="mr-1 text-[11px] font-medium text-muted-foreground">
                {t('interaction.pendingQueue', {
                  count: interactions.length,
                  defaultValue: '{{count}} pending'
                })}
              </span>
              {interactions.map((item) => {
                const itemAgent = agentsById.get(item.agentId)
                const isSelected = item.requestId === active.requestId
                return (
                  <button
                    key={item.requestId}
                    type="button"
                    onClick={() => setSelectedRequestId(item.requestId)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium transition',
                      isSelected
                        ? 'border-primary/30 bg-brand-soft text-brand-text'
                        : 'border-border bg-secondary/40 text-muted-foreground hover:bg-accent hover:text-foreground'
                    )}
                  >
                    {itemAgent && (
                      <AgentAvatar agent={itemAgent} size="sm" className="size-3.5 text-[8px]" />
                    )}
                    <span>@{itemAgent?.name ?? t('agent.genericName', 'Agent')}</span>
                    {item.kind === 'ask_user' ? (
                      <span className="inline-flex items-center gap-0.5 text-[10.5px] opacity-80">
                        <HelpCircle className="size-3" />
                        {item.questions.length}
                      </span>
                    ) : (
                      <ShieldAlert className="size-3 opacity-80" />
                    )}
                  </button>
                )
              })}
            </div>
          )}

          {active.kind === 'approval' ? (
            <ApprovalInteractionCard
              key={active.requestId}
              interaction={active}
              agent={agentsById.get(active.agentId)}
              busy={busyRequestId === active.requestId}
              onRespond={handleRespond}
            />
          ) : active.kind === 'connector_auth' ? (
            <ConnectorAuthInteractionCard
              key={active.requestId}
              interaction={active}
              agent={agentsById.get(active.agentId)}
              busy={busyRequestId === active.requestId}
              onRespond={handleRespond}
            />
          ) : (
            <AskUserInteractionCard
              key={active.requestId}
              interaction={active}
              agent={agentsById.get(active.agentId)}
              draft={draftsByRequestId[active.requestId] ?? EMPTY_ASK_USER_DRAFT}
              busy={busyRequestId === active.requestId}
              onDraftChange={(nextDraft) =>
                setDraftsByRequestId((prev) => ({ ...prev, [active.requestId]: nextDraft }))
              }
              onRespond={handleRespond}
            />
          )}
        </div>
      </div>
    </div>
  )
})
