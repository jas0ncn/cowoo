import type { Agent } from '@cowoo/shared'
import { Plus } from 'lucide-react'
import { memo, useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useUiShellStore } from '@/state/ui-shell-store'
import { ProjectAgentAvatarItem } from './ProjectAgentAvatarItem'
import { ProjectAgentOverflowButton } from './ProjectAgentOverflowButton'

const SLOT_SIZE_PX = 28
const SLOT_GAP_PX = 6
// Matches px-1.5 (6px left + 6px right) so slot calculation reflects inner content width.
const HORIZONTAL_PADDING_PX = 12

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
  const listId = useId()
  const containerRef = useRef<HTMLDivElement>(null)
  const [slots, setSlots] = useState(6)
  const [expanded, setExpanded] = useState(false)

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
  const visibleAgents = roster.slice(0, visibleLimit)
  const hiddenCount = roster.length - visibleAgents.length
  const hiddenAgentIds = useMemo(
    () => new Set(roster.slice(visibleLimit).map((agent) => agent.id)),
    [roster, visibleLimit]
  )
  const toggleExpanded = useCallback(() => setExpanded((prev) => !prev), [])

  return (
    <div
      ref={containerRef}
      id={listId}
      className="flex flex-wrap items-center gap-x-1.5 gap-y-2.5 px-1.5 pt-1"
    >
      {visibleAgents.map((agent) => (
        <ProjectAgentAvatarItem
          key={agent.id}
          agent={agent}
          projectId={projectId}
          isActive={activeId === agent.id}
        />
      ))}
      {overflows && (
        <ProjectAgentOverflowButton
          projectId={projectId}
          hiddenAgentIds={hiddenAgentIds}
          hiddenCount={hiddenCount}
          expanded={expanded}
          listId={listId}
          onToggle={toggleExpanded}
        />
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={t('sidebar.addAgent')}
            onClick={() => openCreate(projectId)}
            className="inline-flex size-7 items-center justify-center rounded-[28%] border border-dashed border-border/80 text-muted-foreground transition hover:border-foreground/40 hover:bg-sidebar-accent hover:text-foreground"
          >
            <Plus className="size-3.5" />
          </button>
        </TooltipTrigger>
        <TooltipContent side="right">{t('sidebar.addAgent')}</TooltipContent>
      </Tooltip>
    </div>
  )
})
