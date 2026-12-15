import type { Agent } from '@cowoo/shared'
import { Ban } from 'lucide-react'
import type { RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useDirectAgentStatus } from '@/state/thread-status-hooks'
import { cn } from '@/lib/class-names'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'

export function ProjectAgentDragPlaceholder({ insertAfter }: { readonly insertAfter: boolean }) {
  return (
    <div
      data-agent-sort-item="true"
      className="relative inline-flex size-10 items-center justify-center rounded-[28%] border border-dashed border-brand/60 bg-brand-soft"
    >
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute -top-0.5 -bottom-0.5 w-0.5 rounded-full bg-brand-text',
          insertAfter ? '-right-1' : '-left-1'
        )}
      />
    </div>
  )
}

export function ProjectAgentDragOverlay({
  agent,
  projectId,
  isOverValidZone,
  overlayRef
}: {
  readonly agent: Agent
  readonly projectId: string
  readonly isOverValidZone: boolean
  readonly overlayRef: RefObject<HTMLDivElement | null>
}) {
  const { waiting, loading } = useDirectAgentStatus(projectId, agent.id)

  return createPortal(
    <div ref={overlayRef} className="pointer-events-none fixed top-0 left-0 z-[9999]">
      <div
        className={cn(
          'relative inline-flex size-10 scale-[1.06] cursor-grabbing items-center justify-center rounded-[28%] ring-2 ring-brand/80 shadow-floating',
          !isOverValidZone && 'opacity-80'
        )}
      >
        <AgentAvatar
          agent={agent}
          activity={waiting ? 'waiting' : loading ? 'working' : 'idle'}
          className="size-full"
        />
        {!isOverValidZone && (
          <span className="absolute -right-1 -bottom-1 inline-flex size-3.5 items-center justify-center rounded-full bg-destructive text-primary-foreground shadow-sm">
            <Ban className="size-2.5" />
          </span>
        )}
      </div>
    </div>,
    document.body
  )
}
