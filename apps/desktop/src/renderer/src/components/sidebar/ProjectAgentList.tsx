import type { Agent } from '@cowoo/shared'
import { Plus } from 'lucide-react'
import {
  memo,
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent
} from 'react'
import { useTranslation } from 'react-i18next'
import { AgentReorderErrorBanner } from '@/components/agents/AgentReorderErrorBanner'
import { buildFullActiveOrder } from '@/components/agents/agent-sort-geometry'
import { useAgentPointerSort } from '@/components/agents/use-agent-pointer-sort'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ProjectAgentAvatarItem } from './ProjectAgentAvatarItem'
import { ProjectAgentDragOverlay, ProjectAgentDragPlaceholder } from './ProjectAgentDragOverlay'
import { ProjectAgentOverflowButton } from './ProjectAgentOverflowButton'

const SLOT_SIZE_PX = 28
const SLOT_GAP_PX = 6
// Matches px-1.5 (6px left + 6px right) so slot calculation reflects inner content width.
const HORIZONTAL_PADDING_PX = 12

function preventNativeDrag(event: DragEvent): void {
  event.preventDefault()
  event.stopPropagation()
}

export const ProjectAgentList = memo(function ProjectAgentList({
  agents,
  projectId,
  activeId
}: {
  agents: readonly Agent[]
  projectId: string
  activeId?: string | null
}) {
  const { t } = useTranslation()
  const openCreate = useUiShellStore((s) => s.openCreateAgent)
  const roster = useMemo(() => agents.filter((agent) => agent.archivedAt == null), [agents])
  const agentsById = useMemo(() => new Map(roster.map((agent) => [agent.id, agent])), [roster])
  const fullActiveIds = useMemo(() => roster.map((agent) => agent.id), [roster])
  const listId = useId()
  const containerRef = useRef<HTMLDivElement>(null)
  const overflowButtonRef = useRef<HTMLButtonElement>(null)
  const [slots, setSlots] = useState(6)
  const [expanded, setExpanded] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useLayoutEffect(() => {
    const element = containerRef.current
    if (!element) return
    const measure = () => {
      const availableWidth = Math.max(0, element.clientWidth - HORIZONTAL_PADDING_PX)
      const next = Math.max(
        2,
        Math.floor((availableWidth + SLOT_GAP_PX) / (SLOT_SIZE_PX + SLOT_GAP_PX))
      )
      setSlots(next)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  // Reserve one slot for the add button, and one extra slot for the overflow toggle when needed.
  const overflows = roster.length + 1 > slots
  const visibleLimit = overflows && !expanded ? Math.max(1, slots - 2) : roster.length
  const visibleAgents = useMemo(() => roster.slice(0, visibleLimit), [roster, visibleLimit])
  const visibleIds = useMemo(() => visibleAgents.map((agent) => agent.id), [visibleAgents])
  const hiddenCount = roster.length - visibleAgents.length
  const hiddenAgentIds = useMemo(
    () => new Set(roster.slice(visibleLimit).map((agent) => agent.id)),
    [roster, visibleLimit]
  )
  const toggleExpanded = useCallback(() => setExpanded((prev) => !prev), [])
  const canSort = roster.length >= 2

  const commitOrder = useCallback(
    (nextIds: string[]) => {
      setErrorMessage(null)
      void useWorkspaceStore
        .getState()
        .reorderProjectAgents(projectId, nextIds)
        .catch(() => {
          setErrorMessage(t('sidebar.reorderAgentFailed', 'Failed to save order. Reverted.'))
        })
    },
    [projectId, t]
  )

  const handleHoverExpand = useCallback(() => setExpanded(true), [])
  const { drag, overlayRef, previewIds, startPointerDown } = useAgentPointerSort({
    mode: 'grid',
    fullActiveIds,
    visibleIds,
    disabled: !canSort,
    containerRef,
    hoverExpandRef: overflows && !expanded ? overflowButtonRef : undefined,
    onHoverExpand: overflows && !expanded ? handleHoverExpand : undefined,
    onCommit: commitOrder
  })

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, agent: Agent) => {
      if (!canSort || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
      const currentIndex = visibleIds.indexOf(agent.id)
      const nextIndex = currentIndex + (event.key === 'ArrowLeft' ? -1 : 1)
      if (currentIndex === -1 || nextIndex < 0 || nextIndex >= visibleIds.length) return
      event.preventDefault()
      commitOrder(buildFullActiveOrder(fullActiveIds, visibleIds, agent.id, nextIndex))
      setAnnouncement(
        t('sidebar.agentMovedAnnouncement', {
          name: agent.name,
          index: nextIndex + 1,
          total: roster.length,
          defaultValue: '{{name}} moved to position {{index}} of {{total}}'
        })
      )
      window.requestAnimationFrame(() => {
        containerRef.current
          ?.querySelector<HTMLButtonElement>(`[data-agent-sort-id="${CSS.escape(agent.id)}"]`)
          ?.focus()
      })
    },
    [canSort, commitOrder, fullActiveIds, roster.length, t, visibleIds]
  )

  const draggedAgent = drag ? (agentsById.get(drag.draggedId) ?? null) : null
  const reorderHint = t('sidebar.reorderAgentHint', 'Drag to reorder, or use arrow keys')

  return (
    <div>
      <div
        ref={containerRef}
        id={listId}
        className="group/agent-list flex flex-wrap items-center gap-x-1.5 gap-y-2.5 px-1.5 pt-1"
      >
        {previewIds.map((id) => {
          const agent = agentsById.get(id)
          if (!agent) return null
          if (drag && drag.draggedId === id) {
            return (
              <ProjectAgentDragPlaceholder
                key={id}
                insertAfter={drag.targetIndex > drag.sourceIndex}
              />
            )
          }
          return (
            <ProjectAgentAvatarItem
              key={agent.id}
              agent={agent}
              projectId={projectId}
              isActive={activeId === agent.id}
              canSort={canSort}
              isDraggingAny={Boolean(drag)}
              reorderHint={reorderHint}
              onPointerDown={canSort ? (event) => startPointerDown(event, agent.id) : undefined}
              onKeyDown={canSort ? (event) => handleKeyDown(event, agent) : undefined}
            />
          )
        })}
        {overflows && (
          <ProjectAgentOverflowButton
            projectId={projectId}
            hiddenAgentIds={hiddenAgentIds}
            hiddenCount={hiddenCount}
            expanded={expanded}
            listId={listId}
            onToggle={toggleExpanded}
            buttonRef={overflowButtonRef}
            isDraggingAny={Boolean(drag)}
          />
        )}
        <Tooltip open={drag ? false : undefined}>
          <TooltipTrigger asChild>
            <button
              type="button"
              draggable={false}
              onDragStart={preventNativeDrag}
              aria-label={t('sidebar.addAgent')}
              onClick={() => openCreate(projectId)}
              className="pointer-events-none inline-flex size-7 items-center justify-center rounded-[28%] border border-dashed border-border/80 text-muted-foreground opacity-0 transition group-hover/agent-list:pointer-events-auto group-hover/agent-list:opacity-100 hover:border-foreground/40 hover:bg-sidebar-accent hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100"
            >
              <Plus className="size-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="right">{t('sidebar.addAgent')}</TooltipContent>
        </Tooltip>
      </div>
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
      <AgentReorderErrorBanner
        message={errorMessage}
        onDismiss={() => setErrorMessage(null)}
        className="mx-1 mt-1.5"
      />
      {drag && draggedAgent && (
        <ProjectAgentDragOverlay
          agent={draggedAgent}
          projectId={projectId}
          isOverValidZone={drag.isOverValidZone}
          overlayRef={overlayRef}
        />
      )}
    </div>
  )
})
