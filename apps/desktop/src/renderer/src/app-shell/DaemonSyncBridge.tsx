import { applyWooSettingsDaemonEvent } from '@/state/woo-settings-store'
import { invalidateMemories } from '@/components/memory/memory-client'
import { collectPublishedTurns } from './published-turns'
import { refreshWooPlans, refreshPlansForEvents } from '@/components/woo/planner/plan-client'
import { applyArtifactUpdate } from '@/state/thread-artifacts-store'
import { WOO_THREAD_ID, type DaemonWsEvent } from '@cowoo/shared'
import { useCallback, useEffect } from 'react'
import { BrowserSyncBridge } from '@/app-shell/BrowserSyncBridge'
import {
  applyGrowthDaemonEvent,
  hydrateGrowthEvents,
  hydrateProjectFreshness
} from '@/app-shell/growth-sync'
import { useDaemonWebSocket } from '@/app-shell/use-daemon-websocket'
import { useTelegramDeliveries } from '@/app-shell/use-telegram-deliveries'
import { useEngineOperationSync } from '@/app-shell/use-engine-operation-sync'
import { useNotificationDispatch } from '@/app-shell/use-notifications'
import { daemonFetch, recheckConnectorBot } from '@/lib/daemon-client'
import { useAppUpdateStore } from '@/state/app-update-store'
import { useAutomationsStore } from '@/state/automations-store'
import { applyConnectorDaemonEvent, useConnectorsStore } from '@/state/connectors-store'
import { refreshTelegramOverview } from '@/state/telegram-connectors-store'
import { useEngineQuotaStore } from '@/state/engine-quota-store'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { recordThreadMessageActivity } from '@/state/thread-activity-store'
import { applyDiscussionDaemonEvent } from '@/state/thread-discussions-store'
import { useThreadHandoffsStore } from '@/state/thread-handoffs-store'
import { useThreadInteractionsStore } from '@/state/thread-interactions-store'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useThreadStatusStore } from '@/state/thread-status-store'
import { executeThreadBrowserCommand } from '@/state/thread-browser-command'
import { useWorkspaceFileLiveStore } from '@/state/workspace-file-live'
import { useWorkspaceStore } from '@/state/workspace-store'
import { externalSessionAtBottomRef } from '@/components/thread/ExternalSessionWorkspace'

