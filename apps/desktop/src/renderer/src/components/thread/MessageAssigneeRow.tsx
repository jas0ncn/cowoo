import type { Agent, Message, MessageOrigin } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import { AgentContactPopover } from './AgentContactPopover'
import { MessageOriginBadge } from './MessageOriginBadge'

/** Recipients for rendering, preferring the stored assignee list over the legacy single target. */
export function resolveMessageRecipientAgents(
  agentsById: ReadonlyMap<string, Agent>,
  message: Pick<Message, 'recipientAgentIds' | 'targetAgentId'>
): Agent[] {
  const ids = message.recipientAgentIds?.length
    ? message.recipientAgentIds
    : message.targetAgentId
      ? [message.targetAgentId]
      : []
  return ids.map((id) => agentsById.get(id)).filter((agent): agent is Agent => Boolean(agent))
}

/** Shows which agents a user message was explicitly dispatched to. */
export function MessageAssigneeRow({
  agents,
  origin
}: {
  readonly agents: readonly Agent[]
  readonly origin?: MessageOrigin
}) {
  const { t } = useTranslation()
  if (agents.length === 0 && !origin) return null
  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      <MessageOriginBadge origin={origin} />
      {agents.length > 0 && (
        <span className="text-[11px] text-muted-foreground">
          {t('workspace.assignedTo', 'Assigned to')}
        </span>
      )}
      {agents.map((agent) => (
        <AgentContactPopover key={agent.id} agent={agent}>
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-full border border-border/60 bg-card py-0.5 pr-2 pl-1 text-[11px] font-medium text-foreground transition hover:bg-muted"
          >
            <AgentAvatar agent={agent} className="size-4 text-[9px]" />
            <span className="max-w-[9rem] truncate">{agent.name}</span>
          </button>
        </AgentContactPopover>
      ))}
    </div>
  )
}
