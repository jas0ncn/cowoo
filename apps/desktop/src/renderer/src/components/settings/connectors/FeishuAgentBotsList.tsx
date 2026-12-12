import type { Agent, ConnectorBotSummary, Project } from '@cowoo/shared'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { buildConnectorBotChatUrl } from '@/lib/connector-links'
import { deleteConnectorBot, recheckConnectorBot, updateConnectorBot } from '@/lib/daemon-client'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ConnectorChatLink } from './ConnectorChatLink'
import { ConnectorMissingScopesBanner } from './ConnectorMissingScopesBanner'

export function FeishuAgentBotsList({
  bots,
  agentsById,
  projectsById,
  directoryReady,
  onAdd
}: {
  readonly bots: readonly ConnectorBotSummary[]
  readonly agentsById: ReadonlyMap<string, Agent>
  readonly projectsById: ReadonlyMap<string, Project>
  readonly directoryReady: boolean
  onAdd(): void
}) {
  const { t } = useTranslation()
  return (
    <div className="divide-y divide-border">
      <div className="flex flex-wrap items-center justify-between gap-2 py-2.5">
        <div>
          <h4 className="text-sm font-medium">
            {t('connectors.agentBotsCount', {
              count: bots.length,
              defaultValue: 'Agent Bots ({{count}})'
            })}
          </h4>
          {bots.length === 0 && (
            <p className="text-xs text-muted-foreground">
              {t('connectors.agentSummary', 'DM an agent or @mention their Bot in a synced group.')}
            </p>
          )}
        </div>
        <Button variant="outline" size="xs" disabled={!directoryReady} onClick={onAdd}>
          <Plus className="size-3.5" />
          {t('connectors.addAgentBot', 'Add Agent Bot')}
        </Button>
      </div>
      {bots.map((bot) => (
        <FeishuAgentBotRow
          key={bot.id}
          bot={bot}
          agent={bot.agentId ? agentsById.get(bot.agentId) : undefined}
          projectsById={projectsById}
        />
      ))}
    </div>
  )
}

function FeishuAgentBotRow({
  bot,
  agent,
  projectsById
}: {
  readonly bot: ConnectorBotSummary
  readonly agent?: Agent
  readonly projectsById: ReadonlyMap<string, Project>
}) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const archived = agent?.archivedAt != null
  const projectId = agent?.projectId ?? bot.defaultProjectId
  const project = projectId ? projectsById.get(projectId) : undefined
  const scopeLabel = agent?.scope === 'global' ? t('connectors.globalAgentScope', 'Global') : null

  async function run(action: 'disconnect' | 'recheck' | 'toggle', enabled?: boolean) {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    setError(null)
    try {
      if (action === 'disconnect') await deleteConnectorBot(daemon, 'feishu', bot.id)
      if (action === 'recheck') await recheckConnectorBot(daemon, 'feishu', bot.id)
      if (action === 'toggle') await updateConnectorBot(daemon, 'feishu', bot.id, { enabled })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {agent && <AgentAvatar agent={agent} size="sm" />}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <ConnectorChatLink
                label={bot.botName || bot.externalAppId}
                url={buildConnectorBotChatUrl('feishu', bot)}
                tooltip={t('connectors.openInFeishu', 'Open in Feishu')}
              />
              <Badge variant="neutral">{t('connectors.agentBot', 'Agent Bot')}</Badge>
              <Badge
                variant={archived ? 'attention' : bot.status === 'connected' ? 'ready' : 'neutral'}
              >
                {archived
                  ? t('connectors.archivedAgentBot', 'Archived')
                  : t(`connectors.status_${bot.status}`, bot.status)}
              </Badge>
            </div>
            <p className="truncate text-xs text-muted-foreground">
              {[agent && `@${agent.name}`, scopeLabel, project?.name, bot.externalAppId]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="xs"
            variant="outline"
            disabled={busy || !agent || archived}
            onClick={() => {
              if (agent)
                useUiShellStore.getState().openAgentConnector(agent.projectId, agent.id, agent)
            }}
          >
            {t('connectors.configureAgentBot', 'Configure')}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            className="text-destructive"
            disabled={busy}
            onClick={() => void run('disconnect')}
          >
            {t('connectors.disconnect', 'Disconnect')}
          </Button>
          <Switch
            checked={bot.enabled}
            disabled={busy || !agent || archived}
            aria-label={t('connectors.botEnabled', 'Enable bot')}
            onCheckedChange={(checked) => void run('toggle', checked)}
          />
        </div>
      </div>
      {bot.missingRequiredScopes.length > 0 && (
        <ConnectorMissingScopesBanner bot={bot} busy={busy} onRecheck={() => void run('recheck')} />
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
