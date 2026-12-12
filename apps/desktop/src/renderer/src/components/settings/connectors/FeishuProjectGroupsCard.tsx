import { resolveFeishuChiefMentionName } from '@/lib/connector-links'
import type { Agent, ConnectorProviderOverview, Project } from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ProjectConnectorPanel } from '@/components/projects/ProjectConnectorPanel'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { hasReadyFeishuBot } from '@/lib/thread-connector-state'
import { SettingsGroup } from '../SettingsGroup'

export function FeishuProjectGroupsCard({
  overview,
  projects,
  agentsById,
  requestedCreate,
  highlighted
}: {
  readonly overview: ConnectorProviderOverview
  readonly projects: readonly Project[]
  readonly agentsById: ReadonlyMap<string, Agent>
  readonly requestedCreate: { projectId: string | undefined } | null
  readonly highlighted: boolean
}) {
  const { t } = useTranslation()
  const [selection, setSelection] = useState({
    request: requestedCreate,
    projectId: requestedCreate?.projectId
  })
  const creatingId =
    selection.request === requestedCreate ? selection.projectId : requestedCreate?.projectId
  const groupByProject = new Map(
    overview.bindings
      .filter((binding) => binding.scope === 'project')
      .map((binding) => [binding.projectId, binding])
  )
  const ready = hasReadyFeishuBot(overview)
  const count = projects.filter((project) => groupByProject.has(project.id)).length
  const select = (projectId?: string) => setSelection({ request: requestedCreate, projectId })

  return (
    <div
      id="feishu-project-groups"
      className={cn(
        'scroll-mt-4 rounded-xl transition-shadow',
        highlighted && 'ring-2 ring-primary/55'
      )}
    >
      <SettingsGroup
        title={t('connectors.projectTopicGroups', 'Project Topic Groups')}
        status={
          <Badge variant="neutral">
            {count} / {projects.length}
          </Badge>
        }
      >
        <p className="py-2.5 text-xs text-muted-foreground">
          {t('connectors.topicRule', {
            bot: resolveFeishuChiefMentionName(
              overview.defaultBot,
              t('connectors.chiefBot', 'Chief Bot')
            ),
            lead: t('connectors.projectLead', 'Lead'),
            defaultValue: '1 Feishu topic = 1 Cowoo Thread. @{{bot}} routes to {{lead}}.'
          })}
        </p>
        {projects.map((project) => {
          const lead =
            (project.managerAgentId && agentsById.get(project.managerAgentId)?.name) ||
            t('connectors.projectLead', 'Lead')
          const bound = groupByProject.has(project.id)
          return (
            <div key={project.id} className="space-y-2 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium">
                  {project.name} <span className="text-muted-foreground">· @{lead}</span>
                </p>
                {!bound && creatingId !== project.id && (
                  <div className="flex flex-wrap items-center gap-2">
                    {!ready && (
                      <Badge variant="neutral">
                        {t('connectors.createChiefFirst', 'Create Chief Bot in Settings first.')}
                      </Badge>
                    )}
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={!ready}
                      onClick={() => select(project.id)}
                    >
                      {t('connectors.createTopicGroup', 'Create Topic Group')}
                    </Button>
                  </div>
                )}
              </div>
              {(bound || (ready && creatingId === project.id)) && (
                <ProjectConnectorPanel
                  projectId={project.id}
                  projectName={project.name}
                  inline
                  onCancel={() => select()}
                />
              )}
            </div>
          )
        })}
      </SettingsGroup>
    </div>
  )
}