/** Headless bridge so daemon connection updates never re-render App or page roots. */
export function DaemonSyncBridge() {
  const daemon = useWorkspaceStore((s) => s.daemon)
  const projectId = useWorkspaceStore((s) => s.activeProjectId)
  const bootstrap = useWorkspaceStore((s) => s.bootstrap)
  const upsertAgent = useWorkspaceStore((s) => s.upsertAgent)
  const applyProjectAgentOrder = useWorkspaceStore((s) => s.applyProjectAgentOrder)
  const upsertThread = useWorkspaceStore((s) => s.upsertThread)
  const updateThreadStatus = useWorkspaceStore((s) => s.updateThreadStatus)
  const applyDaemonEventsBatch = useThreadMessagesStore((s) => s.applyDaemonEventsBatch)
  const applyHandoffUpdated = useThreadHandoffsStore((s) => s.applyHandoffUpdated)
  const addInteraction = useThreadInteractionsStore((s) => s.addInteraction)
  const removeInteraction = useThreadInteractionsStore((s) => s.removeInteraction)
  const hydrateUpdateState = useAppUpdateStore((s) => s.hydrate)
  const setUpdateState = useAppUpdateStore((s) => s.setUpdateState)
  const dispatchNotifications = useNotificationDispatch()

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  useEffect(() => {
    if (!daemon) return
    void useConnectorsStore.getState().hydrate(daemon)
    void refreshWooPlans()
    void hydrateGrowthEvents(daemon)
  }, [daemon])

  useEffect(() => {
    if (daemon && projectId) void hydrateProjectFreshness(daemon, projectId).catch(() => undefined)
  }, [daemon, projectId])

  useEffect(() => {
    const unsubscribe = window.cowooDesktop?.onSystemResume(() => {
      const currentDaemon = useWorkspaceStore.getState().daemon
      if (!currentDaemon) return
      void useThreadStatusStore.getState().syncFromDaemon(currentDaemon)
      void refreshTelegramOverview(currentDaemon)
      void useConnectorsStore
        .getState()
        .hydrate(currentDaemon)
        .then(() => {
          const feishu = useConnectorsStore.getState().providers.feishu
          if (!feishu) return
          const enabledBots = [
            ...(feishu.defaultBot?.enabled ? [feishu.defaultBot] : []),
            ...feishu.agentBots.filter((bot) => bot.enabled)
          ]
          for (const bot of enabledBots) {
            void recheckConnectorBot(currentDaemon, 'feishu', bot.id).catch(() => undefined)
          }
        })
    })
    return () => {
      unsubscribe?.()
    }
  }, [])

  useEffect(() => {
    void hydrateUpdateState()
    const unsubscribe = window.cowooDesktop?.onUpdateState(setUpdateState)
    return () => {
      unsubscribe?.()
    }
  }, [hydrateUpdateState, setUpdateState])

  const handleEventsBatch = useCallback(
    (events: readonly DaemonWsEvent[]) => {
      applyDaemonEventsBatch(events)
      dispatchNotifications(events)
      refreshPlansForEvents(events)
      if (events.some((e) => e.kind === 'memories_changed' || e.kind === 'daemon_ready'))
        invalidateMemories()
      const publishedTurnIds = collectPublishedTurns(events)
      for (const event of events) {
        if (event.kind === 'usage_event') {
          window.cowooDesktop?.recordUsage(event.event)
        } else if (event.kind === 'message_created' || event.kind === 'message_updated') {
          if (event.kind === 'message_updated' && event.message.turnId) continue
          recordThreadMessageActivity(event.message)
          if (event.kind === 'message_created' && event.message.senderType === 'user') {
            useThreadStatusStore
              .getState()
              .recordUserMessageSent(event.message.threadId, event.message.createdAt)
          } else if (event.kind === 'message_updated') {
            useThreadStatusStore
              .getState()
              .recordMessageUpdate(event.message, publishedTurnIds.has(event.message.id))
          }
        } else if (event.kind === 'agent_updated') {
          upsertAgent(event.agent)
          useThreadStatusStore
            .getState()
            .handleAgentUpdated(event.agent, useWorkspaceStore.getState().daemon)
        } else if (event.kind === 'project_created') {
          useWorkspaceStore.setState((state) =>
            state.projects.some(({ id }) => id === event.project.id)
              ? state
              : { projects: [event.project, ...state.projects] }
          )
        } else if (event.kind === 'project_agents_reordered') {
          applyProjectAgentOrder(event.projectId, event.agentIds)
        } else if (event.kind === 'engine_quota_updated') {
          useEngineQuotaStore.getState().setQuotas(event.quotas)
        } else if (event.kind === 'engine_models_updated') {
          useEngineSettingsStore.getState().setRefreshedCatalog(event.catalog)
        } else if (event.kind === 'thread_updated') {
          if (event.thread.id !== WOO_THREAD_ID) upsertThread(event.thread)
        } else if (event.kind === 'thread_deleted') {
          useWorkspaceStore.getState().removeThread(event.projectId, event.threadId)
        } else if (event.kind === 'thread_status_changed') {
          updateThreadStatus(event.threadId, event.status)
          useThreadStatusStore
            .getState()
            .applyThreadStatusChanged(
              event.threadId,
              event.status,
              event.projectId,
              event.directAgentId
            )
        } else if (event.kind === 'handoff_updated') {
          applyHandoffUpdated(event.handoff, event.guardReason)
          useThreadStatusStore.getState().applyHandoffUpdated(event.handoff)
        } else if (event.kind === 'interaction_requested') {
          addInteraction(event.interaction)
        } else if (event.kind === 'interaction_resolved') {
          removeInteraction(event.threadId, event.requestId)
        } else if (event.kind === 'automation_updated') {
          useAutomationsStore.getState().upsertAutomation(event.automation)
        } else if (event.kind === 'automation_deleted') {
          useAutomationsStore.getState().removeAutomation(event.automationId)
        } else if (event.kind === 'automation_run_updated') {
          useAutomationsStore.getState().upsertRun(event.run)
        } else if (event.kind === 'browser_command') {
          const currentDaemon = useWorkspaceStore.getState().daemon
          if (!currentDaemon) continue
          void executeThreadBrowserCommand(event.projectId, event.threadId, event.command)
            .catch((error) => ({
              ok: false as const,
              error: error instanceof Error ? error.message : String(error)
            }))
            .then((result) =>
              daemonFetch(currentDaemon, '/api/browser/command-result', {
                method: 'POST',
                body: JSON.stringify({ requestId: event.requestId, result })
              })
            )
            .catch(() => undefined)
        } else if (event.kind === 'thread_artifacts_updated') {
          applyArtifactUpdate(event)
        } else if (event.kind === 'workspace_file_updated') {
          useWorkspaceFileLiveStore
            .getState()
            .noteUpdate(event.projectId, event.threadId, event.path, {
              revision: event.revision,
              deleted: event.deleted
            })
        } else if (event.kind === 'external_session_updated') {
          useExternalSessionsStore
            .getState()
            .notifyExternalSessionUpdated(
              useWorkspaceStore.getState().daemon,
              event.source,
              event.sessionId,
              externalSessionAtBottomRef.current
            )
        } else if (applyConnectorDaemonEvent(event) || applyWooSettingsDaemonEvent(event)) {
          continue
        } else {
          applyDiscussionDaemonEvent(event)
          applyGrowthDaemonEvent(event, useWorkspaceStore.getState().daemon)
        }
      }
    },
    [
      addInteraction,
      applyDaemonEventsBatch,
      applyHandoffUpdated,
      applyProjectAgentOrder,
      dispatchNotifications,
      removeInteraction,
      updateThreadStatus,
      upsertAgent,
      upsertThread
    ]
  )

  useDaemonWebSocket(daemon, handleEventsBatch)
  useTelegramDeliveries()
  useEngineOperationSync(daemon)

  return <BrowserSyncBridge />
}
