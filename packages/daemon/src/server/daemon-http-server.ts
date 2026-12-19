import { ThreadArtifactService } from '../workspace/artifacts/thread-artifact-service.js'
import { registerArtifactRoutes } from './daemon-artifact-routes.js'
import { registerDiscussionRoutes } from './daemon-discussion-routes.js'
import { serve } from '@hono/node-server'
import type { DaemonWsEvent } from '@cowoo/shared'
import { Hono } from 'hono'
import type { AddressInfo } from 'node:net'
import { randomUUID } from 'node:crypto'
import type { Server } from 'node:http'
import type { WebSocket } from 'ws'
import { AutomationScheduler } from '../automations/automation-scheduler.js'
import { AutomationStore } from '../automations/automation-store.js'
import { ConnectorManager, type ConnectorManagerDeps } from '../connectors/connector-manager.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { BrowserCommandBridge } from '../mcp/browser-command-bridge.js'
import { EngineQuotaService } from '../engine-quota/engine-quota-service.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { createGrowthServices } from '../agents/create-growth-services.js'
import { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { buildMcpTurnHooks } from '../coordinator/turns/thread-runner-hosts.js'
import { resolveCowooPaths, type CowooPaths } from '../paths/cowoo-paths.js'
import { ChiefSettingsStore } from '../settings/chief-settings-store.js'
import { BrowserStore } from '../settings/browser-store.js'
import { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { ExternalSessionSettingsStore } from '../settings/external-session-settings-store.js'
import { SkillSettingsStore } from '../settings/skill-settings-store.js'
import { registerAutomationRoutes } from './daemon-automation-routes.js'
import { registerBrowserRoutes } from './daemon-browser-routes.js'
import { SessionContextService } from '../chat/session-history/session-context-loader.js'
import { SessionIndexService } from '../chat/session-history/session-index-service.js'
import { SessionLiveWatcher } from '../chat/session-history/session-live-watcher.js'
import { WorkspaceFileWatcher } from '../workspace/workspace-file-watcher.js'
import type { DaemonLogWriter } from './daemon-log.js'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { registerHiddenThreadGuard, setupCliPolicyAndContext } from './daemon-cli-context-routes.js'
import { ensureCowooCliLauncher } from '../cli/cowoo-cli-launcher.js'
import { createDaemonChiefRuntime } from './daemon-chief-runtime.js'
import { registerChiefActionRoutes } from './daemon-chief-action-routes.js'
import { registerAgentRestRoutes } from './daemon-agent-capability-routes.js'
import {
  generateDaemonToken,
  removeDaemonRuntimeFileIfOwned,
  writeDaemonRuntimeFile
} from './daemon-runtime-file.js'
import { registerSessionRoutes } from './daemon-session-routes.js'
import { setupDaemonSettingsRoutes } from './daemon-settings-setup.js'
import { EngineAuthentication } from '../engines/engine-authentication.js'
import { EngineInstaller } from '../engines/engine-installer.js'
import { EngineOperations } from '../engines/engine-operations.js'
import { registerThreadRoutes } from './daemon-thread-routes.js'
import { registerFileBrowserRoutes } from './daemon-file-browser-routes.js'
import { registerGitRoutes } from './daemon-git-routes.js'
import { registerProjectLifecycleRoutes } from './project-lifecycle-routes.js'
import { registerWorkspaceRoutes } from './daemon-workspace-routes.js'
import { configureDaemonMiddleware, tokensEqual } from './daemon-route-helpers.js'
import { attachDaemonWebSocketUpgrade } from './daemon-ws-upgrade.js'
import { createDaemonEventBroadcaster } from './daemon-event-broadcaster.js'

export interface DaemonServerOptions {
  readonly cowooHome?: string
  readonly port?: number
  readonly token?: string
  readonly turnCredentials?: TurnMcpCredentials
  readonly log?: DaemonLogWriter
  readonly connectors?: Pick<ConnectorManagerDeps, 'providers' | 'secretStore'>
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
  const retire = (engine: EngineKind): Promise<void> => turnRunner.closeIdleSessions({ engine })
  const engineOperations = new EngineOperations(engineInstaller, engineSettingsStore, retire)
  const engineAuthentication = new EngineAuthentication(engineOperations.acquire)
  const repository = new ProjectRepository(database.db, paths, memoryStore, engineSettingsStore)
  const externalSessionSettingsStore = new ExternalSessionSettingsStore(paths)
  const skillSettingsStore = new SkillSettingsStore(paths)
  const browserStore = new BrowserStore(database.db)
  const automationStore = new AutomationStore(database.db, repository, options.log)
  const clients = new Set<WebSocket>()
  let boundPort = options.port ?? 0
  let connectorManager: ConnectorManager | null = null
  const broadcast = createDaemonEventBroadcaster({
    db: database.db,
    clients,
    log: options.log,
    getConnectorManager: () => connectorManager,
    isChiefInternalResponse: (messageId): boolean => chief.session.isInternalResponse(messageId)
  })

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

  const turnMcpCredentials = options.turnCredentials ?? new TurnMcpCredentials()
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
    onNativeSessionRecorded: (id) => sessionIndexService.recordOwnedNativeSession(id),
    getDaemonUrl: () => `http://${host}:${boundPort}`,
    daemonToken: token,
    daemonInstanceId,
    turnMcpCredentials,
    onChiefTurnFinished: (messageId): void => chief.onChiefTurnFinished(messageId),
    isPrivateInquiryThread: (threadId): boolean => chief.isPrivateInquiryThread(threadId),
    onTurnFinished: (threadId, messageId, status): void =>
      chief.privateInquiries.turnFinished(threadId, messageId, status)
  })
  const chief = await createDaemonChiefRuntime({
    ...sharedRuntimeDeps,
    chiefSettingsStore: await ChiefSettingsStore.open(paths),
    runner: turnRunner,
    getConnectorManager: () => connectorManager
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
    ...options.connectors,
    db: database.db,
    paths,
    repository,
    turnRunner,
    broadcast,
    chiefDirect: chief.connector
  })

  const app = new Hono()
  configureDaemonMiddleware(app, token, turnMcpCredentials, options.log)
  const requestLocalApproval = turnRunner.requestLocalApproval.bind(turnRunner)
  setupCliPolicyAndContext(app, {
    db: database.db,
    paths,
    sessionContextService,
    requestLocalApproval
  })

  app.get('/health', (c) => c.json({ status: 'ok', version: '0.0.1', pid: process.pid }))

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
  const { getEngineProbes, modelCatalogSync } = setupDaemonSettingsRoutes({
    app,
    repository,
    engineSettingsStore,
    engineQuotaService,
    engineInstaller,
    engineOperations,
    engineAuthentication,
    paths,
    broadcast,
    hasActiveClients: () => clients.size > 0,
    log: options.log
  })
  chief.registerRoutes(app)
  registerBrowserRoutes(app, browserStore, browserBridge)
  connectors.registerRoutes(app)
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
    paths,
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
  const agentRestDeps = {
    ...buildMcpTurnHooks(turnRunner),
    ...sharedRuntimeDeps,
    ...growth.mcpDeps,
    artifactService,
    automationStore,
    connectorManager,
    requestLocalApproval: (params: Parameters<typeof turnRunner.requestLocalApproval>[0]) =>
      turnRunner.requestLocalApproval(params),
    browserStore,
    browserBridge,
    sessionContextService
  }
  registerHiddenThreadGuard(app, database.db)
  registerArtifactRoutes(app, repository, artifactService)
  registerDiscussionRoutes(app, { db: database.db, repository, turnRunner })
  registerThreadRoutes(app, {
    artifactService,
    paths,
    db: database.db,
    repository,
    turnRunner,
    connectorManager,
    distillationCoordinator: growth.distillationCoordinator,
    sessionContextService,
    agentRestDeps,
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
  const agentRestDeps = {
    ...buildMcpTurnHooks(turnRunner),
    ...chief.mcp,
    ...sharedRuntimeDeps,
    ...growth.mcpDeps,
    automationStore,
    connectorManager,
    requestLocalApproval,
    browserStore,
    browserBridge,
    sessionContextService
  }
  registerChiefActionRoutes(app, agentRestDeps)
  registerAgentRestRoutes(app, agentRestDeps)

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
  void ensureCowooCliLauncher(paths).catch(() => {})
  chief.recoverDispatches()
  turnRunner.resumeConversation()
  chief.start()
  automationScheduler.start()

  connectorManager.start()
  chief.deliver()

  return {
    host,
    port: address.port,
    token,
    paths,
    broadcast,
    async close(): Promise<void> {
      const repliesStopped = chief.stopDelivery()
      connectorManager?.dispose()
      chief.stop()
      engineQuotaService.stop()
      modelCatalogSync.service.stop()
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
      await Promise.all([turnsStopped, sessionsStopped, enginesStopped, repliesStopped])
      await artifactService.closeAll()
      database.close()
      removeDaemonRuntimeFileIfOwned(paths.daemonRuntimeFile, process.pid)
    }
  }
}
