import { ThreadArtifactService } from '../workspace/artifacts/thread-artifact-service.js'
import { registerArtifactRoutes } from './daemon-artifact-routes.js'
import {
  isHiddenThread,
  threadIdForConnectorEvent
} from '../connectors/connector-native-group-visibility.js'
import { serve } from '@hono/node-server'
import type { DaemonWsEvent } from '@cowoo/shared'
import { Hono } from 'hono'
import type { AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'
import type { WebSocket } from 'ws'
import { AutomationScheduler } from '../automations/automation-scheduler.js'
import { AutomationStore } from '../automations/automation-store.js'
import { ConnectorManager } from '../connectors/connector-manager.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { BrowserCommandBridge } from '../mcp/browser-command-bridge.js'
import { EngineQuotaService } from '../engine-quota/engine-quota-service.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { createGrowthServices } from '../agents/create-growth-services.js'
import { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { resolveCowooPaths, type CowooPaths } from '../paths/cowoo-paths.js'
import { BrowserStore } from '../settings/browser-store.js'
import { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { ExternalSessionSettingsStore } from '../settings/external-session-settings-store.js'
import { SkillSettingsStore } from '../settings/skill-settings-store.js'
import { registerAutomationRoutes } from './daemon-automation-routes.js'
import { registerBrowserRoutes } from './daemon-browser-routes.js'
import { registerConnectorRoutes } from './daemon-connector-routes.js'
import { SessionContextService } from '../chat/session-history/session-context-loader.js'
import { SessionIndexService } from '../chat/session-history/session-index-service.js'
import { SessionLiveWatcher } from '../chat/session-history/session-live-watcher.js'
import { WorkspaceFileWatcher } from '../workspace/workspace-file-watcher.js'
import type { DaemonLogWriter } from './daemon-log.js'
import { describeOperationalEvent } from './daemon-operational-events.js'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { registerMcpRoutes } from './daemon-mcp-routes.js'
import {
  generateDaemonToken,
  removeDaemonRuntimeFileIfOwned,
  writeDaemonRuntimeFile
} from './daemon-runtime-file.js'
import { registerSessionRoutes } from './daemon-session-routes.js'
import { registerProjectAndSettingsRoutes } from './daemon-settings-routes.js'
import { EngineAuthentication } from '../engines/engine-authentication.js'
import { EngineInstaller } from '../engines/engine-installer.js'
import { EngineOperations } from '../engines/engine-operations.js'
import { registerThreadRoutes } from './daemon-thread-routes.js'
import { registerFileBrowserRoutes } from './daemon-file-browser-routes.js'
import { registerGitRoutes } from './daemon-git-routes.js'
import { registerProjectLifecycleRoutes } from './project-lifecycle-routes.js'
import { registerWorkspaceRoutes } from './daemon-workspace-routes.js'
import { configureDaemonMiddleware, tokensEqual } from './daemon-route-helpers.js'
import { attachDaemonWebSocketUpgrade, broadcastDaemonEvent } from './daemon-ws-upgrade.js'

export interface DaemonServerOptions {
  readonly cowooHome?: string
  readonly port?: number
  readonly token?: string
  readonly log?: DaemonLogWriter
}

export interface RunningDaemon {
  readonly host: string
  readonly port: number
  readonly token: string
  readonly paths: CowooPaths
  broadcast(event: DaemonWsEvent): void
  close(): Promise<void>
}

export async function startDaemonServer(options: DaemonServerOptions = {}): Promise<RunningDaemon> {
  const host = '127.0.0.1'
  const token = options.token ?? generateDaemonToken()
  const daemonInstanceId = randomUUID()
  const paths = resolveCowooPaths(options.cowooHome)
  const database = new CowooDatabase(paths.dbFile)
  const memoryStore = new AgentMemoryStore(paths)
  const engineSettingsStore = new EngineSettingsStore(paths)
  const engineInstaller = new EngineInstaller(paths)
  const engineOperations = new EngineOperations(engineInstaller, engineSettingsStore)
  const engineAuthentication = new EngineAuthentication(engineOperations.acquire)
  const repository = new ProjectRepository(database.db, paths, memoryStore, engineSettingsStore)
  const externalSessionSettingsStore = new ExternalSessionSettingsStore(paths)
  const skillSettingsStore = new SkillSettingsStore(paths)
  const browserStore = new BrowserStore(database.db)
  const automationStore = new AutomationStore(database.db, repository, options.log)
  const clients = new Set<WebSocket>()
  let boundPort = options.port ?? 0
  let connectorManager: ConnectorManager | null = null
  const hiddenThreadIds = new Map<string, true>()

  const broadcast = (event: DaemonWsEvent): void => {
    if (options.log) {
      const diagnostic = describeOperationalEvent(event)
      if (diagnostic) options.log(diagnostic)
    }
    connectorManager?.handleDaemonEvent(event)
    const threadId = threadIdForConnectorEvent(event)
    if (threadId && (hiddenThreadIds.has(threadId) || isHiddenThread(database.db, threadId))) {
      if (hiddenThreadIds.size >= 4_096)
        hiddenThreadIds.delete(hiddenThreadIds.keys().next().value!)
      hiddenThreadIds.set(threadId, true)
      return
    }
    broadcastDaemonEvent(clients, event)
    if (event.kind === 'thread_updated' && !event.thread.directAgentId) {
      void connectorManager?.onThreadRenamed(event.thread.id, event.thread.title)
    }
  }

  const artifactService = new ThreadArtifactService(database.db, paths, broadcast)
  const browserBridge = new BrowserCommandBridge(broadcast, options.log)
  const sessionIndexService = new SessionIndexService({
    db: database.db,
    paths,
    repository,
    settingsStore: externalSessionSettingsStore,
    log: options.log
  })
  const sessionContextService = new SessionContextService(
    database.db,
    sessionIndexService,
    externalSessionSettingsStore
  )
  const sessionLiveWatcher = new SessionLiveWatcher(sessionIndexService, broadcast, options.log)
  const workspaceFileWatcher = new WorkspaceFileWatcher(broadcast)
  const engineQuotaService = new EngineQuotaService({
    engineSettingsStore,
    broadcast,
    hasActiveClients: () => clients.size > 0
  })
  engineQuotaService.start()

  const turnMcpCredentials = new TurnMcpCredentials()
  const sharedRuntimeDeps = {
    db: database.db,
    paths,
    repository,
    memoryStore,
    engineSettingsStore,
    acquireEngineUse: engineOperations.acquire,
    resolveNodeExecutable: engineInstaller.resolveNodeExecutable,
    engineQuotaService,
    log: options.log,
    broadcast
  }
  const growth = await createGrowthServices({
    ...sharedRuntimeDeps,
    hasActiveTurnsInThread: (threadId): boolean => turnRunner.hasActiveTurnsInThread(threadId)
  })
  const turnRunner = new ThreadTurnRunner({
    ...sharedRuntimeDeps,
    ...growth,
    artifactService,
    browserStore,
    sessionContextService,
    onNativeSessionRecorded: (nativeSessionId) => {
      sessionIndexService.recordOwnedNativeSession(nativeSessionId)
    },
    getDaemonUrl: () => `http://${host}:${boundPort}`,
    daemonToken: token,
    daemonInstanceId,
    turnMcpCredentials
  })

  const automationScheduler = new AutomationScheduler({
    store: automationStore,
    repository,
    turnRunner,
    db: database.db,
    log: options.log,
    broadcast
  })
  connectorManager = new ConnectorManager({
    db: database.db,
    paths,
    repository,
    turnRunner,
    broadcast
  })

  const app = new Hono()
  configureDaemonMiddleware(app, token, turnMcpCredentials, options.log)

  app.get('/health', (c) => {
    return c.json({ status: 'ok', version: '0.0.1', pid: process.pid })
  })

  registerProjectLifecycleRoutes(
    app,
    database.db,
    repository,
    turnRunner,
    options.log,
    paths,
    connectorManager
  )
  growth.registerProjectHooks(app)
  const getEngineProbes = registerProjectAndSettingsRoutes(
    app,
    repository,
    engineSettingsStore,
    engineQuotaService,
    engineInstaller,
    engineOperations,
    engineAuthentication
  )
  registerBrowserRoutes(app, browserStore, browserBridge)
  registerConnectorRoutes(app, connectorManager)
  registerAutomationRoutes(app, {
    store: automationStore,
    scheduler: automationScheduler,
    broadcast
  })
  registerFileBrowserRoutes(
    app,
    paths,
    repository,
    skillSettingsStore,
    workspaceFileWatcher,
    database.db,
    artifactService
  )
  registerWorkspaceRoutes(app, {
    artifactService,
    db: database.db,
    repository,
    memoryStore,
    growthStore: growth.growthStore,
    turnRunner,
    connectorManager,
    broadcast,
    selectManagerEngine: async () =>
      (await getEngineProbes()).find(
        ({ engine, available }) => available && engineSettingsStore.get(engine).enabled
      )?.engine ?? 'claude'
  })
  app.use('/api/threads/:threadId/*', async (c, next) => {
    if (isHiddenThread(database.db, c.req.param('threadId'))) {
      return c.json({ error: 'Thread not found' }, 404)
    }
    await next()
  })
  registerArtifactRoutes(app, repository, artifactService)
  registerThreadRoutes(app, {
    artifactService,
    paths,
    db: database.db,
    repository,
    turnRunner,
    connectorManager,
    distillationCoordinator: growth.distillationCoordinator,
    sessionContextService,
    log: options.log,
    broadcast
  })
  growth.registerRoutes(app)
  registerGitRoutes(app, { repository, db: database.db })
  registerSessionRoutes(app, {
    repository,
    indexService: sessionIndexService,
    liveWatcher: sessionLiveWatcher,
    settingsStore: externalSessionSettingsStore
  })
  registerMcpRoutes(app, {
    getActiveTurnOrigin: (caller) =>
      turnRunner.getActiveTurn(caller.threadId, caller.agentId, caller.sourceMessageId)?.origin,
    getActiveTurnTrigger: (caller) =>
      turnRunner.getActiveTurn(caller.threadId, caller.agentId, caller.sourceMessageId)
        ?.triggerMessageId,
    listWorkingAgents: (caller) => turnRunner.listWorkingAgents(caller.threadId, caller.agentId),
    canUseTurnConversation: (caller) =>
      turnRunner.canUseTurnConversation(caller.threadId, caller.agentId, caller.sourceMessageId),
    onPublicDeliveriesCommitted: (threadId) => {
      setImmediate(() => turnRunner.dispatchPublishedMessages(threadId))
    },
    onDiscussionPeerMessageCommitted: (threadId) => {
      setImmediate(() => turnRunner.dispatchDiscussionMessages(threadId))
    },
    onDiscussionClosedCallback: (threadId) => {
      turnRunner.discussionCoordinator.cancelHeartbeat(threadId)
    },
    onAgentPublicMessage: (threadId, triggeredHandoff) => {
      turnRunner.discussionCoordinator.onAgentPublicMessage(threadId, triggeredHandoff)
    },
    db: database.db,
    paths,
    repository,
    memoryStore,
    ...growth.mcpDeps,
    automationStore,
    connectorManager,
    requestLocalApproval: (params) => turnRunner.requestLocalApproval(params),
    browserStore,
    browserBridge,
    sessionContextService,
    log: options.log,
    broadcast
  })

  const server = serve({
    fetch: app.fetch,
    hostname: host,
    port: options.port ?? 0
  })

  await new Promise<void>((resolveReady, rejectReady) => {
    server.once('listening', () => resolveReady())
    server.once('error', (error) => rejectReady(error))
  })

  attachDaemonWebSocketUpgrade({
    server: server as Server,
    host,
    clients,
    authorizeToken: (provided) => tokensEqual(provided, token),
    log: options.log
  })

  const address = server.address() as AddressInfo
  boundPort = address.port
  writeDaemonRuntimeFile(paths.daemonRuntimeFile, {
    pid: process.pid,
    host,
    port: address.port,
    token,
    instanceId: daemonInstanceId,
    startedAt: Date.now(),
    appVersion: process.env['COWOO_DAEMON_APP_VERSION'] || 'unknown'
  })
  turnRunner.resumeConversation()
  automationScheduler.start()

  connectorManager.start()

  return {
    host,
    port: address.port,
    token,
    paths,
    broadcast,
    async close(): Promise<void> {
      connectorManager?.dispose()
      engineQuotaService.stop()
      const enginesStopped = Promise.all([engineOperations.stop(), engineAuthentication.stop()])
      const turnsStopped = Promise.all([
        automationScheduler.stop(),
        growth.stop(),
        turnRunner.stop()
      ])
      browserBridge.dispose()
      sessionLiveWatcher.closeAll()
      workspaceFileWatcher.closeAll()
      for (const client of clients) {
        client.close()
      }
      const sessionsStopped = sessionIndexService.close()
      await new Promise<void>((resolveClose) => {
        server.close(() => resolveClose())
      })
      await Promise.all([turnsStopped, sessionsStopped, enginesStopped])
      await artifactService.closeAll()
      database.close()
      removeDaemonRuntimeFileIfOwned(paths.daemonRuntimeFile, process.pid)
    }
  }
}
