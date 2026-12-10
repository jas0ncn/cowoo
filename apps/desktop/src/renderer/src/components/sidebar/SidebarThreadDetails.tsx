import type { Agent } from '@cowoo/shared'
import { Folder } from 'lucide-react'
import { useThreadActivityStore } from '@/state/thread-activity-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { AgentAvatar } from './AgentAvatar'

const MAX_VISIBLE_AVATARS = 4

export function SidebarThreadDetails({
  threadId,
  localWorkspaceSubpath,
  agentsById,
  archived = false,
  waiting,
  waitingSummary
}: {
  threadId: string
  localWorkspaceSubpath?: string
  agentsById: ReadonlyMap<string, Agent>
  archived?: boolean
  waiting?: boolean
  waitingSummary?: string
}) {
  const compactSidebar = useUiShellStore((state) => state.compactSidebar)
  const activity = useThreadActivityStore((state) => (compactSidebar ? undefined : state[threadId]))
  if (compactSidebar) return null

  const latestText = activity?.latestTextMessage?.text
  const participants =
    activity?.participantAgentIds.flatMap((id) => {
      const agent = agentsById.get(id)
      return agent ? [agent] : []
    }) ?? []
  const hasWaitingLine = Boolean(!archived && waiting && waitingSummary)
  if (!hasWaitingLine && !latestText && !participants.length && !localWorkspaceSubpath) return null

  const names = participants.map((agent) => agent.name).join(', ')
  const hiddenCount = participants.length - MAX_VISIBLE_AVATARS
  return (
    <span className="flex min-w-0 items-center gap-1 text-xs font-normal text-muted-foreground">
      {participants.length > 0 && (
        <span
          role="img"
          aria-label={names}
          title={names}
          className="flex shrink-0 items-center -space-x-1"
        >
          {participants.slice(0, MAX_VISIBLE_AVATARS).map((agent) => (
            <AgentAvatar
              key={agent.id}
              agent={agent}
              size="sm"
              className="size-4 text-[8px] ring-1 ring-sidebar"
            />
          ))}
          {hiddenCount > 0 && (
            <span className="relative grid h-4 min-w-4 place-items-center rounded-full bg-muted px-0.5 text-[9px] font-medium tabular-nums ring-1 ring-sidebar">
              +{hiddenCount}
            </span>
          )}
        </span>
      )}
      {hasWaitingLine ? (
        <span
          title={waitingSummary}
          className="min-w-0 flex-1 truncate leading-4 text-status-attention"
        >
          {waitingSummary}
        </span>
      ) : localWorkspaceSubpath ? (
        <span
          title={localWorkspaceSubpath}
          className="inline-flex min-w-0 flex-1 items-center gap-1 leading-4"
        >
          <Folder className="size-3 shrink-0 text-brand-text opacity-85" />
          <span className="truncate font-mono text-[11px]">{localWorkspaceSubpath}</span>
        </span>
      ) : (
        <span className="min-w-0 flex-1 truncate leading-4">{latestText}</span>
      )}
    </span>
  )
}
