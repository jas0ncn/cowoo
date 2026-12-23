import { WeixinHttpClient, encryptWeixinMedia } from '@cowoo/connector'
import {
  startMockIlinkServer,
  type MockIlinkServer
} from '../../../../connector/src/providers/weixin/__fixtures__/mock-ilink-server.js'
import { Hono } from 'hono'
import { TurnMcpCredentials } from '../../mcp/turn-mcp-credentials.js'
import { configureDaemonMiddleware } from '../../server/daemon-route-helpers.js'
import { setupCliPolicyAndContext } from '../../server/daemon-cli-context-routes.js'
import { registerWeixinConnectorRoutes } from '../../server/daemon-weixin-routes.js'
import type {
  DaemonWsEvent,
  HandoffEvent,
  Message,
  PendingApprovalInteraction,
  PendingAskUserInteraction,
  PendingInteraction
} from '@cowoo/shared'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../../agents/agent-memory-store.js'
import { CowooDatabase } from '../../db/cowoo-database.js'
import { migrateWeixinConnector } from '../../db/migrate-weixin-connector.js'
import { ProjectRepository } from '../../db/project-repository.js'
import { resolveCowooPaths } from '../../paths/cowoo-paths.js'
import { EngineSettingsStore } from '../../settings/engine-settings-store.js'
import { ConnectorSecretStore } from '../connector-secret-store.js'
import { WEIXIN_STALE_TOKEN_PAUSE_MS, WeixinConnectorManager } from './weixin-connector-manager.js'

async function waitFor(predicate: () => boolean, timeoutMs = 4_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('Timed out waiting for condition')
}

interface TestHarness {
  readonly dir: string
  readonly database: CowooDatabase
  readonly repository: ProjectRepository
  readonly mock: MockIlinkServer
  readonly secretStore: ConnectorSecretStore
  readonly events: DaemonWsEvent[]
  readonly sentUserMessages: Array<Record<string, unknown>>
  readonly abortedThreads: string[]
  readonly respondedInteractions: Array<{ requestId: string; response: unknown }>
  readonly approvedHandoffs: string[]
  readonly cancelledHandoffs: string[]
  pendingInteractions: PendingInteraction[]
  pendingHandoffs: HandoffEvent[]
  hasActiveTurn: boolean
  manager: WeixinConnectorManager
  createManager(
    nowFn?: () => number,
    options?: { readonly staleTokenPauseMs?: number }
  ): WeixinConnectorManager
  cleanup(): Promise<void>
}

