import { engineDisplayName } from '@cowoo/shared'
import { MessageSquare, Pencil, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { EngineIcon } from '@/components/agents/EngineLabel'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useUiShellStore } from '@/state/ui-shell-store'
import { EMPTY_AGENTS, useWorkspaceStore } from '@/state/workspace-store'

interface WorkspaceAgentsSectionProps {
  readonly projectId: string | null
}

export function WorkspaceAgentsSection({ projectId }: WorkspaceAgentsSectionProps) {
  const { t } = useTranslation()
  const agents = useWorkspaceStore((s) =>
    projectId ? (s.agentsByProject[projectId] ?? EMPTY_AGENTS) : EMPTY_AGENTS
  )
  const { inspectAgent } = useUiShellStore.getState()

  return (
    <section>
      <h2 className="mb-2 text-xs font-medium text-muted-foreground">{t('sidebar.agents')}</h2>
      <div className="space-y-1">
        {agents
          .filter((agent) => agent.archivedAt == null)
          .map((agent) => {
            const summary = agent.scopeSummary.trim()
            const meta = [
              agent.engine.startsWith('custom:')
                ? engineDisplayName(agent.engine)
                : t(`engineNames.${agent.engine}`),
              agent.model,
              summary || null
            ]
              .filter(Boolean)
              .join(' · ')
            return (
              <div
                key={agent.id}
                className="group flex h-12 w-full items-center justify-between gap-3"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <AgentAvatar agent={agent} size="sm" />
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-medium text-foreground">
                      {agent.name}
                    </span>
                    <span
                      title={meta}
                      className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
                    >
                      <EngineIcon engine={agent.engine} />
                      <span className="truncate">{meta}</span>
                    </span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2.5 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t('common.edit', 'Edit')}
                        onClick={() => projectId && inspectAgent({ projectId, agentId: agent.id })}
                        className="text-muted-foreground hover:text-foreground"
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
                        onClick={() =>
                          projectId &&
                          void useWorkspaceStore.getState().openDirectChat(projectId, agent.id)
                        }
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <MessageSquare className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top">{t('agent.directChat')}</TooltipContent>
                  </Tooltip>
                </div>
              </div>
            )
          })}
      </div>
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
    </section>
  )
}
