import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  refreshTelegramOverview,
  useTelegramConnectorsStore
} from '@/state/telegram-connectors-store'
import type { TelegramSettingsTarget } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SettingsGroup } from '../../SettingsGroup'
import { TelegramBotConfiguration } from './TelegramBotConfiguration'
import { TelegramFullAccessSettings } from './TelegramFullAccessSettings'
import { TelegramGroupAccessSettings } from './TelegramGroupAccessSettings'
import { TelegramMemberBotsDialog } from './TelegramMemberBotsDialog'
import { TelegramOwnerSettings } from './TelegramOwnerSettings'
import { TelegramProjectGroups } from './TelegramProjectGroups'

function focusSection(id: string) {
  const section = document.getElementById(id)
  section?.scrollIntoView({ block: 'start' })
  section?.focus({ preventScroll: true })
}

export function TelegramConnectorPanel({
  target
}: {
  readonly target: TelegramSettingsTarget | null
}) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((state) => state.daemon)
  const projects = useWorkspaceStore((state) => state.projects)
  const overview = useTelegramConnectorsStore((state) => state.overview)
  const live = useTelegramConnectorsStore((state) => state.live)
  const loadFailed = useTelegramConnectorsStore((state) => state.loadFailed)
  const loaded = Boolean(overview) && live && !loadFailed
  const projectId = target?.kind === 'project' ? target.projectId : undefined
  const agentId = target?.kind === 'agent' ? target.agentId : undefined
  const retry = () => {
    if (daemon) void refreshTelegramOverview(daemon)
  }

  useEffect(() => {
    if (!target || !loaded || target.kind === 'agent') return
    const section = target.kind === 'project' ? 'telegram-project-groups' : 'telegram-woo-bot'
    const frame = window.requestAnimationFrame(() => focusSection(section))
    return () => window.cancelAnimationFrame(frame)
  }, [loaded, target])

  if (!overview || !loaded) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-4">
        <p role="status" className="text-sm text-muted-foreground">
          {loadFailed
            ? t(
                'telegram.loadFailed',
                'Could not load the Telegram connector. Check the Cowoo daemon and retry.'
              )
            : t('telegram.waitingForDaemon', 'Waiting for the local daemon…')}
        </p>
        {loadFailed && (
          <Button type="button" size="xs" variant="outline" disabled={!daemon} onClick={retry}>
            {t('connectors.retry', 'Retry')}
          </Button>
        )}
      </div>
    )
  }

  const wooBot = overview.bots.find((bot) => bot.role === 'woo') ?? null
  const pending =
    overview.joinRequests.filter((request) => request.status === 'pending').length +
    overview.fullAccessRequests.filter((request) => request.status === 'pending').length
  return (
    <div className="space-y-6">
      {pending > 0 && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => focusSection('telegram-approvals')}
        >
          {t('telegram.reviewApprovals', 'Review Telegram requests')} · {pending}
        </Button>
      )}
      <div id="telegram-woo-bot" tabIndex={-1}>
        <SettingsGroup
          title={t('connectors.wooBot', 'Woo Bot')}
          status={
            <TelegramMemberBotsDialog
              key={agentId ?? 'list'}
              bots={overview.bots}
              initialAgentId={agentId}
            />
          }
        >
          <TelegramBotConfiguration bot={wooBot} projects={projects} disabled={false} />
        </SettingsGroup>
      </div>
      <TelegramOwnerSettings overview={overview} disabled={false} />
      <TelegramProjectGroups
        key={projectId ?? 'projects'}
        overview={overview}
        projects={projects}
        initialProjectId={projectId}
        disabled={false}
      />
      <div id="telegram-approvals" tabIndex={-1} className="space-y-6">
        <TelegramGroupAccessSettings overview={overview} projects={projects} disabled={false} />
        {overview.fullAccessRequests.length > 0 && (
          <TelegramFullAccessSettings
            requests={overview.fullAccessRequests}
            projects={projects}
            disabled={false}
          />
        )}
      </div>
    </div>
  )
}
