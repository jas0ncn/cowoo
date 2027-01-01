import type { Agent } from '@cowoo/shared'
import { Map as MapIcon, Plus } from 'lucide-react'
import { useCallback, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { AgentReorderErrorBanner } from '@/components/agents/AgentReorderErrorBanner'
import { buildFullActiveOrder } from '@/components/agents/agent-sort-geometry'
import { useAgentPointerSort } from '@/components/agents/use-agent-pointer-sort'
import { isDomainMapStale } from '@/components/growth/growth-helpers'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useGrowthEventsStore } from '@/state/growth-events-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { EMPTY_AGENTS, useWorkspaceStore } from '@/state/workspace-store'
import { WorkspaceAgentCard, WorkspaceAgentCardOverlay } from './WorkspaceAgentCard'
import {
  WORKSPACE_HOME_GROUP_PANEL_CLASS,
  WorkspaceHomeSectionHeader
} from './WorkspaceHomeSectionHeader'

interface WorkspaceAgentsSectionProps {
  readonly projectId: string | null
}

export function WorkspaceAgentsSection({ projectId }: WorkspaceAgentsSectionProps) {
  const { t } = useTranslation()
  const agents = useWorkspaceStore((s) =>
    projectId ? (s.agentsByProject[projectId] ?? EMPTY_AGENTS) : EMPTY_AGENTS
  )
  const freshness = useGrowthEventsStore((s) =>
    projectId ? (s.freshnessByProject[projectId] ?? null) : null
  )
  const domainMapStale = isDomainMapStale(freshness)
  const { inspectAgent, openDomainMap } = useUiShellStore.getState()
  const containerRef = useRef<HTMLDivElement>(null)
  const [announcement, setAnnouncement] = useState('')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  const activeAgents = useMemo(() => agents.filter((agent) => agent.archivedAt == null), [agents])
  const agentsById = useMemo(
    () => new Map(activeAgents.map((agent) => [agent.id, agent])),
    [activeAgents]
  )
  const activeIds = useMemo(() => activeAgents.map((agent) => agent.id), [activeAgents])
  const canSort = Boolean(projectId) && activeAgents.length >= 2

  const commitOrder = useCallback(
    (nextIds: string[]) => {
      if (!projectId) return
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

  const { drag, overlayRef, previewIds, startPointerDown } = useAgentPointerSort({
    mode: 'vertical',
    fullActiveIds: activeIds,
    visibleIds: activeIds,
    disabled: !canSort,
    containerRef,
    onCommit: commitOrder
  })

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, agent: Agent) => {
      if (!canSort) return
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
      const currentIndex = activeIds.indexOf(agent.id)
      const delta = event.key === 'ArrowUp' ? -1 : 1
      const nextIndex = currentIndex + delta
      if (currentIndex === -1 || nextIndex < 0 || nextIndex >= activeIds.length) return
      event.preventDefault()
      commitOrder(buildFullActiveOrder(activeIds, activeIds, agent.id, nextIndex))
      setAnnouncement(
        t('sidebar.agentMovedAnnouncement', {
          name: agent.name,
          index: nextIndex + 1,
          total: activeIds.length,
          defaultValue: '{{name}} moved to position {{index}} of {{total}}'
        })
      )
      window.requestAnimationFrame(() => {
        containerRef.current
          ?.querySelector<HTMLButtonElement>(
            `[data-agent-sort-id="${CSS.escape(agent.id)}"] [data-agent-sort-handle="true"]`
          )
          ?.focus()
      })
    },
    [activeIds, canSort, commitOrder, t]
  )

  const draggedAgent = drag ? (agentsById.get(drag.draggedId) ?? null) : null

  return (
    <section>
      <WorkspaceHomeSectionHeader
        title={t('sidebar.agents')}
        count={activeAgents.length}
        action={
          projectId && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => openDomainMap(projectId)}
              aria-label={t('growth.openDomainMap', 'Domain Map')}
              title={
                domainMapStale
                  ? t('growth.domainMapStaleTooltip', 'Domain Map (stale paths detected)')
                  : t('growth.openDomainMap', 'Domain Map')
              }
              className="h-6 gap-1.5 px-2 text-[11px] font-medium text-muted-foreground hover:text-foreground"
            >
              <MapIcon className="size-3" aria-hidden="true" />
              <span>{t('growth.openDomainMap', 'Domain Map')}</span>
              {domainMapStale && (
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full bg-status-attention"
                />
              )}
            </Button>
          )
        }
      />
      <div
        ref={containerRef}
        className={previewIds.length > 0 ? WORKSPACE_HOME_GROUP_PANEL_CLASS : undefined}
      >
        {previewIds.map((id) => {
          const agent = agentsById.get(id)
          if (!agent) return null
          if (drag && drag.draggedId === id) {
            return (
              <div
                key={id}
                data-agent-sort-item="true"
                style={{ height: drag.itemHeight }}
                className="relative min-h-12 rounded-md border border-dashed border-brand/55 bg-brand-soft"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none absolute inset-x-1.5 h-0.5 rounded-full bg-brand-text',
                    drag.targetIndex > drag.sourceIndex ? '-bottom-0.5' : '-top-0.5'
                  )}
                />
              </div>
            )
          }
          return (
            <WorkspaceAgentCard
              key={agent.id}
              agent={agent}
              canSort={canSort}
              isDraggingAny={drag !== null}
              onHandlePointerDown={(event) => startPointerDown(event, agent.id)}
              onHandleKeyDown={(event) => handleKeyDown(event, agent)}
              onEdit={() => projectId && inspectAgent({ projectId, agentId: agent.id })}
              onDirectChat={() =>
                projectId && void useWorkspaceStore.getState().openDirectChat(projectId, agent.id)
              }
            />
          )
        })}
      </div>
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
      <AgentReorderErrorBanner
        message={errorMessage}
        onDismiss={() => setErrorMessage(null)}
        className="mt-2"
      />
      {!projectId && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => useUiShellStore.getState().openCreateProject()}
        >
          <Plus />
          {t('project.createTitle')}
        </Button>
      )}
      {drag &&
        draggedAgent &&
        createPortal(
          <div ref={overlayRef} className="pointer-events-none fixed top-0 left-0 z-[9999]">
            <WorkspaceAgentCardOverlay
              agent={draggedAgent}
              width={drag.itemWidth}
              isOverValidZone={drag.isOverValidZone}
            />
          </div>,
          document.body
        )}
    </section>
  )
}