async function createHarness(
  nowFn?: () => number,
  options?: { readonly staleTokenPauseMs?: number }
): Promise<TestHarness> {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-weixin-daemon-test-'))
  const paths = resolveCowooPaths(dir)
  const database = new CowooDatabase(paths.dbFile)
  const memoryStore = new AgentMemoryStore(paths)
  const engineSettingsStore = new EngineSettingsStore(paths)
  const repository = new ProjectRepository(database.db, paths, memoryStore, engineSettingsStore)
  const secretStore = ConnectorSecretStore.forCowooHome(paths.rootDir, true)
  const mock = await startMockIlinkServer({ pollHoldMs: 100 })

  const events: DaemonWsEvent[] = []
  const sentUserMessages: Array<Record<string, unknown>> = []
  const abortedThreads: string[] = []
  const respondedInteractions: Array<{ requestId: string; response: unknown }> = []
  const approvedHandoffs: string[] = []
  const cancelledHandoffs: string[] = []

  const harness: TestHarness = {
    dir,
    database,
    repository,
    mock,
    secretStore,
    events,
    sentUserMessages,
    abortedThreads,
    respondedInteractions,
    approvedHandoffs,
    cancelledHandoffs,
    pendingInteractions: [],
    pendingHandoffs: [],
    hasActiveTurn: false,
    manager: null as unknown as WeixinConnectorManager,
    createManager(
      customNow?: () => number,
      customOptions?: { readonly staleTokenPauseMs?: number }
    ) {
      const client = new WeixinHttpClient({ baseUrl: mock.baseUrl })
      return new WeixinConnectorManager({
        db: database.db,
        paths,
        repository,
        secretStore,
        client,
        broadcast: (ev) => events.push(ev),
        now: customNow ?? nowFn,
        staleTokenPauseMs: customOptions?.staleTokenPauseMs ?? options?.staleTokenPauseMs,
        turnRunner: {
          sendUserMessage: (input) => {
            sentUserMessages.push(input as unknown as Record<string, unknown>)
            return { userMessage: null, agentMessage: null, agentMessages: [], queuedItems: [] }
          },
          abortThread: (threadId) => {
            abortedThreads.push(threadId)
            return harness.hasActiveTurn
          },
          hasActiveTurnsInThread: () => harness.hasActiveTurn,
          listThreadInteractions: (threadId) =>
            harness.pendingInteractions.filter((i) => i.threadId === threadId),
          listThreadHandoffs: (threadId) =>
            harness.pendingHandoffs.filter((h) => h.threadId === threadId),
          respondToInteraction: async (requestId, response) => {
            respondedInteractions.push({ requestId, response })
            harness.pendingInteractions = harness.pendingInteractions.filter(
              (i) => i.requestId !== requestId
            )
            return true
          },
          approveHandoff: (id) => {
            approvedHandoffs.push(id)
            harness.pendingHandoffs = harness.pendingHandoffs.filter((h) => h.id !== id)
            return null
          },
          cancelHandoff: (id) => {
            cancelledHandoffs.push(id)
            harness.pendingHandoffs = harness.pendingHandoffs.filter((h) => h.id !== id)
            return null
          }
        }
      })
    },
    async cleanup() {
      await harness.manager.dispose()
      await mock.close()
      database.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }

  // Override env so poller & cdnBaseUrl point to local mock server.
  vi.stubEnv('COWOO_WEIXIN_BASE_URL', mock.baseUrl)
  vi.stubEnv('COWOO_WEIXIN_CDN_BASE_URL', mock.cdnBaseUrl)
  vi.stubEnv('COWOO_WEIXIN_POLL_TIMEOUT_MS', '1000')
  vi.stubEnv('COWOO_WEIXIN_RETRY_DELAY_MS', '30')

  harness.manager = harness.createManager()
  return harness
}

async function connectViaQr(harness: TestHarness, ownerUserId = 'owner_mock@im.wechat') {
  const session = await harness.manager.startQrSession()
  expect(session.sessionId).toBeTruthy()
  harness.mock.pushQrTransition({
    status: 'confirmed',
    bot_token: 'super-secret-bot-token-9999',
    ilink_bot_id: 'mock_bot_001@im.bot',
    ilink_user_id: ownerUserId,
    baseurl: harness.mock.baseUrl
  })
  await waitFor(() => harness.manager.getOverview().status === 'connected')
}

function getLastOutboundText(mock: MockIlinkServer): string {
  const last = mock.outbound[mock.outbound.length - 1]
  const msg = last?.body?.['msg'] as
    | { item_list?: Array<{ text_item?: { text?: string } }> }
    | undefined
  return msg?.item_list?.[0]?.text_item?.text ?? ''
}

describe('WeixinConnectorManager daemon integration', () => {
  let activeHarness: TestHarness | null = null

  afterEach(async () => {
    vi.unstubAllEnvs()
    if (activeHarness) {
      await activeHarness.cleanup()
      activeHarness = null
    }
  })

  it('applies migration v52 idempotently, encrypts bot_token, and enforces Fail-Closed owner check', async () => {
    activeHarness = await createHarness()
    // Re-running migration must be idempotent.
    migrateWeixinConnector(activeHarness.database.db)
    const v52 = activeHarness.database.db
      .prepare('SELECT version FROM schema_migrations WHERE version = 52')
      .get() as { version: number } | undefined
    expect(v52?.version).toBe(52)

    const { project } = activeHarness.repository.createProjectWithManager({
      name: 'cowoo',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })

    await connectViaQr(activeHarness, 'owner_1@im.wechat')
    await activeHarness.manager.updateSettings({ defaultProjectId: project.id })

    // Sanitized DTO must never expose plaintext token or ciphertext.
    const overview = activeHarness.manager.getOverview()
    expect(overview.ilinkBotId).toBe('mock_bot_001@im.bot')
    expect(overview.ownerUserId).toBe('owner_1@im.wechat')
    expect(overview.tokenHint).toBe('••••9999')
    expect(JSON.stringify(overview)).not.toContain('super-secret-bot-token-9999')

    // Non-owner message must be dropped silently (0 turns, 0 outbound replies).
    activeHarness.mock.pushInboundMessage(
      JSON.stringify({
        message_id: '90071992547410001',
        from_user_id: 'intruder@im.wechat',
        context_token: 'ctx-intruder',
        item_list: [{ type: 1, text_item: { text: 'steal secrets' } }]
      })
    )
    await new Promise((r) => setTimeout(r, 150))
    expect(activeHarness.sentUserMessages).toHaveLength(0)
    expect(activeHarness.mock.outbound).toHaveLength(0)

    // Owner message routes directly to default project's Direct Chat.
    activeHarness.mock.pushInboundMessage(
      JSON.stringify({
        message_id: '90071992547410002',
        from_user_id: 'owner_1@im.wechat',
        context_token: 'ctx-owner-1',
        item_list: [{ type: 1, text_item: { text: 'hello lead' } }]
      })
    )
    await waitFor(() => activeHarness!.sentUserMessages.length === 1)
    expect(activeHarness.sentUserMessages[0]?.['content']).toBe('hello lead')
    expect(activeHarness.sentUserMessages[0]?.['origin']).toEqual({
      provider: 'weixin',
      externalMessageId: '90071992547410002',
      externalChatId: 'owner_1@im.wechat',
      senderTrustTier: 'owner'
    })

    // Duplicate message_id is ignored via connector_inbound_dedup.
    activeHarness.mock.pushInboundMessage(
      JSON.stringify({
        message_id: '90071992547410002',
        from_user_id: 'owner_1@im.wechat',
        context_token: 'ctx-owner-1',
        item_list: [{ type: 1, text_item: { text: 'hello lead' } }]
      })
    )
    await new Promise((r) => setTimeout(r, 150))
    expect(activeHarness.sentUserMessages).toHaveLength(1)
  })

  it('guides user with numbered projects when unset and executes all 10 slash commands & @Agent', async () => {
    activeHarness = await createHarness()
    const { project: p1 } = activeHarness.repository.createProjectWithManager({
      name: 'cowoo',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    const beAgent = activeHarness.repository.createAgent({
      scope: 'project',
      projectId: p1.id,
      name: 'Backend Dev',
      scopeSummary: 'Owns API',
      identity: 'Backend specialist',
      engine: 'claude',
      model: 'claude-sonnet-4-5'
    })
    activeHarness.repository.createProjectWithManager({
      name: 'shop-fe',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })

    await connectViaQr(activeHarness)

    const sendFromOwner = (id: string, text: string) =>
      activeHarness!.mock.pushInboundMessage(
        JSON.stringify({
          message_id: id,
          from_user_id: 'owner_mock@im.wechat',
          context_token: `ctx-${id}`,
          item_list: [{ type: 1, text_item: { text } }]
        })
      )

    // No default project -> numbered guidance without starting an LLM turn
    sendFromOwner('101', 'fix the bug')
    await waitFor(() => activeHarness!.mock.outbound.length === 1)
    expect(getLastOutboundText(activeHarness.mock)).toContain('cowoo')
    expect(getLastOutboundText(activeHarness.mock)).toContain('shop-fe')
    expect(getLastOutboundText(activeHarness.mock)).toContain('/use 1')
    expect(activeHarness.sentUserMessages).toHaveLength(0)

    // /projects
    sendFromOwner('102', '/projects')
    await waitFor(() => activeHarness!.mock.outbound.length === 2)
    expect(getLastOutboundText(activeHarness.mock)).toContain('shop-fe')

    // /use cowoo (by name)
    sendFromOwner('103', '/use cowoo')
    await waitFor(() => activeHarness!.mock.outbound.length === 3)
    expect(getLastOutboundText(activeHarness.mock)).toContain('Switched to project cowoo')

    // /new Investigate timeout
    sendFromOwner('104', '/new Investigate timeout')
    await waitFor(() => activeHarness!.mock.outbound.length === 4)
    expect(getLastOutboundText(activeHarness.mock)).toContain(
      'Created thread "Investigate timeout"'
    )

    // /threads & /threads 0 & /thread 1
    sendFromOwner('105', '/threads')
    await waitFor(() => activeHarness!.mock.outbound.length === 5)
    expect(getLastOutboundText(activeHarness.mock)).toContain('0. Direct Chat')
    expect(getLastOutboundText(activeHarness.mock)).toContain('1. Investigate timeout [current]')

    sendFromOwner('106', '/threads 0')
    await waitFor(() => activeHarness!.mock.outbound.length === 6)
    expect(getLastOutboundText(activeHarness.mock)).toContain('Switched to Direct Chat')

    sendFromOwner('107', '/thread 1')
    await waitFor(() => activeHarness!.mock.outbound.length === 7)
    expect(getLastOutboundText(activeHarness.mock)).toContain(
      'Switched to thread "Investigate timeout"'
    )

    // /agents
    sendFromOwner('108', '/agents')
    await waitFor(() => activeHarness!.mock.outbound.length === 8)
    expect(getLastOutboundText(activeHarness.mock)).toContain('@Lead')
    expect(getLastOutboundText(activeHarness.mock)).toContain('@Backend Dev')

    // /status & /stop & /help
    activeHarness.hasActiveTurn = true
    sendFromOwner('109', '/status')
    await waitFor(() => activeHarness!.mock.outbound.length === 9)
    expect(getLastOutboundText(activeHarness.mock)).toContain('Turn: running')

    sendFromOwner('110', '/stop')
    await waitFor(() => activeHarness!.mock.outbound.length === 10)
    expect(getLastOutboundText(activeHarness.mock)).toContain('Stopped active turn.')
    expect(activeHarness.abortedThreads).toHaveLength(1)

    sendFromOwner('111', '/help')
    await waitFor(() => activeHarness!.mock.outbound.length === 11)
    expect(getLastOutboundText(activeHarness.mock)).toContain('/projects')
    expect(activeHarness.sentUserMessages).toHaveLength(0)

    // @Backend Dev <msg> (longest-prefix match with spaces in name)
    sendFromOwner('112', '@Backend Dev check refresh lock')
    await waitFor(() => activeHarness!.sentUserMessages.length === 1)
    expect(activeHarness.sentUserMessages[0]?.['targetAgentId']).toBe(beAgent.id)
    expect(activeHarness.sentUserMessages[0]?.['content']).toBe('check refresh lock')

    // Persist cursor & context_token across manager restart
    await activeHarness.manager.dispose()
    activeHarness.manager = activeHarness.createManager()
    const reloadedAccount = activeHarness.manager.weixinRepo.getAccount()
    const reloadedSession = activeHarness.manager.weixinRepo.getOwnerSession()
    expect(reloadedAccount?.getUpdatesBuf).toBeTruthy()
    expect(reloadedSession?.contextToken).toBe('ctx-112')
    expect(reloadedSession?.activeAgentId).toBe(beAgent.id)
  })

  it('handles approval, handoff guard, sequential AskUser, and isSecret desktop-only guard', async () => {
    activeHarness = await createHarness()
    const { project, manager: leadAgent } = activeHarness.repository.createProjectWithManager({
      name: 'cowoo',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    const directThread = activeHarness.repository.getOrCreateDirectThread(project.id, leadAgent.id)!
    await connectViaQr(activeHarness)
    await activeHarness.manager.updateSettings({ defaultProjectId: project.id })

    // Prime context_token + active pointer
    activeHarness.manager.weixinRepo.updateSessionContextFromInbound(
      'mock_bot_001@im.bot',
      'owner_mock@im.wechat',
      'ctx-int'
    )
    activeHarness.manager.weixinRepo.updateSessionPointer(
      'mock_bot_001@im.bot',
      'owner_mock@im.wechat',
      {
        activeProjectId: project.id,
        activeThreadId: directThread.id,
        activeAgentId: leadAgent.id
      }
    )

    // 1. Permission approval prompt omits raw RPC action & accepts /allow-session
    const approval: PendingApprovalInteraction = {
      kind: 'approval',
      requestId: 'req-app-1',
      threadId: directThread.id,
      messageId: 'm-1',
      agentId: leadAgent.id,
      title: 'Run shell command: pnpm test',
      action: 'item/commandExecution/requestApproval',
      options: [
        { id: 'o1', label: 'Allow', kind: 'allow_once' },
        { id: 'o2', label: 'Allow session', kind: 'allow_session' },
        { id: 'o3', label: 'Deny', kind: 'deny' }
      ],
      createdAt: Date.now()
    }
    activeHarness.pendingInteractions = [approval]
    activeHarness.manager.handleDaemonEvent({
      kind: 'interaction_requested',
      interaction: approval
    })
    await waitFor(() => activeHarness!.mock.outbound.length === 1)
    expect(getLastOutboundText(activeHarness.mock)).toContain('[Permission Required')
    expect(getLastOutboundText(activeHarness.mock)).toContain('Run shell command: pnpm test')
    expect(getLastOutboundText(activeHarness.mock)).not.toContain(
      'item/commandExecution/requestApproval'
    )
    expect(getLastOutboundText(activeHarness.mock)).toContain('/allow-session')

    activeHarness.mock.pushInboundMessage(
      JSON.stringify({
        message_id: '201',
        from_user_id: 'owner_mock@im.wechat',
        context_token: 'ctx-201',
        item_list: [{ type: 1, text_item: { text: '/allow-session' } }]
      })
    )
    await waitFor(() => activeHarness!.respondedInteractions.length === 1)
    expect(activeHarness.respondedInteractions[0]).toEqual({
      requestId: 'req-app-1',
      response: { kind: 'approval', decision: 'allow_session' }
    })

    // 2. Sequential AskUser with Q1 options + Q2 isSecret desktop-only guard
    const askUser: PendingAskUserInteraction = {
      kind: 'ask_user',
      requestId: 'req-ask-1',
      threadId: directThread.id,
      messageId: 'm-2',
      agentId: leadAgent.id,
      questions: [
        {
          id: 'q1',
          header: 'DB',
          question: 'Which DB?',
          options: [{ label: 'SQLite' }, { label: 'Postgres' }],
          multiSelect: false,
          allowOther: true,
          isSecret: false
        },
        {
          id: 'q2',
          header: 'API Key',
          question: 'Enter secret key',
          options: [],
          multiSelect: false,
          allowOther: true,
          isSecret: true
        }
      ],
      createdAt: Date.now()
    }
    activeHarness.pendingInteractions = [askUser]
    activeHarness.manager.handleDaemonEvent({ kind: 'interaction_requested', interaction: askUser })
    await waitFor(() => activeHarness!.mock.outbound.length === 3)
    expect(getLastOutboundText(activeHarness.mock)).toContain('[Question 1/2')

    // Answer Q1 -> sends Q2 secret desktop-only guard
    activeHarness.mock.pushInboundMessage(
      JSON.stringify({
        message_id: '202',
        from_user_id: 'owner_mock@im.wechat',
        context_token: 'ctx-202',
        item_list: [{ type: 1, text_item: { text: '1' } }]
      })
    )
    await waitFor(() => activeHarness!.mock.outbound.length === 4)
    expect(getLastOutboundText(activeHarness.mock)).toContain('[Sensitive Input Required]')

    // Attempting to send secret text in WeChat must be blocked, NOT submitted
    activeHarness.mock.pushInboundMessage(
      JSON.stringify({
        message_id: '203',
        from_user_id: 'owner_mock@im.wechat',
        context_token: 'ctx-203',
        item_list: [{ type: 1, text_item: { text: 'sk-super-secret' } }]
      })
    )
    await waitFor(() => activeHarness!.mock.outbound.length === 5)
    expect(getLastOutboundText(activeHarness.mock)).toContain('[Sensitive Input Required]')
    expect(activeHarness.respondedInteractions).toHaveLength(1)

    // /dismiss cancels cleanly
    activeHarness.mock.pushInboundMessage(
      JSON.stringify({
        message_id: '204',
        from_user_id: 'owner_mock@im.wechat',
        context_token: 'ctx-204',
        item_list: [{ type: 1, text_item: { text: '/dismiss' } }]
      })
    )
    await waitFor(() => activeHarness!.respondedInteractions.length === 2)
    expect(activeHarness.respondedInteractions[1]).toEqual({
      requestId: 'req-ask-1',
      response: { kind: 'ask_user', cancelled: true, answers: {} }
    })
  })

  it('mirrors Desktop turns with [From Desktop], sends typing, enforces cap 8, ret=-2 circuit breaker, and -14 1h pause', async () => {
    let fakeNow = 1_700_000_000_000
    activeHarness = await createHarness(() => fakeNow)
    const { project, manager: leadAgent } = activeHarness.repository.createProjectWithManager({
      name: 'cowoo',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    const directThread = activeHarness.repository.getOrCreateDirectThread(project.id, leadAgent.id)!
    await connectViaQr(activeHarness)

    activeHarness.manager.weixinRepo.updateSessionContextFromInbound(
      'mock_bot_001@im.bot',
      'owner_mock@im.wechat',
      'ctx-mirror',
      fakeNow
    )
    activeHarness.manager.weixinRepo.updateSessionPointer(
      'mock_bot_001@im.bot',
      'owner_mock@im.wechat',
      {
        activeProjectId: project.id,
        activeThreadId: directThread.id,
        activeAgentId: leadAgent.id
      },
      fakeNow
    )

    // Simulate Desktop user prompt with structured mention tag -> streaming agent -> done agent
    const userMsg: Message = {
      id: 'u-dt-1',
      threadId: directThread.id,
      senderType: 'user',
      content: '<mention>@Lead</mention> @Lead Summarize PR #42',
      status: 'done',
      createdAt: fakeNow
    }
    const agentStreaming: Message = {
      id: 'a-dt-1',
      threadId: directThread.id,
      senderType: 'agent',
      senderAgentId: leadAgent.id,
      content: '',
      status: 'streaming',
      createdAt: fakeNow
    }
    const agentDone: Message = {
      ...agentStreaming,
      content: '##### Summary\n*中文斜体* 全部通过。',
      status: 'done'
    }

    activeHarness.manager.handleDaemonEvent({ kind: 'message_created', message: userMsg })
    activeHarness.manager.handleDaemonEvent({ kind: 'message_created', message: agentStreaming })
    await waitFor(() => activeHarness!.mock.typing.some((t) => t.status === 1))

    activeHarness.manager.handleDaemonEvent({ kind: 'message_updated', message: agentDone })
    await waitFor(() => activeHarness!.mock.outbound.length === 1)
    await waitFor(() => activeHarness!.mock.typing.some((t) => t.status === 2))

    const mirrored = getLastOutboundText(activeHarness.mock)
    expect(mirrored).toContain('[From Desktop] @Lead Summarize PR #42')
    expect(mirrored).not.toContain('<mention>')
    expect(mirrored).not.toContain('@Lead @Lead')
    expect(mirrored).toContain('中文斜体 全部通过。')
    expect(mirrored).not.toContain('##### Summary')

    // Soft cap 8: send 7 more -> total 8; 9th is suppressed without hitting network!
    for (let i = 0; i < 7; i += 1) {
      expect(await activeHarness.manager.outbound.sendDirectReply(`msg-${i}`)).toBe(true)
    }
    expect(activeHarness.mock.outbound).toHaveLength(8)
    expect(await activeHarness.manager.outbound.sendDirectReply('msg-over-quota')).toBe(false)
    expect(activeHarness.mock.outbound).toHaveLength(8)

    // Reset quota via inbound, then trigger ret=-2 -> sets contextWindowExpired with ZERO retry
    activeHarness.manager.weixinRepo.updateSessionContextFromInbound(
      'mock_bot_001@im.bot',
      'owner_mock@im.wechat',
      'ctx-expired',
      fakeNow
    )
    activeHarness.mock.setForcedError({ endpoint: 'sendmessage', ret: -2, errmsg: 'expired' })
    const sentAfterRet2 = await activeHarness.manager.outbound.sendDirectReply('will fail ret=-2')
    expect(sentAfterRet2).toBe(false)
    expect(activeHarness.manager.getOverview().contextWindowExpired).toBe(true)
    const sendAttemptsBefore = activeHarness.mock.requests.filter((r) =>
      r.url.includes('/sendmessage')
    ).length
    // Subsequent send must be blocked locally without calling /sendmessage again.
    expect(await activeHarness.manager.outbound.sendDirectReply('blocked locally')).toBe(false)
    const sendAttemptsAfter = activeHarness.mock.requests.filter((r) =>
      r.url.includes('/sendmessage')
    ).length
    expect(sendAttemptsAfter).toBe(sendAttemptsBefore)

    // Trigger -14 stale token -> enters 1-hour paused_reauth immediately
    activeHarness.mock.setForcedError({ endpoint: 'getupdates', errcode: -14, errmsg: 'stale' })
    await waitFor(() => activeHarness!.manager.getOverview().status === 'paused_reauth')
    const pausedOverview = activeHarness.manager.getOverview()
    expect(pausedOverview.pausedUntil).toBe(fakeNow + WEIXIN_STALE_TOKEN_PAUSE_MS)
  })

  it('decrypts inbound AES-128-ECB image & file into 0600 attachments and handles voice transcription', async () => {
    activeHarness = await createHarness()
    const { project } = activeHarness.repository.createProjectWithManager({
      name: 'cowoo',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    await connectViaQr(activeHarness)
    await activeHarness.manager.updateSettings({ defaultProjectId: project.id })

    // 1x1 PNG bytes
    const pngBytes = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex'
    )
    const imgKey = randomBytes(16)
    activeHarness.mock.registerCdnAsset('img_enc_1', encryptWeixinMedia(pngBytes, imgKey))

    const fileBytes = Buffer.from('hello from wechat file', 'utf8')
    const fileKey = randomBytes(16)
    activeHarness.mock.registerCdnAsset('file_enc_1', encryptWeixinMedia(fileBytes, fileKey))

    activeHarness.mock.pushInboundMessage(
      JSON.stringify({
        message_id: '301',
        from_user_id: 'owner_mock@im.wechat',
        context_token: 'ctx-media',
        item_list: [
          { type: 1, text_item: { text: 'Inspect these' } },
          {
            type: 2,
            image_item: {
              aeskey: imgKey.toString('hex'),
              media: { encrypt_query_param: 'img_enc_1' }
            }
          },
          {
            type: 4,
            file_item: {
              file_name: 'report.txt',
              len: String(fileBytes.byteLength),
              media: {
                encrypt_query_param: 'file_enc_1',
                aes_key: Buffer.from(fileKey.toString('hex'), 'utf8').toString('base64')
              }
            }
          }
        ]
      })
    )

    await waitFor(() => activeHarness!.sentUserMessages.length === 1)
    const sent = activeHarness.sentUserMessages[0]!
    const attachments = sent['attachments'] as Array<{
      id: string
      kind: string
      name: string
      size: number
    }>
    expect(attachments).toHaveLength(2)
    expect(attachments[0]?.kind).toBe('image')
    expect(attachments[1]?.kind).toBe('file')
    expect(attachments[1]?.name).toBe('report.txt')

    const threadId = String(sent['threadId'])
    const savedFilePath = join(
      activeHarness.dir,
      'threads',
      threadId,
      'attachments',
      attachments[1]!.id
    )
    expect(readFileSync(savedFilePath, 'utf8')).toBe('hello from wechat file')
    expect(statSync(savedFilePath).mode & 0o777).toBe(0o600)

    // Attachment-only message sends empty content (no hardcoded English placeholder)
    const imgKey2 = randomBytes(16)
    activeHarness.mock.registerCdnAsset('img_enc_only', encryptWeixinMedia(pngBytes, imgKey2))
    activeHarness.mock.pushInboundMessage(
      JSON.stringify({
        message_id: '301b',
        from_user_id: 'owner_mock@im.wechat',
        context_token: 'ctx-media-only',
        item_list: [
          {
            type: 2,
            image_item: {
              aeskey: imgKey2.toString('hex'),
              media: { encrypt_query_param: 'img_enc_only' }
            }
          }
        ]
      })
    )
    await waitFor(() => activeHarness!.sentUserMessages.length === 2)
    expect(activeHarness.sentUserMessages[1]?.['content']).toBe('')
    expect(activeHarness.sentUserMessages[1]?.['attachments']).toHaveLength(1)

    // Transcribed voice routes as text; untranscribed voice receives polite fallback.
    activeHarness.mock.pushInboundMessage(
      JSON.stringify({
        message_id: '302',
        from_user_id: 'owner_mock@im.wechat',
        context_token: 'ctx-voice-ok',
        item_list: [{ type: 3, voice_item: { text: 'run unit tests' } }]
      })
    )
    await waitFor(() => activeHarness!.sentUserMessages.length === 3)
    expect(activeHarness.sentUserMessages[2]?.['content']).toBe('run unit tests')

    activeHarness.mock.pushInboundMessage(
      JSON.stringify({
        message_id: '303',
        from_user_id: 'owner_mock@im.wechat',
        context_token: 'ctx-voice-empty',
        item_list: [{ type: 3, voice_item: { text: '' } }]
      })
    )
    await waitFor(() => activeHarness!.mock.outbound.length >= 1)
    expect(getLastOutboundText(activeHarness.mock)).toContain(
      'Voice messages without WeChat transcription'
    )
  })

  it('denies agent_turn principals with 403 on /api/connectors/weixin/* while allowing daemon token', async () => {
    activeHarness = await createHarness()
    const daemonToken = 'daemon-root-token-1234567890'
    const turnCreds = new TurnMcpCredentials()
    const controller = new AbortController()
    const turnToken = turnCreds.issue(
      {
        projectId: 'p1',
        threadId: 't1',
        agentId: 'a1',
        sourceMessageId: 'msg-1'
      },
      false,
      controller.signal
    )

    const app = new Hono()
    configureDaemonMiddleware(app, daemonToken, turnCreds)
    setupCliPolicyAndContext(app, { db: activeHarness.database.db })
    registerWeixinConnectorRoutes(app, activeHarness.manager)

    const agentRes = await app.request('http://127.0.0.1/api/connectors/weixin', {
      headers: { Authorization: `Bearer ${turnToken}` }
    })
    expect(agentRes.status).toBe(403)

    const desktopRes = await app.request('http://127.0.0.1/api/connectors/weixin', {
      headers: { Authorization: `Bearer ${daemonToken}` }
    })
    expect(desktopRes.status).toBe(200)
    const body = (await desktopRes.json()) as { overview: { provider: string; status: string } }
    expect(body.overview.provider).toBe('weixin')
    expect(body.overview.status).toBe('disconnected')
  })

  it('clears expired paused_reauth on re-enable, broadcasts -14 without deadlock, and tags owner trust tier', async () => {
    let fakeNow = Date.now()
    activeHarness = await createHarness(() => fakeNow)
    const { project } = activeHarness.repository.createProjectWithManager({
      name: 'cowoo',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    await connectViaQr(activeHarness)
    await activeHarness.manager.updateSettings({ defaultProjectId: project.id })

    // Trigger -14 stale token -> broadcasts paused_reauth without deadlocking
    activeHarness.mock.setForcedError({ endpoint: 'getupdates', errcode: -14, errmsg: 'stale' })
    await waitFor(
      () =>
        activeHarness!.events.some(
          (e) => e.kind === 'weixin_connector_updated' && e.overview.status === 'paused_reauth'
        ),
      3_000
    )
    activeHarness.mock.setForcedError(null)

    // Advance past 1h cooldown and re-enable -> clears paused_reauth and delivers inbound messages
    fakeNow += WEIXIN_STALE_TOKEN_PAUSE_MS + 1_000
    await activeHarness.manager.updateSettings({ enabled: true })
    await waitFor(() => activeHarness!.manager.getOverview().status === 'connected')

    activeHarness.mock.pushInboundMessage(
      JSON.stringify({
        message_id: 'msg-after-cooldown',
        from_user_id: 'owner_mock@im.wechat',
        context_token: 'ctx-after',
        item_list: [{ type: 1, text_item: { text: 'back online' } }]
      })
    )
    await waitFor(() => activeHarness!.sentUserMessages.some((m) => m.content === 'back online'))
    const delivered = activeHarness.sentUserMessages.find((m) => m.content === 'back online')
    expect((delivered?.origin as { senderTrustTier?: string } | undefined)?.senderTrustTier).toBe(
      'owner'
    )

    // Outbound -14 stops the active poller (no further getupdates polls) and restart after cooldown recovers automatically.
    activeHarness.mock.setForcedError({ endpoint: 'sendmessage', errcode: -14, errmsg: 'stale' })
    expect(await activeHarness.manager.outbound.sendDirectReply('trigger outbound -14')).toBe(false)
    expect(activeHarness.manager.getOverview().status).toBe('paused_reauth')
    await new Promise((r) => setTimeout(r, 50))
    const pollsBefore = activeHarness.mock.requests.filter((r) =>
      r.url.includes('/getupdates')
    ).length
    await new Promise((r) => setTimeout(r, 250))
    const pollsAfter = activeHarness.mock.requests.filter((r) =>
      r.url.includes('/getupdates')
    ).length
    expect(pollsAfter).toBe(pollsBefore)

    // Simulate daemon restart after 1h cooldown -> start() clears paused_reauth automatically.
    activeHarness.mock.setForcedError(null)
    fakeNow += WEIXIN_STALE_TOKEN_PAUSE_MS + 1_000
    await activeHarness.manager.dispose()
    activeHarness.manager = activeHarness.createManager(() => fakeNow)
    activeHarness.manager.start()
    await waitFor(() => activeHarness!.manager.getOverview().status === 'connected')
  })

  it('auto-recovers in-process after stale-token cooldown expires without restart', async () => {
    activeHarness = await createHarness(undefined, { staleTokenPauseMs: 80 })
    const { project } = activeHarness.repository.createProjectWithManager({
      name: 'cowoo',
      repoPaths: [],
      defaultWorkspaceMode: 'local'
    })
    await connectViaQr(activeHarness)
    await activeHarness.manager.updateSettings({ defaultProjectId: project.id })

    // Prime context_token via an inbound message so outbound sendDirectReply hits sendmessage.
    activeHarness.mock.pushInboundMessage(
      JSON.stringify({
        message_id: 'msg-prime-cooldown',
        from_user_id: 'owner_mock@im.wechat',
        context_token: 'ctx-prime-cooldown',
        item_list: [{ type: 1, text_item: { text: 'prime context' } }]
      })
    )
    await waitFor(() => activeHarness!.sentUserMessages.some((m) => m.content === 'prime context'))

    activeHarness.mock.setForcedError({ endpoint: 'sendmessage', errcode: -14, errmsg: 'stale' })
    expect(await activeHarness.manager.outbound.sendDirectReply('trigger cooldown')).toBe(false)
    expect(activeHarness.manager.getOverview().status).toBe('paused_reauth')

    activeHarness.mock.setForcedError(null)
    await waitFor(() => activeHarness!.manager.getOverview().status === 'connected', 2_000)
  })

  it('does not leak an orphan poller when disposed or paused while token decrypt is in flight', async () => {
    activeHarness = await createHarness()
    await connectViaQr(activeHarness)
    await activeHarness.manager.updateSettings({ enabled: false })
    await new Promise((r) => setTimeout(r, 40))

    const realDecrypt = activeHarness.secretStore.decrypt.bind(activeHarness.secretStore)
    const decryptDeferred = Promise.withResolvers<string>()
    const decryptSpy = vi
      .spyOn(activeHarness.secretStore, 'decrypt')
      .mockReturnValueOnce(decryptDeferred.promise)
      .mockImplementation(realDecrypt)

    const pollsBeforeDispose = activeHarness.mock.requests.filter((r) =>
      r.url.includes('/getupdates')
    ).length
    const starting = activeHarness.manager.updateSettings({ enabled: true })
    await waitFor(() => decryptSpy.mock.calls.length === 1, 1_000)

    await activeHarness.manager.dispose()
    decryptDeferred.resolve(
      await realDecrypt(activeHarness.manager.weixinRepo.getAccount()!.tokenCiphertext)
    )
    await starting
    await new Promise((r) => setTimeout(r, 150))

    const pollsAfterDispose = activeHarness.mock.requests.filter((r) =>
      r.url.includes('/getupdates')
    ).length
    expect(pollsAfterDispose).toBe(pollsBeforeDispose)

    // Also verify pause during slow decrypt prevents starting a poller on a fresh manager.
    activeHarness.manager = activeHarness.createManager()
    const pauseDecryptDeferred = Promise.withResolvers<string>()
    decryptSpy.mockReset()
    decryptSpy.mockReturnValueOnce(pauseDecryptDeferred.promise).mockImplementation(realDecrypt)

    const pollsBeforePause = activeHarness.mock.requests.filter((r) =>
      r.url.includes('/getupdates')
    ).length
    activeHarness.manager.start()
    await waitFor(() => decryptSpy.mock.calls.length === 1, 1_000)

    await activeHarness.manager.triggerStaleTokenPause()
    pauseDecryptDeferred.resolve(
      await realDecrypt(activeHarness.manager.weixinRepo.getAccount()!.tokenCiphertext)
    )
    await new Promise((r) => setTimeout(r, 150))

    expect(activeHarness.manager.getOverview().status).toBe('paused_reauth')
    const pollsAfterPause = activeHarness.mock.requests.filter((r) =>
      r.url.includes('/getupdates')
    ).length
    expect(pollsAfterPause).toBe(pollsBeforePause)
    decryptSpy.mockRestore()
  })
})
