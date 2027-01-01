import type { Project, TelegramConnectorOverview } from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { telegramApi } from '@/lib/telegram-connector-api'
import { useTelegramConnectorsStore } from '@/state/telegram-connectors-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SettingsGroup } from '../../SettingsGroup'
import { TelegramBoundGroup } from './TelegramBoundGroup'
import { TelegramGroupRequestControls } from './TelegramGroupRequestControls'
import { TelegramGroupSetupFields } from './TelegramGroupSetupFields'
import { TelegramProjectSelect } from './TelegramProjectSelect'
import { telegramIssueText } from './telegram-copy'
import { useTelegramAction } from './use-telegram-action'

export function TelegramProjectGroups({
  overview,
  projects,
  initialProjectId,
  disabled
}: {
  readonly overview: TelegramConnectorOverview
  readonly projects: readonly Project[]
  readonly initialProjectId?: string
  readonly disabled: boolean
}) {
  const { t } = useTranslation()
  const [projectId, setProjectId] = useState(initialProjectId ?? '')
  const [botId, setBotId] = useState('')
  const [fallbackAgentId, setFallbackAgentId] = useState('')
  const [startedId, setStartedId] = useState<string | null>(null)
  const { busy, error, run, clearError } = useTelegramAction()
  const project = projects.find((entry) => entry.id === projectId)
  const loadProjectChildren = useWorkspaceStore((state) => state.loadProjectChildren)
  const projectAgents = useWorkspaceStore((state) => state.agentsByProject[projectId])
  useEffect(() => {
    if (project && !projectAgents) void loadProjectChildren(project.id).catch(() => undefined)
  }, [project, projectAgents, loadProjectChildren])

  const agents = projectAgents?.filter((agent) => !agent.archivedAt) ?? []
  const availableBots = overview.bots.filter(
    (bot) =>
      bot.enabled &&
      bot.status === 'connected' &&
      bot.canJoinGroups &&
      (bot.role === 'woo' || agents.some((agent) => agent.id === bot.agentId))
  )
  const wooBot = availableBots.find((entry) => entry.role === 'woo')
  const bot = availableBots.find((entry) => entry.id === botId) ?? wooBot ?? availableBots[0]
  const needsFallback =
    bot?.role === 'woo' &&
    projectAgents &&
    !agents.some((agent) => agent.id === project?.managerAgentId)
  const fallback = agents.find((agent) => agent.id === fallbackAgentId) ?? agents[0]
  const bindings = overview.bindings.filter((binding) => binding.projectId === projectId)
  const requests = overview.bindingRequests.filter((request) => request.projectId === projectId)
  const active =
    requests.find((request) => request.id === startedId) ??
    requests.find(
      (request) => request.status === 'waiting_for_group' || request.status === 'conflict'
    )
  const alreadyMoved =
    active?.status === 'conflict' && bindings.some((binding) => binding.id === active.bindingId)
  const pending =
    active?.status === 'waiting_for_group' || (active?.status === 'conflict' && !alreadyMoved)
      ? active
      : null
  const requestedLink = useTelegramConnectorsStore((state) =>
    pending ? state.bindingLinks[pending.id] : undefined
  )
  const conflictingBinding =
    pending?.status === 'conflict'
      ? overview.bindings.find((binding) => binding.id === pending.bindingId)
      : undefined
  const blocked = busy || disabled
  const canStart =
    !blocked && Boolean(overview.owner && project && bot && (!needsFallback || fallback))
  const projectLabel = t('telegram.project', 'Cowoo project')

  function start() {
    if (!canStart || !bot) return
    void run(async (daemon) => {
      const result = await telegramApi.startBinding(daemon, {
        projectId,
        botId: bot.id,
        ...(needsFallback && fallback ? { fallbackAgentId: fallback.id } : {})
      })
      setStartedId(result.requestId)
      return result
    })
  }

  return (
    <div id="telegram-project-groups" tabIndex={-1}>
      <SettingsGroup title={t('telegram.projectGroups', 'Project connections')}>
        <div className="space-y-3 py-3">
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              'telegram.threadBindingHelp',
              'Use {{action}} in a thread menu to link it to a group or topic that has Woo Bot. From your paired Telegram account, send {{command}} followed by the project name or ID in the target group or topic. Mention the bot in your first task to create the thread.',
              {
                action: t('telegram.connect', 'Connect Telegram'),
                command: `/bind@${wooBot?.username ?? 'BotUsername'} project:`
              }
            )}
          </p>
          <TelegramProjectSelect
            label={projectLabel}
            value={project ? projectId : ''}
            projects={projects}
            disabled={blocked}
            onChange={(value) => {
              setProjectId(value)
              setBotId('')
              setFallbackAgentId('')
              setStartedId(null)
              clearError()
            }}
          />
          {project && !pending && (
            <>
              <TelegramGroupSetupFields
                bots={availableBots}
                botId={bot?.id ?? ''}
                fallback={
                  needsFallback
                    ? { agents, agentId: fallback?.id ?? '', onChange: setFallbackAgentId }
                    : null
                }
                disabled={blocked}
                onSelectBot={setBotId}
              />
              {!overview.owner || !availableBots.length ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => useUiShellStore.getState().openTelegramSettings({ kind: 'woo' })}
                >
                  {t('telegram.setupBotAndOwner', 'Set up a bot and pair my account')}
                </Button>
              ) : (
                <Button type="button" size="xs" disabled={!canStart} onClick={() => start()}>
                  {t('telegram.connectGroup', 'Connect Telegram group')}
                </Button>
              )}
            </>
          )}
          {(alreadyMoved ||
            (active?.status === 'bound' &&
              bindings.some((binding) => binding.id === active.bindingId))) && (
            <p role="status" className="text-xs text-status-ready">
              {t('telegram.groupLinked', 'Telegram group linked to this project.')}
            </p>
          )}
          {(active?.status === 'failed' || active?.status === 'expired') && (
            <p role="status" className="text-xs text-status-attention">
              {telegramIssueText(
                t,
                active.issue ?? {
                  code: active.status === 'expired' ? 'binding_expired' : 'connection_failed'
                }
              )}
            </p>
          )}
        </div>
        {pending && (
          <TelegramGroupRequestControls
            key={pending.id}
            selection={
              requestedLink
                ? { url: requestedLink.startGroupUrl, bindCommand: requestedLink.bindCommand }
                : null
            }
            expiresAt={pending.expiresAt}
            conflict={
              conflictingBinding
                ? {
                    bindingId: conflictingBinding.id,
                    expectedRevision: conflictingBinding.revision,
                    group: conflictingBinding.title,
                    fromProject:
                      projects.find((entry) => entry.id === conflictingBinding.projectId)?.name ??
                      conflictingBinding.projectId,
                    toProject: project?.name ?? projectId
                  }
                : null
            }
            busy={blocked}
            onRestart={canStart ? start : undefined}
            onCancel={() => void run((daemon) => telegramApi.cancelBinding(daemon, pending.id))}
            onRebind={(target) =>
              void run((daemon) =>
                telegramApi.updateBinding(daemon, target.bindingId, {
                  expectedRevision: target.expectedRevision,
                  projectId,
                  confirmRebind: true,
                  ...(needsFallback && fallback ? { fallbackAgentId: fallback.id } : {})
                })
              )
            }
          />
        )}
        {bindings.map((binding) => (
          <TelegramBoundGroup
            key={binding.id}
            binding={binding}
            agents={agents}
            bots={overview.bots}
            disabled={blocked}
          />
        ))}
        {error && (
          <p role="alert" className="py-2 text-xs text-destructive">
            {error}
          </p>
        )}
      </SettingsGroup>
    </div>
  )
}
