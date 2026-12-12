import { resolveFeishuChiefMentionName } from '@/lib/connector-links'
import { FeishuConnectorPreferences } from './FeishuConnectorPreferences'
import type { ConnectorProviderOverview } from '@cowoo/shared'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  cancelConnectorAuthSession,
  connectConnectorBotManually,
  deleteConnectorBot,
  recheckConnectorBot,
  refreshConnectorAuthSession,
  startConnectorAuthSession,
  updateConnectorBot,
  updateConnectorSettings
} from '@/lib/daemon-client'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SettingsGroup } from '../SettingsGroup'
import { ConnectorAllowlistCard } from './ConnectorAllowlistCard'
import { ConnectorQrPanel } from './ConnectorQrPanel'
import { FeishuChiefBotRow } from './FeishuChiefBotRow'
import { FeishuPostScanGuide } from './FeishuPostScanGuide'
import { FeishuAgentBotsList } from './FeishuAgentBotsList'
import { FeishuProjectGroupsCard } from './FeishuProjectGroupsCard'
import { AddAgentBotDialog } from './AddAgentBotDialog'
import { useConnectorDirectory } from './use-connector-directory'
import { FeishuGroupHistoryCard } from './FeishuGroupHistoryCard'
import { FeishuNativeGroupCard } from './FeishuNativeGroupCard'

