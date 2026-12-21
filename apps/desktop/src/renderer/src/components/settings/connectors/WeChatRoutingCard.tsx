import type { WeixinConnectorOverview } from '@cowoo/shared'
import { ArrowUpRight, Info } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useUiShellStore } from '@/state/ui-shell-store'
import { EMPTY_AGENTS, useWorkspaceStore } from '@/state/workspace-store'
import { SettingsGroup } from '../SettingsGroup'

const NONE_VALUE = '__none__'

interface WeChatRoutingCardProps {
  readonly overview: WeixinConnectorOverview
  readonly busy: boolean
  onSelectDefaultProject(projectId: string | null): void
  onSelectDefaultAgent(agentId: string | null): void
}

export function WeChatRoutingCard({
  overview,
  busy,
  onSelectDefaultProject,
  onSelectDefaultAgent
}: WeChatRoutingCardProps) {
  const { t } = useTranslation()
  const projects = useWorkspaceStore((s) => s.projects)
  const agentsByProject = useWorkspaceStore((s) => s.agentsByProject)
  const loadProjectChildren = useWorkspaceStore((s) => s.loadProjectChildren)

  const selectedProjectId = overview.defaultProjectId
  const selectedProject = projects.find((p) => p.id === selectedProjectId) ?? null
  const projectAgents = selectedProjectId
    ? (agentsByProject[selectedProjectId] ?? EMPTY_AGENTS).filter((a) => !a.archivedAt)
    : EMPTY_AGENTS

  useEffect(() => {
    if (selectedProjectId && !agentsByProject[selectedProjectId]) {
      void loadProjectChildren(selectedProjectId)
    }
  }, [selectedProjectId, agentsByProject, loadProjectChildren])

  const effectiveAgentId =
    overview.defaultAgentId ?? selectedProject?.managerAgentId ?? projectAgents[0]?.id ?? null

  const handleOpenActiveThread = async () => {
    const target = overview.activeTarget
    if (!target) return
    const ws = useWorkspaceStore.getState()
    if (!ws.threadsByProject[target.projectId]) {
      await ws.loadProjectChildren(target.projectId)
    }
    ws.selectThread(target.projectId, target.threadId)
    useUiShellStore.getState().closeSettings()
  }

  return (
    <>
      <SettingsGroup title={t('connectors.weixinRoutingHeading', 'Default Routing')}>
        <div className="grid gap-3 py-2 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="block text-xs font-medium text-muted-foreground">
              {t('connectors.weixinDefaultProject', 'Default Project')}
            </label>
            <Select
              value={selectedProjectId ?? NONE_VALUE}
              disabled={busy}
              onValueChange={(value) => onSelectDefaultProject(value === NONE_VALUE ? null : value)}
            >
              <SelectTrigger className="w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>
                  {t('connectors.weixinNoDefaultProject', 'None / Ask in WeChat')}
                </SelectItem>
                {projects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-medium text-muted-foreground">
              {t('connectors.weixinDefaultAgent', 'Default Agent')}
            </label>
            <Select
              value={effectiveAgentId ?? NONE_VALUE}
              disabled={busy || !selectedProjectId || projectAgents.length === 0}
              onValueChange={(value) => onSelectDefaultAgent(value === NONE_VALUE ? null : value)}
            >
              <SelectTrigger className="w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {projectAgents.length === 0 && (
                  <SelectItem value={NONE_VALUE}>
                    {t('connectors.weixinSelectProjectFirst', 'Select a project first')}
                  </SelectItem>
                )}
                {projectAgents.map((agent) => (
                  <SelectItem key={agent.id} value={agent.id}>
                    @{agent.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 py-2.5">
          <div className="min-w-0 space-y-0.5">
            <div className="text-xs font-medium text-muted-foreground">
              {t('connectors.weixinActiveTargetLabel', 'Active WeChat Session')}
            </div>
            {overview.activeTarget ? (
              <div className="truncate text-xs text-foreground">
                <span className="font-medium">{overview.activeTarget.projectName}</span>
                {' · '}
                <span>
                  {overview.activeTarget.isDirect
                    ? t('connectors.weixinDirectChat', 'Direct Chat')
                    : overview.activeTarget.threadTitle}
                </span>
                {overview.activeTarget.agentName ? ` · @${overview.activeTarget.agentName}` : ''}
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">
                {t('connectors.weixinNoActiveTarget', 'No active session yet')}
              </div>
            )}
          </div>
          {overview.activeTarget && (
            <Button type="button" size="xs" variant="outline" onClick={handleOpenActiveThread}>
              {t('connectors.weixinOpenThread', 'Open Thread')}
              <ArrowUpRight className="size-3" />
            </Button>
          )}
        </div>
      </SettingsGroup>

      <div className="flex items-start gap-2 rounded-xl border border-border bg-muted/25 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        <div className="space-y-1">
          <p>
            {t(
              'connectors.weixinLimitsNote',
              '24h active reply window · ~10 consecutive replies per user turn · 1 device recommended per WeChat account.'
            )}
          </p>
          <p className="font-mono text-[11px] text-muted-foreground">
            {t(
              'connectors.weixinCommandsNote',
              'Commands: /projects · /use · /threads · /new · /agents · @Agent · /status · /stop · /help'
            )}
          </p>
        </div>
      </div>
    </>
  )
}
