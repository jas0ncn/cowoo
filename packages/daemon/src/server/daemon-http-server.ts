import { timingSafeEqual } from 'node:crypto'
import { serve } from '@hono/node-server'
import { diagnosticErrorCode, type DaemonWsEvent } from '@cowoo/shared'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { HTTPException } from 'hono/http-exception'
import { routePath } from 'hono/route'
import type { AddressInfo } from 'node:net'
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
import { attachDaemonWebSocketUpgrade } from './daemon-ws-upgrade.js'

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

function tokensEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a)
  const bufB = Buffer.from(b)
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB)
}

export async function startDaemonServer(options: DaemonServerOptions = {}): Promise<RunningDaemon> {
  const host = '127.0.0.1'
  const token = options.token ?? generateDaemonToken()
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

  const broadcast = (event: DaemonWsEvent): void => {
    if (options.log) {
      const diagnostic = describeOperationalEvent(event)
      if (diagnostic) options.log(diagnostic)
    }
    const payload = JSON.stringify(event)
    for (const client of clients) {
      if (client.readyState === client.OPEN) {
        client.send(payload)
      }
    }
    connectorManager?.handleDaemonEvent(event)
    if (event.kind === 'thread_updated' && !event.thread.directAgentId) {
      void connectorManager?.onThreadRenamed(event.thread.id, event.thread.title)
    }
  }

  const browserBridge = new BrowserCommandBridge(broadcast, options.log)
  const automationScheduler = new AutomationScheduler({
    store: automationStore,
    memoryStore,
    paths,
    engineSettingsStore,
    acquireEngineUse: engineOperations.acquire,
    resolveNodeExecutable: engineInstaller.resolveNodeExecutable,
    log: options.log,
    broadcast
  })
  automationScheduler.start()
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
  const turnRunner = new ThreadTurnRunner({
    db: database.db,
    paths,
    repository,
    memoryStore,
    engineSettingsStore,
    acquireEngineUse: engineOperations.acquire,
    resolveNodeExecutable: engineInstaller.resolveNodeExecutable,
    engineQuotaService,
    browserStore,
    sessionContextService,
    onNativeSessionRecorded: (nativeSessionId) => {
      sessionIndexService.recordOwnedNativeSession(nativeSessionId)
    },
    getDaemonUrl: () => `http://${host}:${boundPort}`,
    daemonToken: token,
    turnMcpCredentials,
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
  app.onError((error, c) => {
    if (error instanceof HTTPException) {
      const response = error.getResponse()
      return c.newResponse(response.body, response)
    }
    return c.text('Internal Server Error', 500)
  })

  // Allow local Electron renderer (file:// -> "null" origin) and Vite dev server on loopback only.
  app.use(
    '*',
    cors({
      origin: (origin) => {
        if (origin === 'null' || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
          return origin
        }
        return ''
      },
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Authorization', 'Content-Type']
    })
  )

  app.use('*', async (c, next) => {
    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204)
    }
    const authHeader = c.req.header('authorization')
    const provided = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : ''
    if (
      !provided ||
      (!tokensEqual(provided, token) &&
        !(await turnMcpCredentials.authorize(provided, c.req.raw, c.req.path)))
    ) {
      return c.json({ error: 'Unauthorized' }, 401)
    }
    await next()
    if (c.res.status >= 500) {
      options.log?.({
        event: 'request_failed',
        status: c.res.status,
        route: routePath(c),
        code: diagnosticErrorCode(c.error)
      })
    }
  })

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
    database.db
  )
  registerWorkspaceRoutes(app, {
    db: database.db,
    repository,
    memoryStore,
    turnRunner,
    connectorManager,
    broadcast,
    selectManagerEngine: async () =>
      (await getEngineProbes()).find(
        ({ engine, available }) => available && engineSettingsStore.get(engine).enabled
      )?.engine ?? 'claude'
  })
  registerThreadRoutes(app, {
    paths,
    db: database.db,
    repository,
    turnRunner,
    connectorManager,
    sessionContextService,
    log: options.log,
    broadcast
  })
  registerGitRoutes(app, { repository, db: database.db })
  registerSessionRoutes(app, {
    repository,
    indexService: sessionIndexService,
    liveWatcher: sessionLiveWatcher,
    settingsStore: externalSessionSettingsStore
  })
  registerMcpRoutes(app, {
    getActiveTurnTrigger: (caller) =>
      turnRunner.getActiveTurnTrigger(caller.threadId, caller.agentId, caller.sourceMessageId),
    listWorkingAgents: (caller) => turnRunner.listWorkingAgents(caller.threadId, caller.agentId),
    canUseTurnConversation: (caller) =>
      turnRunner.canUseTurnConversation(caller.threadId, caller.agentId, caller.sourceMessageId),
    onPublicDeliveriesCommitted: (threadId) => {
      setImmediate(() => turnRunner.dispatchPublishedMessages(threadId))
    },
    db: database.db,
    paths,
    repository,
    memoryStore,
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
  turnRunner.resumeConversation()
  writeDaemonRuntimeFile(paths.daemonRuntimeFile, {
    pid: process.pid,
    host,
    port: address.port,
    token,
    startedAt: Date.now()
  })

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
      const turnsStopped = Promise.all([automationScheduler.stop(), turnRunner.stop()])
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
      database.close()
      removeDaemonRuntimeFileIfOwned(paths.daemonRuntimeFile, process.pid)
    }
  }
}
