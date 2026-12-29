import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  BotCredentials,
  ConnectorProviderAdapter,
  MessageReactionState
} from '@cowoo/connector'
import type { Message } from '@cowoo/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ConnectorOutboundRenderer } from './connector-outbound-renderer.js'
import { ConnectorRepository } from './connector-repository.js'

const tempDirs: string[] = []

afterEach(() => {
  vi.useRealTimers()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function setupProjectAndThread(name: string) {
  const dir = mkdtempSync(join(tmpdir(), `cowoo-outbound-${name}-`))
  tempDirs.push(dir)
  const repoPath = join(dir, 'repo')
  mkdirSync(repoPath)
  const paths = resolveCowooPaths(join(dir, 'data'))
  const database = new CowooDatabase(paths.dbFile)
  const memoryStore = new AgentMemoryStore(paths)
  const repository = new ProjectRepository(database.db, paths, memoryStore)
  const connectorRepo = new ConnectorRepository(database.db)

  const { project, manager: managerAgent } = repository.createProjectWithManager(
    { name, repoPaths: [repoPath], defaultWorkspaceMode: 'local' },
    'claude'
  )
  const thread = repository.createThread({
    projectId: project.id,
    title: 'Fix login refresh',
    workspaceMode: 'local'
  })
  const defaultBot = connectorRepo.upsertBot({
    provider: 'feishu',
    scope: 'global',
    agentId: null,
    defaultProjectId: null,
    externalAppId: 'cli_default',
    botName: 'Cowoo Default',
    botOpenId: 'ou_def',
    domain: 'feishu',
    secretCiphertext: 'v1:x',
    secretHint: '••••1111',
    status: 'connected',
    enabled: true,
    lastError: null,
    missingRequiredScopes: [],
    missingOptionalScopes: []
  })
  connectorRepo.createBinding({
    provider: 'feishu',
    scope: 'thread',
    projectId: project.id,
    threadId: thread.id,
    externalChatId: 'oc_thread_1',
    chatMode: 'chat',
    groupName: '[Cowoo] Fix login refresh',
    creatingBotId: defaultBot.id,
    warning: null
  })

  return { database, repository, connectorRepo, project, managerAgent, thread, defaultBot }
}

describe('connector-outbound-renderer', () => {
  it('omits Thinking placeholder card, preserves Desktop prompt quote, handles >26KB .md overflow and send_message publications, and never forwards connector_auth', async () => {
    vi.useFakeTimers()
    const env = setupProjectAndThread('gamma')

    const sendCard = vi.fn(async (_c: BotCredentials, _i: { cardJson: string }) => ({
      externalMessageId: `om_card_${sendCard.mock.calls.length}`
    }))
    const patchCard = vi.fn(async () => undefined)
    const uploadFile = vi.fn(async () => ({ fileKey: 'file_key_md_1' }))
    const sendFileMessage = vi.fn(async () => ({ externalMessageId: 'om_file_1' }))
    const mockAdapter = {
      provider: 'feishu',
      sendCard,
      patchCard,
      uploadFile,
      sendFileMessage
    } as unknown as ConnectorProviderAdapter

    const renderer = new ConnectorOutboundRenderer({
      db: env.database.db,
      repository: env.repository,
      connectorRepo: env.connectorRepo,
      getAdapter: () => mockAdapter,
      getBotCredentials: async (bot) => ({
        appId: bot.externalAppId,
        appSecret: 'sec',
        domain: 'feishu'
      })
    })

    // Desktop user prompt -> captured as Desktop quote with structured mentions stripped, NO Thinking card sent on streaming start.
    const desktopUserMsg: Message = {
      id: 'u1',
      threadId: env.thread.id,
      senderType: 'user',
      senderAgentId: null,
      targetAgentId: env.managerAgent.id,
      recipientAgentIds: [env.managerAgent.id],
      content: '<mention>@Lead</mention> Investigate token refresh after sleep',
      steps: [],
      status: 'done',
      usage: null,
      createdAt: 1000,
      completedAt: 1000
    }
    renderer.handleDaemonEvent({ kind: 'message_created', message: desktopUserMsg })

    const streamingMsg: Message = {
      id: 'a1',
      threadId: env.thread.id,
      senderType: 'agent',
      senderAgentId: env.managerAgent.id,
      targetAgentId: null,
      content: '',
      steps: [],
      status: 'streaming',
      usage: null,
      createdAt: 1001,
      completedAt: null
    }
    renderer.handleDaemonEvent({ kind: 'message_created', message: streamingMsg })
    await vi.advanceTimersByTimeAsync(10)
    expect(sendCard).not.toHaveBeenCalled()

    // Finalize with >26KB content -> sends card with Desktop quote + uploads .md attachment.
    const hugeBody = Array.from({ length: 500 }, (_, i) => `Section ${i}: ${'a'.repeat(80)}`).join(
      '\n'
    )
    renderer.handleDaemonEvent({
      kind: 'message_updated',
      message: { ...streamingMsg, status: 'done', content: hugeBody, completedAt: 3000 }
    })
    await vi.advanceTimersByTimeAsync(10)

    expect(sendCard).toHaveBeenCalledTimes(1)
    expect(sendCard.mock.calls[0]![1].cardJson).toContain(
      '💻 From Desktop: @Lead Investigate token refresh after sleep'
    )
    expect(sendCard.mock.calls[0]![1].cardJson).not.toContain('<mention>')
    expect(sendCard.mock.calls[0]![1].cardJson).toContain(`**🤖 @${env.managerAgent.name}**`)
    expect(uploadFile).toHaveBeenCalledTimes(1)
    expect(sendFileMessage).toHaveBeenCalledTimes(1)

    const sentCard = sendCard.mock.calls[0]![1].cardJson
    expect(JSON.parse(sentCard)).toMatchObject({ schema: '2.0' })
    expect(Buffer.byteLength(sentCard)).toBeLessThanOrEqual(26_000)
    expect(uploadFile).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ bytes: Buffer.from(hugeBody) })
    )

    const pendingTurn = { ...streamingMsg, id: 'approval_turn', createdAt: Date.now() }
    renderer.handleDaemonEvent({ kind: 'message_created', message: pendingTurn })
    env.connectorRepo.nativeStatusCards.set(pendingTurn.id, Promise.resolve('om_approval_status'))
    renderer.handleDaemonEvent({
      kind: 'message_updated',
      message: { ...pendingTurn, status: 'done', content: '### Approved', completedAt: Date.now() }
    })
    await vi.advanceTimersByTimeAsync(10)

    expect(sendCard).toHaveBeenCalledTimes(1)
    expect(patchCard).toHaveBeenCalledWith(
      expect.anything(),
      'om_approval_status',
      expect.stringContaining('"schema":"2.0"')
    )
    expect(patchCard).toHaveBeenCalledWith(
      expect.anything(),
      'om_approval_status',
      expect.stringContaining('**Approved**')
    )

    // Published send_message reply sends card immediately and anchor turn completion does not duplicate.
    sendCard.mockClear()
    const anchorMsg: Message = { ...streamingMsg, id: 'a2', turnAnchor: true }
    renderer.handleDaemonEvent({ kind: 'message_created', message: anchorMsg })
    await vi.advanceTimersByTimeAsync(10)
    expect(sendCard).not.toHaveBeenCalled()

    renderer.handleDaemonEvent({
      kind: 'message_created',
      message: {
        ...anchorMsg,
        id: 'pub_1',
        turnAnchor: undefined,
        turnId: 'a2',
        status: 'done',
        content: '<mention>@Developer</mention> Published answer via send_message',
        completedAt: 4000
      }
    })
    await vi.advanceTimersByTimeAsync(10)
    expect(sendCard).toHaveBeenCalledTimes(1)
    expect(sendCard.mock.calls[0]![1].cardJson).toContain(
      '@Developer Published answer via send_message'
    )
    expect(sendCard.mock.calls[0]![1].cardJson).not.toContain('<mention>')

    renderer.handleDaemonEvent({
      kind: 'message_updated',
      message: { ...anchorMsg, status: 'done', content: '', completedAt: 4001 }
    })
    await vi.advanceTimersByTimeAsync(10)
    expect(sendCard).toHaveBeenCalledTimes(1)

    const standalonePublication: Message = {
      ...anchorMsg,
      id: 'cross_thread_pub',
      turnAnchor: undefined,
      status: 'done',
      content: 'Update posted from another thread',
      completedAt: 4002
    }
    renderer.handleDaemonEvent({ kind: 'message_created', message: standalonePublication })
    await vi.advanceTimersByTimeAsync(10)
    expect(sendCard).toHaveBeenCalledTimes(2)
    expect(sendCard.mock.calls[1]![1].cardJson).toContain(standalonePublication.content)

    // connector_auth interactions MUST NEVER be forwarded to Feishu.
    sendCard.mockClear()
    renderer.handleDaemonEvent({
      kind: 'interaction_requested',
      interaction: {
        requestId: 'req_auth',
        kind: 'connector_auth',
        threadId: env.thread.id,
        messageId: 'a1',
        agentId: env.managerAgent.id,
        provider: 'feishu',
        scope: 'global',
        targetAgentId: null,
        targetAgentName: null,
        defaultProjectId: null,
        sessionId: 'sess_1',
        status: 'waiting_for_scan',
        qrUrl: 'https://open.feishu.cn/qr',
        expiresAt: Date.now() + 60_000,
        errorMessage: null,
        createdAt: Date.now()
      }
    })
    await vi.advanceTimersByTimeAsync(10)
    expect(sendCard).not.toHaveBeenCalled()

    renderer.dispose()
    env.database.close()
  })

  it('uses loading/done reactions for Feishu-origin turns without Thinking card, removes loading without done on abort/error, and waits for all parallel turns', async () => {
    vi.useFakeTimers()
    const env = setupProjectAndThread('reactions')
    const qaAgent = env.repository.createAgent({
      scope: 'project',
      projectId: env.project.id,
      name: 'QA',
      engine: 'claude',
      model: null,
      config: {}
    })

    const sendCard = vi.fn(async (_c: BotCredentials, _i: { cardJson: string }) => ({
      externalMessageId: `om_card_${sendCard.mock.calls.length}`
    }))
    const addMessageReaction = vi.fn(
      async (_c: BotCredentials, messageId: string, state: MessageReactionState) => ({
        reactionId: `rx_${messageId}_${state}`
      })
    )
    const removeMessageReaction = vi.fn(async () => undefined)
    const mockAdapter = {
      provider: 'feishu',
      sendCard,
      patchCard: vi.fn(async () => undefined),
      addMessageReaction,
      removeMessageReaction
    } as unknown as ConnectorProviderAdapter

    const renderer = new ConnectorOutboundRenderer({
      db: env.database.db,
      repository: env.repository,
      connectorRepo: env.connectorRepo,
      getAdapter: () => mockAdapter,
      getBotCredentials: async (bot) => ({
        appId: bot.externalAppId,
        appSecret: 'sec',
        domain: 'feishu'
      })
    })

    // 1. Feishu inbound message waking two agents concurrently -> adds loading once, sends NO Thinking card.
    renderer.handleDaemonEvent({
      kind: 'message_created',
      message: {
        id: 'u_feishu_1',
        threadId: env.thread.id,
        senderType: 'user',
        senderAgentId: null,
        targetAgentId: env.managerAgent.id,
        recipientAgentIds: [env.managerAgent.id, qaAgent.id],
        content: '@Lead @QA check this',
        origin: { provider: 'feishu', externalMessageId: 'om_in_1', externalChatId: 'oc_thread_1' },
        steps: [],
        status: 'done',
        usage: null,
        createdAt: 1000,
        completedAt: 1000
      }
    })
    const turn1: Message = {
      id: 't1',
      threadId: env.thread.id,
      senderType: 'agent',
      senderAgentId: env.managerAgent.id,
      targetAgentId: null,
      turnAnchor: true,
      content: '',
      steps: [],
      status: 'streaming',
      usage: null,
      createdAt: 1001,
      completedAt: null
    }
    const turn2: Message = { ...turn1, id: 't2', senderAgentId: qaAgent.id }
    renderer.handleDaemonEvent({ kind: 'message_created', message: turn1 })
    renderer.handleDaemonEvent({ kind: 'message_created', message: turn2 })
    await vi.advanceTimersByTimeAsync(10)

    expect(sendCard).not.toHaveBeenCalled()
    expect(addMessageReaction).toHaveBeenCalledTimes(1)
    expect(addMessageReaction).toHaveBeenCalledWith(expect.anything(), 'om_in_1', 'loading')

    // First agent publishes and finishes -> still waiting on second agent (no DONE yet).
    renderer.handleDaemonEvent({
      kind: 'message_created',
      message: {
        ...turn1,
        id: 'pub_t1',
        turnAnchor: undefined,
        turnId: 't1',
        status: 'done',
        content: 'Lead reply',
        completedAt: 1010
      }
    })
    renderer.handleDaemonEvent({
      kind: 'message_updated',
      message: { ...turn1, status: 'done', completedAt: 1011 }
    })
    await vi.advanceTimersByTimeAsync(10)
    expect(sendCard).toHaveBeenCalledTimes(1)
    expect(removeMessageReaction).not.toHaveBeenCalled()

    // Second agent finishes -> removes loading reaction AND adds done reaction.
    renderer.handleDaemonEvent({
      kind: 'message_created',
      message: {
        ...turn2,
        id: 'pub_t2',
        turnAnchor: undefined,
        turnId: 't2',
        status: 'done',
        content: 'QA reply',
        completedAt: 1020
      }
    })
    renderer.handleDaemonEvent({
      kind: 'message_updated',
      message: { ...turn2, status: 'done', completedAt: 1021 }
    })
    await vi.advanceTimersByTimeAsync(10)

    expect(sendCard).toHaveBeenCalledTimes(2)
    expect(removeMessageReaction).toHaveBeenCalledWith(
      expect.anything(),
      'om_in_1',
      'rx_om_in_1_loading'
    )
    expect(addMessageReaction).toHaveBeenLastCalledWith(expect.anything(), 'om_in_1', 'done')

    // 2. Aborted Feishu turn -> removes loading reaction, MUST NOT add done reaction.
    addMessageReaction.mockClear()
    removeMessageReaction.mockClear()
    renderer.handleDaemonEvent({
      kind: 'message_created',
      message: {
        id: 'u_feishu_2',
        threadId: env.thread.id,
        senderType: 'user',
        senderAgentId: null,
        targetAgentId: env.managerAgent.id,
        recipientAgentIds: [env.managerAgent.id],
        content: 'run long task',
        origin: { provider: 'feishu', externalMessageId: 'om_in_2', externalChatId: 'oc_thread_1' },
        steps: [],
        status: 'done',
        usage: null,
        createdAt: 2000,
        completedAt: 2000
      }
    })
    const abortTurn: Message = { ...turn1, id: 't_abort', createdAt: 2001 }
    renderer.handleDaemonEvent({ kind: 'message_created', message: abortTurn })
    await vi.advanceTimersByTimeAsync(10)
    expect(addMessageReaction).toHaveBeenCalledWith(expect.anything(), 'om_in_2', 'loading')

    renderer.handleDaemonEvent({
      kind: 'message_updated',
      message: { ...abortTurn, status: 'aborted', completedAt: 2010 }
    })
    await vi.advanceTimersByTimeAsync(10)
    expect(removeMessageReaction).toHaveBeenCalledWith(
      expect.anything(),
      'om_in_2',
      'rx_om_in_2_loading'
    )
    expect(addMessageReaction).toHaveBeenCalledTimes(1)

    renderer.dispose()
    env.database.close()
  })

  it('sends directly via dedicated agent bot without listChannelBots, falls back to creating bot on send error with negative cache, and clears cache on invite invalidation', async () => {
    vi.useFakeTimers()
    const env = setupProjectAndThread('epsilon')
    env.connectorRepo.upsertBot({
      provider: 'feishu',
      scope: 'agent',
      agentId: env.managerAgent.id,
      defaultProjectId: null,
      externalAppId: 'cli_lead_bot',
      botName: 'Lead Bot',
      botOpenId: 'ou_lead',
      domain: 'feishu',
      secretCiphertext: 'v1:y',
      secretHint: '••••2222',
      status: 'connected',
      enabled: true,
      lastError: null,
      missingRequiredScopes: [],
      missingOptionalScopes: []
    })

    let failAgentBot = false
    const listChannelBots = vi.fn(async () => ['cli_default'])
    const sendCard = vi.fn(async (creds: BotCredentials, _input: { cardJson: string }) => {
      if (failAgentBot && creds.appId === 'cli_lead_bot') {
        throw new Error('Feishu API error 230002: Bot/User can NOT be out of the chat.')
      }
      return { externalMessageId: `om_${creds.appId}_${sendCard.mock.calls.length}` }
    })
    const mockAdapter = {
      provider: 'feishu',
      sendCard,
      patchCard: vi.fn(async () => undefined),
      listChannelBots
    } as unknown as ConnectorProviderAdapter

    let now = 1_700_000_000_000
    const renderer = new ConnectorOutboundRenderer({
      db: env.database.db,
      repository: env.repository,
      connectorRepo: env.connectorRepo,
      getAdapter: () => mockAdapter,
      getBotCredentials: async (bot) => ({
        appId: bot.externalAppId,
        appSecret: 'sec',
        domain: 'feishu'
      }),
      now: () => now
    })

    const sendTurn = async (id: string) => {
      const streaming: Message = {
        id,
        threadId: env.thread.id,
        senderType: 'agent',
        senderAgentId: env.managerAgent.id,
        targetAgentId: null,
        content: '',
        steps: [],
        status: 'streaming',
        usage: null,
        createdAt: now,
        completedAt: null
      }
      renderer.handleDaemonEvent({ kind: 'message_created', message: streaming })
      renderer.handleDaemonEvent({
        kind: 'message_updated',
        message: { ...streaming, status: 'done', content: `Reply ${id}`, completedAt: now + 1 }
      })
      await vi.advanceTimersByTimeAsync(10)
    }

    // 1. Direct send via dedicated Agent Bot succeeds WITHOUT calling listChannelBots.
    await sendTurn('m1')
    expect(listChannelBots).not.toHaveBeenCalled()
    expect(sendCard).toHaveBeenCalledTimes(1)
    expect(sendCard.mock.calls[0]![0].appId).toBe('cli_lead_bot')
    expect(sendCard.mock.calls[0]![1].cardJson).not.toContain('🤖 @')

    // 2. When Agent Bot is not in chat (230002), falls back to creating Bot with 🤖 @AgentName.
    sendCard.mockClear()
    failAgentBot = true
    await sendTurn('m2')
    expect(sendCard).toHaveBeenCalledTimes(2)
    expect(sendCard.mock.calls[0]![0].appId).toBe('cli_lead_bot')
    expect(sendCard.mock.calls[1]![0].appId).toBe('cli_default')
    expect(sendCard.mock.calls[1]![1].cardJson).toContain(`**🤖 @${env.managerAgent.name}**`)

    // 3. Subsequent send within negative-cache TTL goes straight to creating Bot (1 call).
    sendCard.mockClear()
    await sendTurn('m3')
    expect(sendCard).toHaveBeenCalledTimes(1)
    expect(sendCard.mock.calls[0]![0].appId).toBe('cli_default')

    // 4. After chat membership invalidation (e.g. bot invited), tries Agent Bot directly again.
    sendCard.mockClear()
    failAgentBot = false
    renderer.invalidateChatMembership('oc_thread_1')
    await sendTurn('m4')
    expect(sendCard).toHaveBeenCalledTimes(1)
    expect(sendCard.mock.calls[0]![0].appId).toBe('cli_lead_bot')
    expect(listChannelBots).not.toHaveBeenCalled()

    renderer.dispose()
    env.database.close()
  })
})
