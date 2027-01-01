import { WooLookBack } from '../woo/woo-look-back.js'
import {
  profileReviewModel,
  reviewModel,
  type ReviewEngineDeps
} from '../woo/woo-look-back-engine.js'
import type { MemoryStore } from '../memory/memory-store.js'
import type { CandidateObservations } from '../woo/candidate-observations.js'
import { registerPlanRoutes } from './daemon-woo-plan-routes.js'
import { PlanStore } from '../woo/planner/plan-store.js'
import { BriefingService } from '../woo/planner/briefing-service.js'
import { ReminderService } from '../woo/planner/reminder-service.js'
import { WOO_AGENT_ID, WOO_THREAD_ID } from '@cowoo/shared'
import { registerThreadAttachmentRoutes } from './daemon-thread-attachment-routes.js'
import { WooSessionService } from '../woo/woo-session.js'
import { registerWooSessionRoutes } from './daemon-woo-session-routes.js'
import { WooAgentFiles } from '../woo/woo-agent-files.js'
import { FollowUpService } from '../woo/follow-ups/follow-up-service.js'
import { registerWooPreferences } from './daemon-woo-preferences.js'
import { registerWooFileRoutes } from './daemon-woo-file-routes.js'
import { registerWooSettingsRoutes } from './daemon-woo-settings-routes.js'
import { recoverWooWorkDispatches } from '../woo/woo-work-dispatch.js'
import { PrivateInquiryService } from '../woo/private-inquiry-service.js'
import { PrivateInquiryStore } from '../woo/private-inquiry-store.js'
import { createWooWorkMcpTools } from '../mcp/woo-work-mcp-tools.js'
import { DaemonWooDirectDelivery } from './daemon-woo-direct-delivery.js'
import type { DaemonWsEvent } from '@cowoo/shared'
import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import type { AgentMemoryStore } from '../agents/agent-memory-store.js'
import type { ConnectorManager, ConnectorManagerDeps } from '../connectors/connector-manager.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import type { SessionContextService } from '../chat/session-history/session-context-loader.js'
import type { ProjectRepository } from '../db/project-repository.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { WooSettingsStore } from '../settings/woo-settings-store.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import type { UserProfileService } from '../memory/user-profile-service.js'

interface DaemonWooRuntimeDeps extends ReviewEngineDeps {
  readonly memoryReader: MemoryStore
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly repository: ProjectRepository
  readonly memoryStore: AgentMemoryStore
  readonly observations?: CandidateObservations
  readonly userProfile?: UserProfileService
  readonly runner: ThreadTurnRunner
  readonly sessionContextService?: SessionContextService
  readonly wooSettingsStore: WooSettingsStore
  readonly engineSettingsStore: EngineSettingsStore
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly getConnectorManager: () => ConnectorManager | null
}