export function FeishuConnectorPanel({
  overview,
  showGuide,
  onDismissGuide
}: {
  readonly overview: ConnectorProviderOverview
  readonly showGuide: boolean
  onDismissGuide(): void
}) {
  const { t } = useTranslation()
  const authSessions = useConnectorsStore((s) => s.authSessions)
  const pairing = useConnectorsStore((s) => s.pairingByProvider.feishu ?? null)
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [manualOpen, setManualOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const bot = overview.defaultBot
  const activeSession = activeSessionId ? (authSessions[activeSessionId] ?? null) : null
  const directory = useConnectorDirectory(overview.agentBots)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [requestedCreate, setRequestedCreate] = useState<{ projectId: string | undefined } | null>(
    null
  )
  const [highlighted, setHighlighted] = useState(false)
  useEffect(() => {
    if (!requestedCreate) return
    document
      .getElementById('feishu-project-groups')
      ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    setHighlighted(true)
    const timer = window.setTimeout(() => setHighlighted(false), 2200)
    return () => window.clearTimeout(timer)
  }, [requestedCreate])

  const run = async (
    action: (
      daemon: NonNullable<ReturnType<typeof useWorkspaceStore.getState>['daemon']>
    ) => Promise<unknown>
  ) => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setBusy(true)
    setError(null)
    try {
      await action(daemon)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const startQr = (existingAppId?: string | null) =>
    run(async (daemon) => {
      const { session } = await startConnectorAuthSession(daemon, 'feishu', {
        scope: 'global',
        existingAppId: existingAppId ?? null
      })
      useConnectorsStore.getState().applyAuthSession(session)
      setActiveSessionId(session.sessionId)
    })

  const refreshQr = () =>
    run(async (daemon) => {
      if (!activeSessionId) return
      const { session } = await refreshConnectorAuthSession(daemon, 'feishu', activeSessionId)
      useConnectorsStore.getState().applyAuthSession(session)
    })

  const submitManual = (input: { appId: string; appSecret: string; domain: 'feishu' | 'lark' }) =>
    run(async (daemon) => {
      await connectConnectorBotManually(daemon, 'feishu', { scope: 'global', ...input })
      if (activeSessionId) {
        await cancelConnectorAuthSession(daemon, 'feishu', activeSessionId).catch(() => undefined)
        setActiveSessionId(null)
      }
      setManualOpen(false)
    })

  const qrActive = Boolean(activeSession && activeSession.status !== 'completed')
  const qrPanelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (qrActive) qrPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [activeSessionId, qrActive])

  return (
    <>
      {showGuide && (
        <FeishuPostScanGuide
          chiefConnected={bot?.status === 'connected'}
          qrActive={qrActive}
          qrBusy={busy}
          onStartQr={() => void startQr(bot?.externalAppId)}
          chiefBotName={resolveFeishuChiefMentionName(bot, t('connectors.chiefBot', 'Chief Bot'))}
          agentDirectoryReady={!directory.loading && !directory.error}
          onDismiss={onDismissGuide}
          onAddAgent={() => setPickerOpen(true)}
          onCreateTopic={() =>
            setRequestedCreate({
              projectId: directory.projects.find(
                (project) =>
                  !overview.bindings.some(
                    (binding) => binding.scope === 'project' && binding.projectId === project.id
                  )
              )?.id
            })
          }
        />
      )}
      <SettingsGroup title={t('connectors.allFeishuBots', 'All Bots')}>
        <FeishuChiefBotRow
          bot={bot}
          hasActiveQr={qrActive}
          busy={busy}
          onStartQr={(appId) => void startQr(appId)}
          onDisconnect={(botId) =>
            void run((daemon) => deleteConnectorBot(daemon, 'feishu', botId))
          }
          onToggleEnabled={(botId, enabled) =>
            void run((daemon) => updateConnectorBot(daemon, 'feishu', botId, { enabled }))
          }
          onRecheck={(botId) => void run((daemon) => recheckConnectorBot(daemon, 'feishu', botId))}
        />

        {activeSession && qrActive && (
          <div ref={qrPanelRef} className="py-3">
            <ConnectorQrPanel
              status={activeSession.status}
              qrUrl={activeSession.qrUrl}
              expiresAt={activeSession.expiresAt}
              errorMessage={activeSession.errorMessage}
              title={t('connectors.connectFeishuTitle', 'Connect with Feishu QR')}
              description={t('connectors.connectFeishuDesc')}
              busy={busy}
              onRefresh={() => void refreshQr()}
              onOpenManual={() => setManualOpen(true)}
            />
          </div>
        )}

        <FeishuAgentBotsList
          bots={overview.agentBots}
          agentsById={directory.agentsById}
          projectsById={directory.projectsById}
          directoryReady={!directory.loading && !directory.error}
          onAdd={() => setPickerOpen(true)}
        />
        {directory.error && (
          <div className="flex items-center gap-2 py-2 text-xs text-destructive" role="alert">
            {directory.error}
            <Button variant="outline" size="xs" onClick={directory.refresh}>
              {t('connectors.retry', 'Retry')}
            </Button>
          </div>
        )}
      </SettingsGroup>
      {error && !manualOpen && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}
      <FeishuProjectGroupsCard
        overview={overview}
        projects={directory.projects}
        agentsById={directory.agentsById}
        requestedCreate={requestedCreate}
        highlighted={highlighted}
      />
      <FeishuConnectorPreferences
        overview={overview}
        manualOpen={manualOpen}
        busy={busy}
        error={error}
        onToggleManual={() => setManualOpen((previous) => !previous)}
        submitManual={submitManual}
        onMentionFree={(mentionFreeGroupReplies) =>
          void run((daemon) =>
            updateConnectorSettings(daemon, 'feishu', { mentionFreeGroupReplies })
          )
        }
      />

      {pickerOpen && (
        <AddAgentBotDialog
          agents={directory.unboundActiveAgents}
          projectsById={directory.projectsById}
          onClose={() => setPickerOpen(false)}
        />
      )}
      <FeishuGroupHistoryCard bots={bot ? [bot, ...overview.agentBots] : overview.agentBots} />
      <FeishuNativeGroupCard overview={overview} />

      <ConnectorAllowlistCard
        provider="feishu"
        allowlist={overview.allowlist}
        pairing={pairing}
        hasDefaultBot={Boolean(bot)}
      />
    </>
  )
}
