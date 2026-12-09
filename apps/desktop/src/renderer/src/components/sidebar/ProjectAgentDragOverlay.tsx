import type { Agent } from '@cowoo/shared'
import { Ban } from 'lucide-react'
import type { RefObject } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/class-names'
import { AgentAvatar } from './AgentAvatar'

export function ProjectAgentDragPlaceholder({ insertAfter }: { readonly insertAfter: boolean }) {
  return (
    <div
      data-agent-sort-item="true"
      className="relative inline-flex size-7 items-center justify-center rounded-[28%] border border-dashed border-brand/60 bg-brand-soft"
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
  isOverValidZone,
  overlayRef
}: {
  readonly agent: Agent
  readonly isOverValidZone: boolean
  readonly overlayRef: RefObject<HTMLDivElement | null>
}) {
  return createPortal(
    <div ref={overlayRef} className="pointer-events-none fixed top-0 left-0 z-[9999]">
      <div
        className={cn(
          'relative inline-flex size-7 scale-[1.06] cursor-grabbing items-center justify-center rounded-[28%] ring-2 ring-brand/80 shadow-floating',
          !isOverValidZone && 'opacity-80'
        )}
      >
        <AgentAvatar agent={agent} size="sm" className="size-6.5" />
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