export async function createDaemonWooRuntime({
  db,
  paths,
  repository,
  memoryStore,
  runner,
  sessionContextService,
  observations,
  userProfile,
  wooSettingsStore,
  engineSettingsStore,
  memoryReader,
  acquireEngineUse,
  resolveNodeExecutable,
  broadcast,
  getConnectorManager
}: DaemonWooRuntimeDeps) {
  userProfile?.setModel(() =>
    profileReviewModel(
      { engineSettingsStore, acquireEngineUse, resolveNodeExecutable },
      wooSettingsStore.get()
    )
  )
  if (userProfile)
    userProfile.letter.model = () =>
      reviewModel(
        { engineSettingsStore, acquireEngineUse, resolveNodeExecutable },
        wooSettingsStore.get()
      )
  const review = new WooLookBack(
    db,
    memoryReader,
    memoryStore,
    () =>
      reviewModel(
        { engineSettingsStore, acquireEngineUse, resolveNodeExecutable },
        wooSettingsStore.get()
      ),
    () => broadcast({ kind: 'memories_changed' })
  )
  const wooDirectDelivery = new DaemonWooDirectDelivery(db, getConnectorManager)
  const privateInquiryStore = new PrivateInquiryStore(db)
  const privateInquiries = new PrivateInquiryService({
    db,
    repository,
    runner,
    broadcast,
    enqueueWooReply: (threadId, replyId, requestId) =>
      wooSession.enqueuePrivateReply(threadId, replyId, requestId)
  })

  const wooSession = new WooSessionService(db, paths, runner, broadcast, () =>
    wooSettingsStore.get()
  )
  const refreshPlans = () => broadcast({ kind: 'woo_plans_changed' })
  const plans = new PlanStore(db, Date.now, refreshPlans)
  const briefings = new BriefingService(plans, wooSession, broadcast)
  const reminders = new ReminderService(plans, broadcast)
  const followUpService = new FollowUpService({
    observations,
    onMemoriesChanged: () => broadcast({ kind: 'memories_changed' }),
    db,
    paths,
    settings: wooSettingsStore,
    followUps: plans,
    runner: wooSession
  })

  const onPublicDeliveriesCommitted = (threadId: string) => {
    setImmediate(() => runner.dispatchPublishedMessages(threadId))
  }
  const wooWorkTools = createWooWorkMcpTools({
    db,
    paths,
    repository,
    memoryStore,
    getProjectDirectory: () => wooSettingsStore.get().projectDirectory,
    isActive: (caller) =>
      runner.canUseTurnConversation(caller.threadId, caller.agentId, caller.sourceMessageId),
    registerReportSource: (requestId, threadId, agentId) =>
      wooSession.registerReportSource(requestId, threadId, agentId),
    prepareGroup: (route) => {
      const manager = getConnectorManager()
      if (!manager) throw new Error('The group connector is unavailable.')
      return manager.prepareWooGroup(route)
    },
    async approveGroup(turnId, route, markdown) {
      const turn = runner.getActiveTurn(WOO_THREAD_ID, WOO_AGENT_ID, turnId)
      if (!turn) return false
      return (
        (await runner.requestLocalApproval({
          threadId: WOO_THREAD_ID,
          messageId: turnId,
          agentId: WOO_AGENT_ID,
          signal: turn.controller.signal,
          title: 'Confirm an internal audience and the exact public message',
          action: `Publish Woo message to ${route.name} (${route.chatId}) once`,
          detail: `${route.name} (${route.chatId})${route.rootMessageId ? ` / ${route.rootMessageId}` : ''}\n\n${markdown}`,
          options: [
            { id: 'allow_once', label: 'Confirm audience and send once', kind: 'allow_once' },
            { id: 'deny', label: 'Deny', kind: 'deny' }
          ]
        })) === 'allow_once'
      )
    },
    enqueueReport: (report, agentId) => wooSession.enqueueReport(report, agentId),
    onMessagePublished: (message) => broadcast({ kind: 'message_created', message }),
    onHandoffUpdated: (handoff) => broadcast({ kind: 'handoff_updated', handoff }),
    onPublicDeliveriesCommitted,
    onProjectCreated: (project) => broadcast({ kind: 'project_created', project }),
    onThreadCreated: (thread) => broadcast({ kind: 'thread_updated', thread }),
    onAgentCreated: (agent) => broadcast({ kind: 'agent_updated', agent })
  })

  return {
    session: wooSession,
    privateInquiries,
    isPrivateInquiryThread: (threadId: string) => privateInquiryStore.isPrivateThread(threadId),
    onWooTurnFinished(messageId: string) {
      wooSession.turnFinished(messageId)
      wooDirectDelivery.deliver(messageId)
    },
    connector: {
      getOwner: (provider) => (provider === 'feishu' ? wooSettingsStore.get().feishuOwner : null),
      setOwner: async (provider, owner, shouldUpdate) => {
        if (provider !== 'feishu') return
        const settings = await wooSettingsStore.patch((current) => {
          if (shouldUpdate && !shouldUpdate(current.feishuOwner)) return current
          if (owner) current.feishuOwner = owner
          else delete current.feishuOwner
          return current
        })
        broadcast({ kind: 'woo_settings_updated', settings })
      },
      submitMessage: ({ origin, replyToMessageId, ...input }) => {
        wooSession.send(input, origin, replyToMessageId)
      }
    } satisfies NonNullable<ConnectorManagerDeps['wooDirect']>,
    mcp: {
      planner: {
        store: plans,
        changed: () => {
          briefings.reschedule()
          reminders.reschedule()
          followUpService.reschedule()
        }
      },
      wooSession,
      privateInquiries,
      followUps: {
        store: plans,
        patrol: followUpService.patrol,
        changed: () => followUpService.reschedule()
      },
      wooTools: wooWorkTools,
      onProjectPublication: wooWorkTools.onProjectPublication,
      onPublicDeliveriesCommitted
    },
    registerRoutes(app: Hono): void {
      registerWooPreferences(
        app,
        db,
        () => {
          userProfile?.syncStructuredPreferences()
          broadcast({ kind: 'memories_changed' })
        },
        review
      )
      registerWooSettingsRoutes(
        app,
        wooSettingsStore,
        engineSettingsStore,
        (engineChanged, settings) => {
          broadcast({ kind: 'woo_settings_updated', settings })
          if (engineChanged) userProfile?.letter.clear()
          if (engineChanged) void runner.closeIdleSessions({ threadId: WOO_THREAD_ID })
          review.start()
          wooSession.drain()
          followUpService.reschedule()
        },
        (owner) =>
          getConnectorManager()?.connectorRepo.canSelectWooDirectOwner('feishu', owner) ?? false
      )
      registerWooSessionRoutes(app, db, wooSession, runner, privateInquiries, sessionContextService)
      registerPlanRoutes(app, plans, () => {
        refreshPlans()
        briefings.reschedule()
        reminders.reschedule()
        followUpService.reschedule()
      })
      app.get('/api/woo/patrol', async (c) => c.json(await followUpService.patrol.status()))
      registerThreadAttachmentRoutes(app, { paths, db, repository, turnRunner: runner }, true)
      registerWooFileRoutes(app, new WooAgentFiles(memoryStore))
    },
    start() {
      userProfile?.start()
      recoverWooWorkDispatches(db)
      review.start()
      wooSession.recover()
      privateInquiries.recover()
      briefings.start()
      reminders.start()
      followUpService.start()
    },
    deliver: () => wooDirectDelivery.deliver(),
    stopDelivery: () => wooDirectDelivery.stop(),
    stop() {
      userProfile?.stop()
      review.stop()
      briefings.stop()
      reminders.stop()
      followUpService.stop()
      wooSession.dispose()
    }
  }
}
