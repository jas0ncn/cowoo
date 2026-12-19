import { CHIEF_AGENT_ID, CHIEF_THREAD_ID } from '@cowoo/shared'
import { registerThreadAttachmentRoutes } from './daemon-thread-attachment-routes.js'
import { ChiefSessionService } from '../chief/chief-session.js'
import { registerChiefSessionRoutes } from './daemon-chief-session-routes.js'
import { ChiefAgentFiles } from '../chief/chief-agent-files.js'
import { FollowUpsStore } from '../chief/follow-ups-store.js'
import { FollowUpService } from '../chief/follow-ups/follow-up-service.js'
import { ProfileLearningLedger } from '../chief/profile-learning-ledger.js'
import { importOwnerProfile } from '../chief/import-owner-profile.js'
import { registerWooPreferences } from './daemon-woo-preferences.js'
import { UserProfileStore } from '../chief/user-profile-store.js'
import { registerChiefFileRoutes } from './daemon-chief-file-routes.js'
import { registerChiefSettingsRoutes } from './daemon-chief-settings-routes.js'
import { recoverChiefWorkDispatches } from '../chief/chief-work-dispatch.js'
import { PrivateInquiryService } from '../chief/private-inquiry-service.js'
import { PrivateInquiryStore } from '../chief/private-inquiry-store.js'
import { createChiefWorkMcpTools } from '../mcp/chief-work-mcp-tools.js'
import { DaemonChiefDirectDelivery } from './daemon-chief-direct-delivery.js'
import type { DaemonWsEvent } from '@cowoo/shared'
import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import type { AgentMemoryStore } from '../agents/agent-memory-store.js'
import type { ConnectorManager, ConnectorManagerDeps } from '../connectors/connector-manager.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import type { ProjectRepository } from '../db/project-repository.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { ChiefSettingsStore } from '../settings/chief-settings-store.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'

interface DaemonChiefRuntimeDeps {
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly repository: ProjectRepository
  readonly memoryStore: AgentMemoryStore
  readonly runner: ThreadTurnRunner
  readonly chiefSettingsStore: ChiefSettingsStore
  readonly engineSettingsStore: EngineSettingsStore
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly getConnectorManager: () => ConnectorManager | null
}

