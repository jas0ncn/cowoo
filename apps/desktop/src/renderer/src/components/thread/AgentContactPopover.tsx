import type { Agent } from '@cowoo/shared'
import { MessageCircle, Settings2 } from 'lucide-react'
import { Popover as Primitive } from 'radix-ui'
import { useRef, useState, type ComponentProps, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { EngineLabel } from '@/components/agents/EngineLabel'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'

import { ContextUsageRing } from './ContextUsageRing'

interface AgentContactPopoverProps {
  readonly agent: Agent
  readonly children: ReactElement
  readonly threadId?: string
  readonly projectId?: string
  readonly side?: ComponentProps<typeof PopoverContent>['side']
  readonly align?: ComponentProps<typeof PopoverContent>['align']
}

export function AgentContactPopover({
  agent,
  children,
  threadId,
  projectId: sourceProjectId,
  side = 'top',
  align = 'center'
}: AgentContactPopoverProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const contactCard = useRef<HTMLDivElement>(null)
  function select(configure: boolean) {
    const workspace = useWorkspaceStore.getState()
    const projectId = sourceProjectId ?? agent.projectId ?? workspace.activeProjectId
    if (!projectId) return
    setOpen(false)
    if (configure) useUiShellStore.getState().inspectAgent({ projectId, agentId: agent.id })
    else workspace.openDirectChat(projectId, agent.id)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        ref={contactCard}
        aria-label={agent.name}
        align={align}
        side={side}
        sideOffset={6}
        collisionPadding={8}
        arrowPadding={16}
        hideWhenDetached
        className="w-64 max-w-[var(--radix-popover-content-available-width)] p-3"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          contactCard.current?.focus()
        }}
      >
        <div className="flex max-h-[calc(var(--radix-popover-content-available-height)-1.5rem)] flex-col gap-3 overflow-y-auto">
          <div className="flex items-start gap-2.5">
            <AgentAvatar agent={agent} className="size-12" />
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm font-semibold">{agent.name}</p>
              {agent.archivedAt != null && (
                <p className="text-xs font-medium text-muted-foreground">
                  {t('agent.archived', 'Archived')}
                </p>
              )}
              <p className="mt-0.5 flex text-xs text-muted-foreground">
                <span className="sr-only">{t('agent.engineLabel', 'Engine')} </span>
                <EngineLabel engine={agent.engine} />
              </p>
              <p className="mt-0.5 break-words text-xs leading-relaxed text-muted-foreground">
                {agent.scopeSummary.trim() || t('agent.scopeUnset')}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {agent.archivedAt == null && (
              <>
                <Button
                  className="flex-1"
                  variant="secondary"
                  size="sm"
                  onClick={() => select(false)}
                >
                  <MessageCircle />
                  {t('agent.directChat')}
                </Button>
                <Button
                  className="flex-1"
                  variant="secondary"
                  size="sm"
                  onClick={() => select(true)}
                >
                  <Settings2 />
                  {t('agent.configure')}
                </Button>
              </>
            )}
            {threadId && <ContextUsageRing agent={agent} threadId={threadId} />}
          </div>
        </div>
        <Primitive.Arrow className="fill-popover stroke-border" />
      </PopoverContent>
    </Popover>
  )
}
