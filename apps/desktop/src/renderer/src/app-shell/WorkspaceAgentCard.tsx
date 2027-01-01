import { engineDisplayName, type Agent } from '@cowoo/shared'
import { Ban, GripVertical, MessageSquare, Pencil } from 'lucide-react'
import { memo, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { EngineIcon } from '@/components/agents/EngineLabel'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'

function buildAgentMeta(agent: Agent, t: (key: string) => string): string {
  const summary = agent.scopeSummary.trim()
  return [
    agent.engine.startsWith('custom:')
      ? engineDisplayName(agent.engine)
      : t(`engineNames.${agent.engine}`),
    agent.model,
    summary || null
  ]
    .filter(Boolean)
    .join(' · ')
}

interface WorkspaceAgentCardProps {
  readonly agent: Agent
  readonly canSort: boolean
  readonly isDraggingAny: boolean
  readonly onHandlePointerDown?: (event: PointerEvent<HTMLButtonElement>) => void
  readonly onHandleKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void
  readonly onEdit: () => void
  readonly onDirectChat: () => void
}

function preventNativeDrag(event: DragEvent<HTMLElement>) {
  event.preventDefault()
  event.stopPropagation()
}

export const WorkspaceAgentCard = memo(function WorkspaceAgentCard({
  agent,
  canSort,
  isDraggingAny,
  onHandlePointerDown,
  onHandleKeyDown,
  onEdit,
  onDirectChat
}: WorkspaceAgentCardProps) {
  const { t } = useTranslation()
  const reorderHint = t('sidebar.reorderAgentHint', 'Drag to reorder, or use arrow keys')

  return (
    <div
      data-agent-sort-item="true"
      data-agent-sort-id={agent.id}
      className={cn(
        'group relative flex min-h-12 items-center justify-between gap-2 rounded-md py-1.5 pl-2.5 pr-2 transition-colors',
        !isDraggingAny && 'hover:bg-accent/70 focus-within:bg-accent/70'
      )}
    >
      <AgentDetails agent={agent} dragging={isDraggingAny} />
      <div
        className={cn(
          'flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity',
          isDraggingAny
            ? 'pointer-events-none'
            : 'group-hover:opacity-100 group-focus-within:opacity-100'
        )}
      >
        <div data-agent-sort-ignore="true" className="flex items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t('common.edit', 'Edit')}
                onClick={onEdit}
                className="text-muted-foreground hover:bg-foreground/8 hover:text-foreground"
              >
                <Pencil className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{t('common.edit', 'Edit')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t('agent.directChat')}
                onClick={onDirectChat}
                className="text-muted-foreground hover:bg-foreground/8 hover:text-foreground"
              >
                <MessageSquare className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{t('agent.directChat')}</TooltipContent>
          </Tooltip>
        </div>
        {canSort && (
          <>
            <span aria-hidden="true" className="mx-1 h-3.5 w-px shrink-0 bg-border" />
            <button
              type="button"
              data-agent-sort-handle="true"
              draggable={false}
              onDragStart={preventNativeDrag}
              onPointerDown={onHandlePointerDown}
              onKeyDown={onHandleKeyDown}
              aria-label={agent.name}
              aria-description={reorderHint}
              title={isDraggingAny ? undefined : reorderHint}
              className={cn(
                'flex size-6 touch-none items-center justify-center rounded-md text-muted-foreground/70 hover:bg-foreground/8 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring',
                isDraggingAny ? 'cursor-grabbing' : 'cursor-grab'
              )}
            >
              <GripVertical className="size-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  )
})

function AgentDetails({ agent, dragging }: { readonly agent: Agent; readonly dragging: boolean }) {
  const { t } = useTranslation()
  const meta = buildAgentMeta(agent, t)
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <AgentAvatar agent={agent} size="sm" />
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-[13px] font-medium leading-[1.35] text-foreground">
          {agent.name}
        </span>
        <span
          title={dragging ? undefined : meta}
          className="flex min-w-0 items-center gap-1.5 text-xs leading-[1.35] text-muted-foreground"
        >
          <EngineIcon engine={agent.engine} />
          <span className="truncate">{meta}</span>
        </span>
      </div>
    </div>
  )
}

export const WorkspaceAgentCardOverlay = memo(function WorkspaceAgentCardOverlay({
  agent,
  width,
  isOverValidZone
}: {
  readonly agent: Agent
  readonly width: number
  readonly isOverValidZone: boolean
}) {
  return (
    <div
      style={{ width }}
      className={cn(
        'relative flex min-h-12 origin-[calc(100%-1.25rem)_center] scale-[1.015] cursor-grabbing items-center justify-between gap-2 rounded-md inset-ring inset-ring-brand/55 bg-card py-1.5 pl-2.5 pr-2 shadow-floating',
        !isOverValidZone && 'opacity-80'
      )}
    >
      <AgentDetails agent={agent} dragging />
      <div aria-hidden="true" className="flex shrink-0 items-center gap-1.5">
        {!isOverValidZone && (
          <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-destructive text-primary-foreground shadow-sm">
            <Ban className="size-2.5" />
          </span>
        )}
        <span className="flex size-6 items-center justify-center text-brand-text">
          <GripVertical className="size-3.5" />
        </span>
      </div>
    </div>
  )
})
