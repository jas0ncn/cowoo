import type {
  AvatarAppearance,
  ScreenSnapRecentSession,
  ScreenSnapReplyStatus
} from '@cowoo/shared'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'

type AvatarAgent = React.ComponentProps<typeof AgentAvatar>['agent']
const guideAgent: AvatarAgent = { id: 'quick-ask', name: 'Cowoo', scope: 'builtin' }

export function ScreenSnapStatusAvatar({
  agent = guideAgent,
  avatar,
  status = 'read',
  session,
  className = 'size-6'
}: {
  agent?: AvatarAgent
  avatar?: AvatarAppearance
  session?: ScreenSnapRecentSession
  status?: ScreenSnapReplyStatus
  className?: string
}) {
  const replyStatus = session?.status ?? status
  const identity = session
    ? { id: session.agentId, name: session.agentName, scope: session.agentScope }
    : agent
  return (
    <span className="relative inline-flex shrink-0" aria-hidden="true">
      <AgentAvatar
        agent={identity}
        preview={session?.avatar ?? avatar}
        activity={replyStatus === 'working' || replyStatus === 'waiting' ? replyStatus : 'idle'}
        className={className}
      />
      {replyStatus === 'waiting' && (
        <span className="absolute -right-0.5 -bottom-0.5 grid size-3 place-items-center rounded-full bg-status-attention-solid text-[9px] font-bold leading-none text-status-attention-solid-foreground">
          !
        </span>
      )}
      {replyStatus === 'unread' && (
        <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border border-card bg-brand" />
      )}
    </span>
  )
}