export async function createDaemonChiefRuntime({
  db,
  paths,
  repository,
  memoryStore,
  runner,
  chiefSettingsStore,
  engineSettingsStore,
  broadcast,
  getConnectorManager
}: DaemonChiefRuntimeDeps) {
  const chiefDirectDelivery = new DaemonChiefDirectDelivery(db, getConnectorManager)
  const privateInquiryStore = new PrivateInquiryStore(db)
  const privateInquiries = new PrivateInquiryService({
    db,
    repository,
    runner,
    broadcast,
    enqueueChiefReply: (threadId, replyId, requestId) =>
      chiefSession.enqueuePrivateReply(threadId, replyId, requestId)
  })

  const chiefSession = new ChiefSessionService(db, paths, runner, broadcast, () =>
    chiefSettingsStore.get()
  )
  const followUpsStore = new FollowUpsStore(paths)
  await importOwnerProfile(db, paths)
  const userProfileStore = new UserProfileStore(db)
  const profileLedger = new ProfileLearningLedger(paths, userProfileStore)
  const followUpService = new FollowUpService({
    db,
    paths,
    settings: chiefSettingsStore,
    followUps: followUpsStore,
    runner: chiefSession
  })

  const onPublicDeliveriesCommitted = (threadId: string) => {
    setImmediate(() => runner.dispatchPublishedMessages(threadId))
  }
  const chiefWorkTools = createChiefWorkMcpTools({
    db,
    paths,
    repository,
    memoryStore,
    getProjectDirectory: () => chiefSettingsStore.get().projectDirectory,
    isActive: (caller) =>
      runner.canUseTurnConversation(caller.threadId, caller.agentId, caller.sourceMessageId),
    registerReportSource: (requestId, threadId, agentId) =>
      chiefSession.registerReportSource(requestId, threadId, agentId),
    prepareGroup: (route) => {
      const manager = getConnectorManager()
      if (!manager) throw new Error('The group connector is unavailable.')
      return manager.prepareChiefGroup(route)
    },
    async approveGroup(turnId, route, markdown) {
      const turn = runner.getActiveTurn(CHIEF_THREAD_ID, CHIEF_AGENT_ID, turnId)
      if (!turn) return false
      return (
        (await runner.requestLocalApproval({
          threadId: CHIEF_THREAD_ID,
          messageId: turnId,
          agentId: CHIEF_AGENT_ID,
          signal: turn.controller.signal,
          title: 'Confirm an internal audience and the exact public message',
          action: `Publish Chief message to ${route.name} (${route.chatId}) once`,
          detail: `${route.name} (${route.chatId})${route.rootMessageId ? ` / ${route.rootMessageId}` : ''}\n\n${markdown}`,
          options: [
            { id: 'allow_once', label: 'Confirm audience and send once', kind: 'allow_once' },
            { id: 'deny', label: 'Deny', kind: 'deny' }
          ]
        })) === 'allow_once'
      )
    },
    enqueueReport: (report, agentId) => chiefSession.enqueueReport(report, agentId),
    onMessagePublished: (message) => broadcast({ kind: 'message_created', message }),
    onHandoffUpdated: (handoff) => broadcast({ kind: 'handoff_updated', handoff }),
    onPublicDeliveriesCommitted,
    onProjectCreated: (project) => broadcast({ kind: 'project_created', project }),
    onThreadCreated: (thread) => broadcast({ kind: 'thread_updated', thread }),
    onAgentCreated: (agent) => broadcast({ kind: 'agent_updated', agent })
  })

  return {
    session: chiefSession,
    privateInquiries,
    isPrivateInquiryThread: (threadId: string) => privateInquiryStore.isPrivateThread(threadId),
    onChiefTurnFinished(messageId: string) {
      chiefSession.turnFinished(messageId)
      chiefDirectDelivery.deliver(messageId)
    },
    connector: {
      getOwner: (provider) =>
        provider === 'feishu' ? (chiefSettingsStore.get().feishuOwner ?? null) : null,
      submitMessage: ({ origin, replyToMessageId, ...input }) => {
        chiefSession.send(input, origin, replyToMessageId)
      }
    } satisfies NonNullable<ConnectorManagerDeps['chiefDirect']>,
    mcp: {
      profileLedger,
      chiefSession,
      privateInquiries,
      followUps: {
        store: followUpsStore,
        patrol: followUpService.patrol,
        changed: () => followUpService.reschedule()
      },
      chiefTools: chiefWorkTools,
      onProjectPublication: chiefWorkTools.onProjectPublication,
      onPublicDeliveriesCommitted
    },
    registerRoutes(app: Hono): void {
      registerWooPreferences(app, db)
      registerChiefSettingsRoutes(
        app,
        chiefSettingsStore,
        engineSettingsStore,
        () => {
          chiefSession.drain()
          followUpService.reschedule()
        },
        (owner) =>
          getConnectorManager()?.connectorRepo.canSelectChiefDirectOwner('feishu', owner) ?? false
      )
      registerChiefSessionRoutes(app, db, chiefSession, runner, privateInquiries)
      app.get('/api/chief/patrol', async (c) => c.json(await followUpService.patrol.status()))
      registerThreadAttachmentRoutes(app, { paths, db, repository, turnRunner: runner }, true)
      registerChiefFileRoutes(
        app,
        userProfileStore,
        followUpsStore,
        new ChiefAgentFiles(memoryStore),
        () => followUpService.reschedule(),
        profileLedger
      )
    },
    recoverDispatches: () => recoverChiefWorkDispatches(db),
    start() {
      chiefSession.recover()
      privateInquiries.recover()
      followUpService.start()
    },
    deliver: () => chiefDirectDelivery.deliver(),
    stopDelivery: () => chiefDirectDelivery.stop(),
    stop() {
      followUpService.stop()
      chiefSession.dispose()
    }
  }
}
