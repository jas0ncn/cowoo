import { runPostCoreMigrations } from '../db/post-core-migrations.js'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  normalizeFeishuMessageEvent,
  type BotCredentials,
  type ConnectorProviderAdapter,
  type NormalizedInboundMessage
} from '@cowoo/connector'
import type { MessageOrigin } from '@cowoo/shared'
import { FeishuApiError } from '@cowoo/connector'
import {
  WOO_AGENT_ID,
  WOO_THREAD_ID,
  type WooDirectOwner,
  type PendingAskUserInteraction
} from '@cowoo/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  createStreamingAgentMessage,
  createUserMessage,
  insertMessageRow,
  listThreadMessagesFromDb
} from '../chat/messages/thread-message-store.js'
import { WooSessionService } from '../woo/woo-session.js'
import { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { resolveThreadAttachmentPath } from '../workspace/thread-attachments.js'
import { ConnectorInboundRouter } from './connector-inbound-router.js'
import { ConnectorRepository } from './connector-repository.js'
import { ConnectorWooDirect, type WooDirectBridge } from './connector-woo-direct.js'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const getBotCredentials = async (bot: { externalAppId: string }) => ({
  appId: bot.externalAppId,
  appSecret: 'sec',
  domain: 'feishu' as const
})

async function expectSilentForward(h: ReturnType<typeof setupHarness>) {
  h.connectorRepo.updateProviderSettings('feishu', { autoReplyForwardedMessages: false })
  const cardCount = h.sentCards.length
  vi.useFakeTimers()
  try {
    await h.router.handleInboundMessage(h.baseMsg({ messageType: 'merge_forward', text: '' }))
    await vi.advanceTimersByTimeAsync(2001)
    expect(h.sentCards).toHaveLength(cardCount)
    expect(h.sendUserMessage).not.toHaveBeenCalled()
    expect(h.respondToInteraction).not.toHaveBeenCalled()
    expect(h.resolveMessageContent).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
  }
}

function setupHarness(initialNow = 1_700_000_000_000, enableWooDirect = false) {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-inbound-'))
  tempDirs.push(dir)
  const repoPath = join(dir, 'repo')
  mkdirSync(repoPath)
  const paths = resolveCowooPaths(join(dir, 'data'))
  const database = new CowooDatabase(paths.dbFile)
  const memoryStore = new AgentMemoryStore(paths)
  const repository = new ProjectRepository(database.db, paths, memoryStore)
  const connectorRepo = new ConnectorRepository(database.db)

  const dir2 = mkdtempSync(join(tmpdir(), 'cowoo-inbound-other-'))
  tempDirs.push(dir2)
  const { project, manager: managerAgent } = repository.createProjectWithManager(
    { name: 'alpha', repoPaths: [repoPath], defaultWorkspaceMode: 'local' },
    'claude'
  )
  const qaAgent = repository.createAgent({
    scope: 'project',
    projectId: project.id,
    name: 'QA',
    engine: 'claude',
    model: null,
    config: {}
  })

  const { project: otherProject } = repository.createProjectWithManager(
    { name: 'beta', repoPaths: [dir2], defaultWorkspaceMode: 'local' },
    'claude'
  )
  const otherAgent = repository.createAgent({
    scope: 'project',
    projectId: otherProject.id,
    name: 'OtherDev',
    engine: 'claude',
    model: null,
    config: {}
  })

  const defaultBot = connectorRepo.upsertBot({
    provider: 'feishu',
    scope: 'global',
    agentId: null,
    defaultProjectId: null,
    externalAppId: 'cli_default',
    botName: 'Woo',
    botOpenId: 'ou_bot_default',
    domain: 'feishu',
    secretCiphertext: 'v1:x',
    secretHint: '••••1111',
    status: 'connected',
    enabled: true,
    lastError: null,
    missingRequiredScopes: [],
    missingOptionalScopes: []
  })

  const otherProjectBot = connectorRepo.upsertBot({
    provider: 'feishu',
    scope: 'agent',
    agentId: otherAgent.id,
    defaultProjectId: null,
    externalAppId: 'cli_other_dev',
    botName: 'OtherDev Bot',
    botOpenId: 'ou_bot_other',
    domain: 'feishu',
    secretCiphertext: 'v1:y',
    secretHint: '••••2222',
    status: 'connected',
    enabled: true,
    lastError: null,
    missingRequiredScopes: [],
    missingOptionalScopes: []
  })

  const sentCards: Array<{ cardJson: string; receiveId: string }> = []
  let activeInteractions: PendingAskUserInteraction[] = []
  let currentNow = initialNow
  const activeThreads = new Set<string>()
  let activePairingCode: string | null = '654321'

  const sendUserMessage = vi.fn((_input: { origin?: MessageOrigin }) => ({
    userMessage: null,
    agentMessage: null,
    agentMessages: [],
    queuedItems: []
  }))
  const respondToInteraction = vi.fn(async () => undefined)
  const abortThread = vi.fn(() => true)

  const resolveMessageMentions = vi.fn(
    async (
      _creds: BotCredentials,
      _messageId: string
    ): Promise<
      readonly {
        readonly key?: string
        readonly id?: string
        readonly idType?: string
        readonly name?: string
      }[]
    > => []
  )

  const mockSendCard = vi.fn(
    async (
      _creds: BotCredentials,
      input: {
        cardJson: string
        receiveId: string
        replyToMessageId?: string
        idempotencyKey?: string
      }
    ) => {
      sentCards.push({ cardJson: input.cardJson, receiveId: input.receiveId })
      return { externalMessageId: `om_out_${sentCards.length}` }
    }
  )
  const resolveMessageContent = vi
    .fn<NonNullable<ConnectorProviderAdapter['resolveMessageContent']>>()
    .mockResolvedValue(null)
  const downloadResource = vi.fn<ConnectorProviderAdapter['downloadResource']>()
  const mockAdapter = {
    provider: 'feishu',
    sendCard: mockSendCard,
    resolveMessageMentions,
    resolveMessageContent,
    downloadResource
  } as unknown as ConnectorProviderAdapter

  let wooOwner: WooDirectOwner | null = null
  const submitWooMessage = vi.fn<WooDirectBridge['submitMessage']>()
  const wooDirect = enableWooDirect
    ? new ConnectorWooDirect(
        {
          db: database.db,
          paths,
          connectorRepo,
          getAdapter: () => mockAdapter,
          getBotCredentials
        },
        { getOwner: () => wooOwner, submitMessage: submitWooMessage }
      )
    : undefined
  const router = new ConnectorInboundRouter({
    wooDirect,
    db: database.db,
    getActiveTurnOrigin: () => ({
      provider: 'feishu',
      externalMessageId: 'om_trigger',
      senderDisplayName: 'Member'
    }),
    paths,
    repository,
    connectorRepo,
    turnRunner: {
      sendUserMessage,
      abortThread,
      listThreadInteractions: () => activeInteractions,
      listThreadHandoffs: () => [],
      respondToInteraction,
      approveHandoff: vi.fn(),
      cancelHandoff: vi.fn(),
      hasActiveTurnsInThread: (id) => activeThreads.has(id)
    },
    getAdapter: () => mockAdapter,
    getBotCredentials,
    consumePairingCode: (_p, code) => {
      if (activePairingCode && code === activePairingCode) {
        activePairingCode = null
        return true
      }
      return false
    },
    broadcast: vi.fn(),
    now: () => currentNow
  })

  const baseMsg = (
    overrides: Partial<NormalizedInboundMessage> = {}
  ): NormalizedInboundMessage => ({
    provider: 'feishu',
    receivingBotId: defaultBot.id,
    messageId: `om_in_${Math.random().toString(36).slice(2)}`,
    chatId: 'oc_group_alpha',
    chatType: 'group',
    senderType: 'user',
    senderOpenId: 'ou_owner',
    senderUnionId: 'on_owner',
    text: 'hello team',
    rawText: overrides.text ?? 'hello team',
    mentions: [],
    attachments: [],
    createTimeMs: currentNow,
    ...overrides
  })

  return {
    database,
    paths,
    memoryStore,
    repository,
    connectorRepo,
    project,
    managerAgent,
    qaAgent,
    defaultBot,
    otherProjectBot,
    router,
    wooDirect,
    setWooOwner: (owner: WooDirectOwner | null) => {
      wooOwner = owner
    },
    submitWooMessage,
    mockSendCard,
    resolveMessageContent,
    downloadResource,
    sentCards,
    activeThreads,
    sendUserMessage,
    respondToInteraction,
    resolveMessageMentions,
    baseMsg,
    setNow: (t: number) => {
      currentNow = t
    },
    setInteractions: (list: PendingAskUserInteraction[]) => {
      activeInteractions = list
    }
  }
}

describe('connector-inbound-router', () => {
  it('passes a Feishu member mention from a direct message to the agent turn', async () => {
    const now = 1_700_000_000_000
    const h = setupHarness(now)
    h.connectorRepo.upsertAllowlistEntry('feishu', {
      id: 'on_owner',
      idType: 'union_id',
      source: 'qr_scan'
    })
    const message = normalizeFeishuMessageEvent(
      h.otherProjectBot.id,
      {
        sender: { sender_type: 'user', sender_id: { open_id: 'ou_owner', union_id: 'on_owner' } },
        message: {
          message_id: 'om_dm_member_mention',
          chat_id: 'oc_dm',
          chat_type: 'p2p',
          message_type: 'text',
          create_time: String(now),
          content: JSON.stringify({ text: '@_user_1 呢' }),
          mentions: [{ key: '@_user_1', id: { open_id: 'ou_member' }, name: '陈劲宇' }]
        }
      },
      h.otherProjectBot.botOpenId
    )!

    await h.router.handleInboundMessage(message)

    expect(h.sendUserMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ content: '@陈劲宇 呢', targetAgentId: h.otherProjectBot.agentId })
    )
    h.database.close()
  })

  it('enforces fail-closed auth, pairing code DM, and open_id -> union_id auto-upgrade', async () => {
    const h = setupHarness()
    h.connectorRepo.createBinding({
      provider: 'feishu',
      scope: 'project',
      projectId: h.project.id,
      threadId: null,
      externalChatId: 'oc_group_alpha',
      chatMode: 'thread',
      groupName: '[Cowoo] alpha',
      creatingBotId: h.defaultBot.id,
      warning: null
    })

    // Empty allowlist -> silently ignored (0 turns, 0 notices).
    await h.router.handleInboundMessage(h.baseMsg({ messageId: 'om_unauth_1', chatType: 'p2p' }))
    expect(h.sendUserMessage).not.toHaveBeenCalled()
    expect(h.sentCards).toHaveLength(0)

    // 6-digit pairing code DM to Woo Bot adds union_id to allowlist.
    await h.router.handleInboundMessage(
      h.baseMsg({
        messageId: 'om_pair_1',
        chatType: 'p2p',
        chatId: 'oc_dm_1',
        text: '654321'
      })
    )
    expect(h.connectorRepo.ensureProvider('feishu').allowlist).toEqual([
      expect.objectContaining({ id: 'on_owner', idType: 'union_id', source: 'pairing_code' })
    ])

    const threadsBefore = h.repository.listProjectThreads(h.project.id)
    await h.router.handleInboundMessage(
      h.baseMsg({ chatType: 'p2p', chatId: 'oc_dm_1', text: 'How do I get started?' })
    )
    expect(h.repository.listProjectThreads(h.project.id)).toEqual(threadsBefore)
    expect(h.sendUserMessage).not.toHaveBeenCalled()
    expect(h.sentCards.at(-1)?.cardJson).toContain('Woo Bot')
    expect(h.sentCards.at(-1)?.cardJson).toContain('[Cowoo] alpha')
    expect(h.sentCards.at(-1)?.cardJson).toContain('Agent Bot')

    // Seed an open_id entry and verify automatic upgrade to union_id on next inbound message.
    h.connectorRepo.upsertAllowlistEntry('feishu', {
      id: 'ou_second',
      idType: 'open_id',
      source: 'qr_scan'
    })
    await h.router.handleInboundMessage(
      h.baseMsg({
        messageId: 'om_upgrade_1',
        senderOpenId: 'ou_second',
        senderUnionId: 'on_second',
        text: 'trigger upgrade'
      })
    )
    expect(
      h.connectorRepo
        .ensureProvider('feishu')
        .allowlist.some((e) => e.id === 'on_second' && e.idType === 'union_id')
    ).toBe(true)

    h.database.close()
  })

  it('routes new Woo topics to the Lead despite a name collision and continues the explicitly addressed agent', async () => {
    const h = setupWooDirectHarness()
    h.verify()
    h.setWooOwner(h.owner)
    h.repository.createAgent({
      scope: 'project',
      projectId: h.project.id,
      name: 'Woo',
      engine: 'claude',
      model: null,
      config: {}
    })
    const agentBot = h.connectorRepo.upsertBot({
      ...h.defaultBot,
      scope: 'agent',
      agentId: h.qaAgent.id,
      externalAppId: 'cli_qa',
      botName: 'QA Bot',
      botOpenId: 'ou_qa'
    })
    h.connectorRepo.createBinding({
      provider: 'feishu',
      scope: 'project',
      projectId: h.project.id,
      threadId: null,
      externalChatId: 'oc_group_alpha',
      chatMode: 'thread',
      groupName: 'Topics',
      creatingBotId: h.defaultBot.id,
      warning: null
    })
    const woo = { openId: h.defaultBot.botOpenId, name: 'Woo', key: '@_user_1' }
    await h.router.handleInboundMessage(
      h.baseMsg({
        messageId: 'om_topic',
        threadId: 'omt_topic',
        text: '@Woo start',
        mentions: [woo]
      })
    )
    const thread = h.connectorRepo.getThreadLinkByExternalKey(
      'feishu',
      'oc_group_alpha',
      'omt_topic'
    )
    expect(thread?.threadId).toBeTruthy()
    expect(thread?.threadId).not.toBe(WOO_THREAD_ID)
    expect(h.submitWooMessage).not.toHaveBeenCalled()
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        threadId: thread?.threadId,
        targetAgentIds: [h.managerAgent.id]
      })
    )

    await h.router.handleInboundMessage(
      h.baseMsg({
        threadId: 'omt_topic',
        text: `@${h.managerAgent.name} review this`,
        rawText: '@_user_2 review this',
        mentions: [{ openId: agentBot.botOpenId, name: h.managerAgent.name, key: '@_user_2' }]
      })
    )
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        threadId: thread?.threadId,
        targetAgentIds: [h.qaAgent.id]
      })
    )

    await h.router.handleInboundMessage(
      h.baseMsg({
        threadId: 'omt_topic',
        text: '@Woo continue',
        mentions: [woo]
      })
    )
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        threadId: thread?.threadId,
        targetAgentIds: [h.qaAgent.id]
      })
    )
    expect(h.sendUserMessage).toHaveBeenCalledTimes(3)
    h.database.close()
  })

  it('continues the most recently addressed standalone thread agent and otherwise routes to Lead', async () => {
    const h = setupHarness()
    h.connectorRepo.upsertAllowlistEntry('feishu', {
      id: 'on_owner',
      idType: 'union_id',
      source: 'qr_scan'
    })
    const thread = h.repository.createThread({
      projectId: h.project.id,
      title: 'Standalone',
      workspaceMode: 'local'
    })
    h.connectorRepo.createBinding({
      provider: 'feishu',
      scope: 'thread',
      projectId: h.project.id,
      threadId: thread.id,
      externalChatId: 'oc_group_alpha',
      chatMode: 'chat',
      groupName: 'Standalone',
      creatingBotId: h.defaultBot.id,
      warning: null
    })
    const message = {
      text: '@Woo continue',
      mentions: [{ openId: h.defaultBot.botOpenId, name: 'Woo', key: '@_user_1' }]
    }
    await h.router.handleInboundMessage(h.baseMsg(message))
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ targetAgentIds: [h.managerAgent.id] })
    )

    insertMessageRow(h.database.db, createUserMessage(thread.id, h.qaAgent.id, 'Earlier task'))
    await h.router.handleInboundMessage(h.baseMsg(message))
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ targetAgentIds: [h.qaAgent.id] })
    )
    h.database.close()
  })

  it('dedups multi-bot deliveries, drops echoes and >5m stale messages', async () => {
    const h = setupHarness()
    h.connectorRepo.upsertAllowlistEntry('feishu', {
      id: 'on_owner',
      idType: 'union_id',
      source: 'qr_scan'
    })
    h.connectorRepo.createBinding({
      provider: 'feishu',
      scope: 'project',
      projectId: h.project.id,
      threadId: null,
      externalChatId: 'oc_group_alpha',
      chatMode: 'thread',
      groupName: '[Cowoo] alpha',
      creatingBotId: h.defaultBot.id,
      warning: null
    })

    // Same messageId delivered by 2 bots -> only 1 turn.
    await h.router.handleInboundMessage(h.baseMsg({ messageId: 'om_dup_1' }))
    await h.router.handleInboundMessage(
      h.baseMsg({ messageId: 'om_dup_1', receivingBotId: h.otherProjectBot.id })
    )
    expect(h.sendUserMessage).toHaveBeenCalledTimes(1)

    // Bot-authored echo -> dropped.
    await h.router.handleInboundMessage(h.baseMsg({ messageId: 'om_bot_echo', senderType: 'bot' }))
    // Stale (>5 min old) -> dropped.
    await h.router.handleInboundMessage(
      h.baseMsg({ messageId: 'om_stale_1', createTimeMs: 1_700_000_000_000 - 6 * 60_000 })
    )
    expect(h.sendUserMessage).toHaveBeenCalledTimes(1)
    h.database.close()
  })

  it('replies once when binding is paused while keeping /status functional', async () => {
    const h = setupHarness()
    h.connectorRepo.upsertAllowlistEntry('feishu', {
      id: 'on_owner',
      idType: 'union_id',
      source: 'qr_scan'
    })
    const binding = h.connectorRepo.createBinding({
      provider: 'feishu',
      scope: 'project',
      projectId: h.project.id,
      threadId: null,
      externalChatId: 'oc_group_alpha',
      chatMode: 'thread',
      groupName: '[Cowoo] alpha',
      creatingBotId: h.defaultBot.id,
      warning: null
    })
    h.connectorRepo.updateBindingStatus(binding.id, 'paused')

    h.connectorRepo.updateProviderSettings('feishu', { autoReplyForwardedMessages: false })
    await h.router.handleInboundMessage(
      h.baseMsg({
        messageId: 'paused_forward',
        messageType: 'merge_forward',
        text: '',
        rawText: ''
      })
    )
    await h.router.handleInboundMessage(h.baseMsg({ messageId: 'paused_status', text: '/status' }))
    expect(
      h.connectorRepo.getBindingByChatId('feishu', 'oc_group_alpha')?.pauseNotifiedAt
    ).toBeNull()
    expect(h.sentCards).toHaveLength(1)
    expect(h.sentCards.pop()?.cardJson).toContain('paused')
    await h.router.handleInboundMessage(h.baseMsg({ messageId: 'om_p1', text: 'do work' }))
    await h.router.handleInboundMessage(h.baseMsg({ messageId: 'om_p2', text: 'still there?' }))
    expect(h.sendUserMessage).not.toHaveBeenCalled()
    expect(h.sentCards).toHaveLength(1)
    expect(h.sentCards[0]?.cardJson).toContain('Sync is paused in Cowoo.')

    // /status still works while paused.
    await h.router.handleInboundMessage(h.baseMsg({ messageId: 'om_p3', text: '/status' }))
    expect(h.sentCards).toHaveLength(2)
    expect(h.sentCards[1]?.cardJson).toContain('paused')
    h.database.close()
  })

  it('handles sequential multi-question ask_user and blocks isSecret capture on Feishu', async () => {
    const h = setupHarness()
    h.connectorRepo.upsertAllowlistEntry('feishu', {
      id: 'on_owner',
      idType: 'union_id',
      source: 'qr_scan'
    })
    const thread = h.repository.createThread({
      projectId: h.project.id,
      title: 'Standalone',
      workspaceMode: 'local'
    })
    h.connectorRepo.createBinding({
      provider: 'feishu',
      scope: 'thread',
      projectId: h.project.id,
      threadId: thread.id,
      externalChatId: 'oc_group_alpha',
      chatMode: 'chat',
      groupName: '[Cowoo] Standalone',
      creatingBotId: h.defaultBot.id,
      warning: null
    })

    // 1. Two-question non-secret flow -> answers sequentially and submits after Q2.
    h.setInteractions([
      {
        requestId: 'req_multi',
        kind: 'ask_user',
        threadId: thread.id,
        messageId: 'm1',
        agentId: h.managerAgent.id,
        createdAt: Date.now(),
        questions: [
          {
            id: 'q1',
            header: 'Target',
            question: 'Which env?',
            options: [{ label: 'Staging' }, { label: 'Prod' }],
            multiSelect: false,
            allowOther: false,
            isSecret: false
          },
          {
            id: 'q2',
            header: 'Note',
            question: 'Release note?',
            options: [],
            multiSelect: false,
            allowOther: true,
            isSecret: false
          }
        ]
      }
    ])

    await expectSilentForward(h)
    await h.router.handleInboundMessage(h.baseMsg({ messageId: 'om_a1', text: '2' }))
    expect(h.respondToInteraction).not.toHaveBeenCalled()
    expect(h.sentCards.at(-1)?.cardJson).toContain('[2/2] Note')

    await h.router.handleInboundMessage(h.baseMsg({ messageId: 'om_a2', text: 'Ship v1.2' }))
    expect(h.respondToInteraction).toHaveBeenCalledWith('req_multi', {
      kind: 'ask_user',
      answers: { q1: ['Prod'], q2: ['Ship v1.2'] }
    })

    // 2. isSecret question -> refuses capture and never submits secret to respondToInteraction.
    h.respondToInteraction.mockClear()
    h.setInteractions([
      {
        requestId: 'req_secret',
        kind: 'ask_user',
        threadId: thread.id,
        messageId: 'm2',
        agentId: h.managerAgent.id,
        createdAt: Date.now(),
        questions: [
          {
            id: 'q_sec',
            header: 'API Key',
            question: 'Enter secret key',
            options: [],
            multiSelect: false,
            allowOther: true,
            isSecret: true
          }
        ]
      }
    ])
    await h.router.handleInboundMessage(h.baseMsg({ messageId: 'om_sec1', text: 'sk-live-secret' }))
    expect(h.respondToInteraction).not.toHaveBeenCalled()
    expect(h.sentCards.at(-1)?.cardJson).toContain('requires secret input')
    h.database.close()
  })

  it('blocks cross-project bot mention with 0 tokens and injects mid-thread context hint for new agent', async () => {
    const h = setupHarness()
    h.connectorRepo.upsertAllowlistEntry('feishu', {
      id: 'on_owner',
      idType: 'union_id',
      source: 'qr_scan'
    })
    const thread = h.repository.createThread({
      projectId: h.project.id,
      title: 'Existing Thread',
      workspaceMode: 'local'
    })
    // Insert a prior message so the thread is already in progress.
    insertMessageRow(
      h.database.db,
      createUserMessage(thread.id, h.managerAgent.id, 'initial message')
    )

    h.connectorRepo.createBinding({
      provider: 'feishu',
      scope: 'thread',
      projectId: h.project.id,
      threadId: thread.id,
      externalChatId: 'oc_group_alpha',
      chatMode: 'chat',
      groupName: '[Cowoo] Existing Thread',
      creatingBotId: h.defaultBot.id,
      warning: null
    })

    // Mention cross-project bot -> 0 tokens (sendUserMessage NOT called).
    await h.router.handleInboundMessage(
      h.baseMsg({
        messageId: 'om_xproj',
        text: 'check this',
        mentions: [{ key: '@_user_1', openId: 'ou_bot_other', name: 'OtherDev Bot' }]
      })
    )
    expect(h.sendUserMessage).not.toHaveBeenCalled()
    expect(h.sentCards.at(-1)?.cardJson).toContain('belongs to another Cowoo project')

    // Mention same-project QA agent who has no thread_agent_sessions row -> receives mid-thread hint.
    await h.router.handleInboundMessage(
      h.baseMsg({
        messageId: 'om_mid_qa',
        text: '@QA please review this thread'
      })
    )
    expect(h.sendUserMessage).toHaveBeenCalledTimes(1)
    const callArg = h.sendUserMessage.mock.calls[0]![0] as {
      targetAgentId: string
      connectorContextHintByAgentId?: ReadonlyMap<string, string>
    }
    expect(callArg.targetAgentId).toBe(h.qaAgent.id)
    expect(callArg.connectorContextHintByAgentId?.get(h.qaAgent.id)).toContain('mid-thread')

    // Archived thread rejects normal inbound messages while keeping /status functional.
    h.repository.archiveTaskThread(thread.id)
    h.sendUserMessage.mockClear()
    await expectSilentForward(h)
    await h.router.handleInboundMessage(
      h.baseMsg({ messageId: 'om_arch_1', text: 'still working?' })
    )
    expect(h.sendUserMessage).not.toHaveBeenCalled()
    expect(h.sentCards.at(-1)?.cardJson).toContain('archived in Cowoo')

    await h.router.handleInboundMessage(h.baseMsg({ messageId: 'om_arch_status', text: '/status' }))
    expect(h.sentCards.at(-1)?.cardJson).toContain('archived')
    h.database.close()
  })

  it('normalizes bound-group Feishu @AgentBot mentions across cross-app open_ids, multi-bot races, post messages, slash commands, and ask_user', async () => {
    const now = 1_700_000_000_000
    const h = setupHarness(now)
    h.connectorRepo.upsertAllowlistEntry('feishu', {
      id: 'on_owner',
      idType: 'union_id',
      source: 'qr_scan'
    })
    const leadBot = h.connectorRepo.upsertBot({
      ...h.defaultBot,
      scope: 'agent',
      agentId: h.managerAgent.id,
      externalAppId: 'cli_lead_bot',
      botName: 'GeorgeMo',
      botOpenId: 'ou_bot_lead_self'
    })
    const qaBot = h.connectorRepo.upsertBot({
      ...h.defaultBot,
      scope: 'agent',
      agentId: h.qaAgent.id,
      externalAppId: 'cli_qa_bot',
      botName: 'QA Helper',
      botOpenId: 'ou_bot_qa_self'
    })
    const archivedAgent = h.repository.createAgent({
      scope: 'project',
      projectId: h.project.id,
      name: 'Retired',
      engine: 'claude',
      model: null,
      config: {}
    })
    h.repository.setAgentArchived(archivedAgent.id, true)
    const archivedBot = h.connectorRepo.upsertBot({
      ...h.defaultBot,
      scope: 'agent',
      agentId: archivedAgent.id,
      externalAppId: 'cli_archived_bot',
      botName: 'Retired Bot',
      botOpenId: 'ou_bot_archived_self'
    })
    const binding = h.connectorRepo.createBinding({
      provider: 'feishu',
      scope: 'project',
      projectId: h.project.id,
      threadId: null,
      externalChatId: 'oc_group_alpha',
      chatMode: 'thread',
      groupName: '[Cowoo] alpha',
      creatingBotId: h.defaultBot.id,
      warning: null
    })

    // Simulate real Feishu per-app open_id isolation: each app sees a distinct open_id for other bots.
    const selfOpenIdByApp = new Map<string, string>([
      [h.defaultBot.externalAppId, h.defaultBot.botOpenId!],
      [leadBot.externalAppId, leadBot.botOpenId!],
      [qaBot.externalAppId, qaBot.botOpenId!],
      [archivedBot.externalAppId, archivedBot.botOpenId!],
      [h.otherProjectBot.externalAppId, h.otherProjectBot.botOpenId!]
    ])
    const openIdFromPerspective = (targetId: string, viewerAppId: string): string => {
      if (targetId === viewerAppId) return selfOpenIdByApp.get(targetId)!
      return `ou_${targetId}_seen_by_${viewerAppId}`
    }

    type TestMentionSpec = {
      readonly key: string
      readonly kind: 'bot' | 'user'
      readonly targetId: string
      readonly name: string
      readonly omitMentionedType?: boolean
    }
    const remoteMentionsByMessage = new Map<
      string,
      readonly { key: string; id: string; idType: string; name: string }[]
    >()
    h.resolveMessageMentions.mockImplementation(async (_creds, messageId) => {
      return remoteMentionsByMessage.get(messageId) ?? []
    })

    const makeCrossAppEvent = (
      viewerBot: { id: string; externalAppId: string; botOpenId: string | null },
      messageId: string,
      messageType: 'text' | 'post',
      content: object,
      specs: readonly TestMentionSpec[],
      threadId = 'omt_mention_sync'
    ) => {
      remoteMentionsByMessage.set(
        messageId,
        specs.map((spec) => ({
          key: spec.key,
          id:
            spec.kind === 'bot'
              ? spec.targetId
              : openIdFromPerspective(spec.targetId, viewerBot.externalAppId),
          idType: spec.kind === 'bot' ? 'app_id' : 'open_id',
          name: spec.name
        }))
      )
      return normalizeFeishuMessageEvent(
        viewerBot.id,
        {
          sender: { sender_type: 'user', sender_id: { open_id: 'ou_owner', union_id: 'on_owner' } },
          message: {
            message_id: messageId,
            chat_id: 'oc_group_alpha',
            chat_type: 'group',
            thread_id: threadId,
            message_type: messageType,
            create_time: String(now),
            content: JSON.stringify(content),
            mentions: specs.map((spec) => ({
              key: spec.key,
              id: { open_id: openIdFromPerspective(spec.targetId, viewerBot.externalAppId) },
              ...(!spec.omitMentionedType ? { mentioned_type: spec.kind } : {}),
              name: spec.name
            }))
          }
        },
        viewerBot.botOpenId
      )!
    }

    const chiefSpec: TestMentionSpec = {
      key: '@_user_1',
      kind: 'bot',
      targetId: h.defaultBot.externalAppId,
      name: 'Cowoo Chief'
    }
    const leadSpec: TestMentionSpec = {
      key: '@_user_2',
      kind: 'bot',
      targetId: leadBot.externalAppId,
      name: 'GeorgeMo'
    }
    const qaSpec: TestMentionSpec = {
      key: '@_user_3',
      kind: 'bot',
      targetId: qaBot.externalAppId,
      name: 'QA Helper'
    }
    const memberSpec: TestMentionSpec = {
      key: '@_user_4',
      kind: 'user',
      targetId: 'alice',
      name: 'Alice'
    }

    // 1. Chief Bot wins dedup race over Lead Bot with cross-app open_id for @GeorgeMo -> <mention>@Lead</mention>.
    await h.router.handleInboundMessage(
      makeCrossAppEvent(
        h.defaultBot,
        'om_race_chief_first',
        'text',
        { text: '@_user_2 check this' },
        [leadSpec]
      )
    )
    await h.router.handleInboundMessage(
      makeCrossAppEvent(leadBot, 'om_race_chief_first', 'text', { text: '@_user_2 check this' }, [
        leadSpec
      ])
    )
    expect(h.resolveMessageMentions).toHaveBeenCalledTimes(1)
    expect(h.sendUserMessage).toHaveBeenCalledTimes(1)
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: `<mention>@${h.managerAgent.name}</mention> check this`,
        targetAgentIds: [h.managerAgent.id]
      })
    )
    const link = h.connectorRepo.getThreadLinkByExternalKey(
      'feishu',
      'oc_group_alpha',
      'omt_mention_sync'
    )!
    expect(h.repository.getThreadById(link.threadId)?.title).toBe(
      `@${h.managerAgent.name} check this`
    )

    // 2. Chief Bot wins dedup on @QA Helper (different from Lead!) -> resolves cross-app QA Bot and routes to QA, NOT Lead fallback.
    await h.router.handleInboundMessage(
      makeCrossAppEvent(
        h.defaultBot,
        'om_chief_routes_qa',
        'text',
        { text: '@_user_3 please review' },
        [qaSpec]
      )
    )
    expect(h.resolveMessageMentions).toHaveBeenCalledTimes(2)
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: '<mention>@QA</mention> please review',
        targetAgentIds: [h.qaAgent.id]
      })
    )

    // 3. Cached cross-app open_id on Chief Bot -> ZERO extra resolveMessageMentions API calls!
    await h.router.handleInboundMessage(
      makeCrossAppEvent(h.defaultBot, 'om_chief_cached_qa', 'text', { text: '@_user_3 again' }, [
        qaSpec
      ])
    )
    expect(h.resolveMessageMentions).toHaveBeenCalledTimes(2)
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: '<mention>@QA</mention> again',
        targetAgentIds: [h.qaAgent.id]
      })
    )

    // 4. Lead Bot wins dedup race over Chief Bot for @GeorgeMo -> identical <mention>@Lead</mention>, 0 API calls (own open_id).
    await h.router.handleInboundMessage(
      makeCrossAppEvent(leadBot, 'om_race_agent_first', 'text', { text: '@_user_2 follow up' }, [
        leadSpec
      ])
    )
    await h.router.handleInboundMessage(
      makeCrossAppEvent(
        h.defaultBot,
        'om_race_agent_first',
        'text',
        { text: '@_user_2 follow up' },
        [leadSpec]
      )
    )
    expect(h.resolveMessageMentions).toHaveBeenCalledTimes(2)
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: `<mention>@${h.managerAgent.name}</mention> follow up`,
        targetAgentIds: [h.managerAgent.id]
      })
    )

    // 5. Lead Bot wins dedup on @Cowoo Chief + @QA Helper + @Alice (cross-app Chief & QA open_ids) -> Chief stripped, QA mapped, Alice kept.
    await h.router.handleInboundMessage(
      makeCrossAppEvent(
        leadBot,
        'om_lead_sees_chief_and_qa',
        'text',
        { text: '@_user_1 @_user_3 @_user_4 align on this' },
        [chiefSpec, qaSpec, memberSpec]
      )
    )
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: '<mention>@QA</mention> @Alice align on this',
        targetAgentIds: [h.qaAgent.id]
      })
    )

    // 6. Post rich-text message with cross-app open_ids (Chief wins vs Lead wins) + code_block protection.
    const buildPostContent = (viewerAppId: string) => ({
      zh_cn: {
        content: [
          [
            {
              tag: 'at',
              user_id: openIdFromPerspective(chiefSpec.targetId, viewerAppId),
              user_name: 'Cowoo Chief'
            },
            { tag: 'text', text: ' ' },
            {
              tag: 'at',
              user_id: openIdFromPerspective(qaSpec.targetId, viewerAppId),
              user_name: 'QA Helper'
            },
            { tag: 'text', text: ' ask ' },
            {
              tag: 'at',
              user_id: openIdFromPerspective(memberSpec.targetId, viewerAppId),
              user_name: 'Alice'
            }
          ],
          [{ tag: 'code_block', text: '@_user_3 literal' }]
        ]
      }
    })
    await h.router.handleInboundMessage(
      makeCrossAppEvent(
        h.defaultBot,
        'om_post_chief_win',
        'post',
        buildPostContent(h.defaultBot.externalAppId),
        [chiefSpec, qaSpec, memberSpec]
      )
    )
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: '<mention>@QA</mention> ask @Alice\n```\n@_user_3 literal\n```',
        targetAgentIds: [h.qaAgent.id]
      })
    )
    await h.router.handleInboundMessage(
      makeCrossAppEvent(
        leadBot,
        'om_post_lead_win',
        'post',
        buildPostContent(leadBot.externalAppId),
        [chiefSpec, qaSpec, memberSpec]
      )
    )
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: '<mention>@QA</mention> ask @Alice\n```\n@_user_3 literal\n```',
        targetAgentIds: [h.qaAgent.id]
      })
    )

    // 7. Human member whose display name matches a bot name ('GeorgeMo') is NEVER misclassified as Lead Bot, even without mentioned_type.
    const humanNamedLikeBot: TestMentionSpec = {
      key: '@_user_9',
      kind: 'user',
      targetId: 'human_georgemo',
      name: 'GeorgeMo',
      omitMentionedType: true
    }
    const callsBeforeHuman = h.resolveMessageMentions.mock.calls.length
    await h.router.handleInboundMessage(
      makeCrossAppEvent(
        h.defaultBot,
        'om_human_same_name_1',
        'text',
        { text: '@_user_9 thoughts?' },
        [humanNamedLikeBot]
      )
    )
    expect(h.resolveMessageMentions).toHaveBeenCalledTimes(callsBeforeHuman + 1)
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: '@GeorgeMo thoughts?' })
    )
    // Subsequent mention of that same human hits the non-bot negative cache (0 API calls).
    await h.router.handleInboundMessage(
      makeCrossAppEvent(
        h.defaultBot,
        'om_human_same_name_2',
        'text',
        { text: '@_user_9 follow up?' },
        [humanNamedLikeBot]
      )
    )
    expect(h.resolveMessageMentions).toHaveBeenCalledTimes(callsBeforeHuman + 1)
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: '@GeorgeMo follow up?' })
    )

    // 8. API failure fallback: mentioned_type='bot' falls back to unique botName, and ignores ambiguous duplicate botNames.
    const fallbackAgent = h.repository.createAgent({
      scope: 'project',
      projectId: h.project.id,
      name: 'Reviewer',
      engine: 'claude',
      model: null,
      config: {}
    })
    const fallbackBot = h.connectorRepo.upsertBot({
      ...h.defaultBot,
      scope: 'agent',
      agentId: fallbackAgent.id,
      externalAppId: 'cli_reviewer_fallback',
      botName: 'Unique Reviewer Bot',
      botOpenId: 'ou_reviewer_fallback_self'
    })
    h.resolveMessageMentions.mockRejectedValueOnce(new Error('transient network failure'))
    await h.router.handleInboundMessage(
      makeCrossAppEvent(
        h.defaultBot,
        'om_api_error_unique_bot_fallback',
        'text',
        { text: '@_user_3 fallback works' },
        [
          {
            key: '@_user_3',
            kind: 'bot',
            targetId: fallbackBot.externalAppId,
            name: 'Unique Reviewer Bot'
          }
        ]
      )
    )
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: '<mention>@Reviewer</mention> fallback works',
        targetAgentIds: [fallbackAgent.id]
      })
    )

    // Duplicate botName under API failure must NOT guess blindly.
    const dupAgent1 = h.repository.createAgent({
      scope: 'project',
      projectId: h.project.id,
      name: 'DupOne',
      engine: 'claude',
      model: null,
      config: {}
    })
    const dupAgent2 = h.repository.createAgent({
      scope: 'project',
      projectId: h.project.id,
      name: 'DupTwo',
      engine: 'claude',
      model: null,
      config: {}
    })
    h.connectorRepo.upsertBot({
      ...h.defaultBot,
      scope: 'agent',
      agentId: dupAgent1.id,
      externalAppId: 'cli_dup_name_1',
      botName: 'Shared Bot Name',
      botOpenId: 'ou_dup_1'
    })
    h.connectorRepo.upsertBot({
      ...h.defaultBot,
      scope: 'agent',
      agentId: dupAgent2.id,
      externalAppId: 'cli_dup_name_2',
      botName: 'Shared Bot Name',
      botOpenId: 'ou_dup_2'
    })
    h.resolveMessageMentions.mockRejectedValueOnce(new Error('transient network failure'))
    await h.router.handleInboundMessage(
      makeCrossAppEvent(
        h.defaultBot,
        'om_api_error_dup_bot_name',
        'text',
        { text: '@_user_3 ambiguous bot' },
        [{ key: '@_user_3', kind: 'bot', targetId: 'cli_dup_name_2', name: 'Shared Bot Name' }]
      )
    )
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: '@Shared Bot Name ambiguous bot' })
    )

    // 9. Slash commands work with @AgentBot and @ChiefBot (including while paused) under cross-app open_ids.
    const turnsBeforeSlash = h.sendUserMessage.mock.calls.length
    await h.router.handleInboundMessage(
      makeCrossAppEvent(h.defaultBot, 'om_agent_stop', 'text', { text: '@_user_2 /stop' }, [
        leadSpec
      ])
    )
    expect(h.sendUserMessage).toHaveBeenCalledTimes(turnsBeforeSlash)
    expect(h.sentCards.at(-1)?.cardJson).toContain('Stopped active turns')

    h.connectorRepo.updateBindingStatus(binding.id, 'paused')
    await h.router.handleInboundMessage(
      makeCrossAppEvent(leadBot, 'om_chief_status_paused', 'text', { text: '@_user_1 /status' }, [
        chiefSpec
      ])
    )
    expect(h.sentCards.at(-1)?.cardJson).toContain('paused')
    h.connectorRepo.updateBindingStatus(binding.id, 'active')

    // 10. ask_user handles leading, trailing, and embedded @AgentBot mentions without leaking <mention> tags.
    h.setInteractions([
      {
        requestId: 'req_mention_reply_1',
        kind: 'ask_user',
        threadId: link.threadId,
        messageId: 'm_ask_1',
        agentId: h.managerAgent.id,
        createdAt: now,
        questions: [
          {
            id: 'q1',
            header: 'Env',
            question: 'Pick env',
            options: [{ label: 'Staging' }, { label: 'Prod' }],
            multiSelect: false,
            allowOther: true,
            isSecret: false
          }
        ]
      }
    ])
    await h.router.handleInboundMessage(
      makeCrossAppEvent(h.defaultBot, 'om_ask_trailing_mention', 'text', { text: '2 @_user_2' }, [
        leadSpec
      ])
    )
    expect(h.respondToInteraction).toHaveBeenLastCalledWith('req_mention_reply_1', {
      kind: 'ask_user',
      answers: { q1: ['Prod'] }
    })

    h.setInteractions([
      {
        requestId: 'req_mention_reply_2',
        kind: 'ask_user',
        threadId: link.threadId,
        messageId: 'm_ask_2',
        agentId: h.managerAgent.id,
        createdAt: now,
        questions: [
          {
            id: 'q1',
            header: 'Note',
            question: 'Extra note',
            options: [],
            multiSelect: false,
            allowOther: true,
            isSecret: false
          }
        ]
      }
    ])
    await h.router.handleInboundMessage(
      makeCrossAppEvent(
        h.defaultBot,
        'om_ask_embedded_mention',
        'text',
        { text: '@_user_2 ask @_user_3 later' },
        [leadSpec, qaSpec]
      )
    )
    expect(h.respondToInteraction).toHaveBeenLastCalledWith('req_mention_reply_2', {
      kind: 'ask_user',
      answers: { q1: ['ask @QA later'] }
    })
    h.setInteractions([])

    // 11. Archived and cross-project bots seen under cross-app open_ids still return blockedNotice with 0 tokens.
    const turnsBeforeBlocked = h.sendUserMessage.mock.calls.length
    await h.router.handleInboundMessage(
      makeCrossAppEvent(h.defaultBot, 'om_archived_mention', 'text', { text: '@_user_1 help' }, [
        { key: '@_user_1', kind: 'bot', targetId: archivedBot.externalAppId, name: 'Retired Bot' }
      ])
    )
    expect(h.sendUserMessage).toHaveBeenCalledTimes(turnsBeforeBlocked)
    expect(h.sentCards.at(-1)?.cardJson).toContain('is archived in Cowoo')

    await h.router.handleInboundMessage(
      makeCrossAppEvent(
        h.defaultBot,
        'om_other_proj_mention',
        'text',
        { text: '@_user_1 check this' },
        [
          {
            key: '@_user_1',
            kind: 'bot',
            targetId: h.otherProjectBot.externalAppId,
            name: 'OtherDev Bot'
          }
        ]
      )
    )
    expect(h.sendUserMessage).toHaveBeenCalledTimes(turnsBeforeBlocked)
    expect(h.sentCards.at(-1)?.cardJson).toContain('belongs to another Cowoo project')

    h.database.close()
  })
})

function setupNativeGroup(now = Date.now()) {
  const h = setupHarness(now)
  h.connectorRepo.upsertAllowlistEntry('feishu', {
    id: 'on_owner',
    idType: 'union_id',
    source: 'qr_scan'
  })
  const secondBot = h.connectorRepo.upsertBot({
    provider: 'feishu',
    scope: 'agent',
    agentId: h.qaAgent.id,
    defaultProjectId: null,
    externalAppId: 'cli_qa',
    botName: 'QA Bot',
    botOpenId: 'ou_bot_qa',
    domain: 'feishu',
    secretCiphertext: 'v1:z',
    secretHint: '••••3333',
    status: 'connected',
    enabled: true,
    lastError: null,
    missingRequiredScopes: [],
    missingOptionalScopes: []
  })
  const group = (overrides: Partial<NormalizedInboundMessage> = {}) =>
    h.baseMsg({
      receivingBotId: h.otherProjectBot.id,
      mentions: [{ key: '@_user_1', openId: 'ou_bot_other' }],
      ...overrides
    })
  const member = (overrides: Partial<NormalizedInboundMessage> = {}) =>
    group({
      senderOpenId: 'ou_member',
      senderUnionId: 'on_member',
      ...overrides
    })
  return { ...h, secondBot, group, member }
}

describe('native Feishu groups', () => {
  it('expands a quoted forward when a native group member addresses the bot', async () => {
    const h = setupNativeGroup()
    h.connectorRepo.updateProviderSettings('feishu', { autoReplyForwardedMessages: false })
    const parent = h.group({ mentions: [], messageType: 'merge_forward', text: '' })
    await h.router.handleInboundMessage(parent)
    expect(h.sendUserMessage).not.toHaveBeenCalled()
    h.resolveMessageContent.mockResolvedValueOnce({
      messageId: parent.messageId,
      chatId: parent.chatId,
      messageType: 'merge_forward',
      text: 'Original notes',
      attachments: []
    })
    await h.router.handleInboundMessage(h.group({ parentId: parent.messageId }))
    expect(h.sendUserMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ content: expect.stringContaining('Original notes') })
    )
    h.database.close()
  })

  it('wakes only addressed bots, deduplicates within a bot, and separates topics from the same chat', async () => {
    const h = setupNativeGroup()
    const first = h.group()
    await h.router.handleInboundMessage({ ...first, receivingBotId: h.secondBot.id })
    await h.router.handleInboundMessage(first)
    expect(h.sendUserMessage).toHaveBeenCalledTimes(1)
    const both = h.group({
      mentions: [...first.mentions, { key: '@_user_2', openId: 'ou_bot_qa' }]
    })
    await Promise.all([
      h.router.handleInboundMessage(both),
      h.router.handleInboundMessage({ ...both, receivingBotId: h.secondBot.id })
    ])
    await h.router.handleInboundMessage(both)
    const topic = h.group({ threadId: 'omt_topic' })
    await h.router.handleInboundMessage(topic)
    expect(h.sendUserMessage).toHaveBeenCalledTimes(4)
    const firstSession = h.connectorRepo.native.findSession(first, 'owner')!
    const otherSession = h.connectorRepo.native.findSession(
      {
        ...both,
        receivingBotId: h.secondBot.id
      },
      'owner'
    )!
    const topicSession = h.connectorRepo.native.findSession(topic, 'owner')!
    expect(
      new Set([firstSession.thread_id, otherSession.thread_id, topicSession.thread_id]).size
    ).toBe(3)
    expect(firstSession.project_id).not.toBe(otherSession.project_id)
    expect(topicSession).toMatchObject({ external_thread_key: 'omt_topic', chat_mode: 'thread' })
    expect(h.repository.getThreadById(firstSession.thread_id)).toMatchObject({
      workspaceMode: 'local'
    })
    expect(h.repository.getThreadById(firstSession.thread_id)?.directAgentId).toBeUndefined()
    expect(
      h.repository.listProjectThreads(firstSession.project_id).map(({ id }) => id)
    ).not.toContain(firstSession.thread_id)
  })

  it('never wakes for bot/app events and directs only the owner to a dedicated bot', async () => {
    const h = setupNativeGroup()
    for (const senderType of ['app', 'bot'] as const)
      await h.router.handleInboundMessage(h.group({ senderType }))
    const global = h.group({
      receivingBotId: h.defaultBot.id,
      mentions: [{ key: '@_user_1', openId: 'ou_bot_default' }]
    })
    await h.router.handleInboundMessage({
      ...global,
      senderUnionId: 'on_member',
      senderOpenId: 'ou_member'
    })
    expect(h.sentCards).toHaveLength(0)
    await h.router.handleInboundMessage({ ...global, messageId: 'om_owner_global' })
    await h.router.handleInboundMessage({ ...global, messageId: 'om_owner_global_repeat' })
    expect(h.sentCards).toHaveLength(1)
    expect(h.sentCards[0]?.cardJson).toContain('dedicated Agent Bot')
    expect(h.sendUserMessage).not.toHaveBeenCalled()
  })

  it('uses only Owner DM for access requests and replays an approved request once', async () => {
    const h = setupNativeGroup()
    await h.router.handleInboundMessage(h.member())
    expect(h.sentCards).toHaveLength(0)
    h.connectorRepo.updateProviderSettings('feishu', {
      nativeGroupAccessPolicy: 'approve_per_request'
    })
    await h.router.handleInboundMessage(h.member({ text: 'Inspect the proposal' }))
    await h.router.handleInboundMessage(h.member({ text: 'Duplicate request' }))
    expect(h.sendUserMessage).not.toHaveBeenCalled()
    expect(h.sentCards.map(({ receiveId }) => receiveId)).toEqual(['on_owner'])
    const [request] = h.connectorRepo.getProviderOverview('feishu').nativeGroupAccessRequests
    expect(request).toMatchObject({ senderId: 'on_member', messagePreview: 'Inspect the proposal' })
    await h.router.handleInboundMessage(h.member({ text: '/allow' }))
    expect(h.respondToInteraction).not.toHaveBeenCalled()
    const decision = h.baseMsg({
      chatType: 'p2p',
      chatId: 'oc_owner_dm',
      receivingBotId: h.otherProjectBot.id,
      text: '/allow-once',
      parentId: 'om_out_1'
    })
    await h.router.handleInboundMessage(decision)
    expect(h.sendUserMessage).toHaveBeenCalledOnce()
    expect(h.sendUserMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: expect.objectContaining({
          senderTrustTier: 'collaborator',
          collaboratorKey: expect.stringMatching(/^[a-f0-9]{64}$/),
          nativeGroupBotId: h.otherProjectBot.id
        })
      })
    )
    expect(await h.router.decideNativeAccess('feishu', request!.id, 'allow_once')).toBe(false)
    await h.router.handleInboundMessage(h.member())
    expect(h.sendUserMessage).toHaveBeenCalledOnce()
    expect(h.sentCards.map(({ receiveId }) => receiveId)).toEqual(['on_owner', 'on_owner'])
  })

  it('expires pending requests, grants group access, and revokes it on the next mention', async () => {
    const h = setupNativeGroup()
    h.connectorRepo.updateProviderSettings('feishu', {
      nativeGroupAccessPolicy: 'approve_per_request'
    })
    const first = h.member()
    await h.router.handleInboundMessage(first)
    const [expired] = h.connectorRepo.nativeAccess.listRequests('feishu', first.createTimeMs)
    h.setNow(first.createTimeMs + 10 * 60_000)
    expect(await h.router.decideNativeAccess('feishu', expired!.id, 'allow_group')).toBe(false)
    const second = h.member()
    await h.router.handleInboundMessage(second)
    const [active] = h.connectorRepo.nativeAccess.listRequests('feishu', second.createTimeMs)
    expect(await h.router.decideNativeAccess('feishu', active!.id, 'allow_group')).toBe(true)
    const [grant] = h.connectorRepo.nativeAccess.listGrants('feishu', second.createTimeMs)
    expect(grant).toMatchObject({ scope: 'group', expiresAt: null })
    const anotherMember = () =>
      h.member({ senderUnionId: 'on_another', senderOpenId: 'ou_another' })
    await h.router.handleInboundMessage(anotherMember())
    expect(h.sendUserMessage).toHaveBeenCalledTimes(2)
    const keys = h.sendUserMessage.mock.calls.map(([turn]) => turn.origin?.collaboratorKey)
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBeTruthy()
    expect(keys[0]).not.toBe(keys[1])
    expect(h.connectorRepo.nativeAccess.revoke('feishu', grant!.id, second.createTimeMs)).toBe(true)
    await h.router.handleInboundMessage(anotherMember())
    expect(h.sendUserMessage).toHaveBeenCalledTimes(2)
    expect(h.sentCards.every(({ receiveId }) => receiveId === 'on_owner')).toBe(true)
  })

  it('limits collaborator concurrency across topics and caps the sender at ten turns per hour', async () => {
    const h = setupNativeGroup()
    h.connectorRepo.updateProviderSettings('feishu', {
      nativeGroupAccessPolicy: 'approve_per_request'
    })
    const first = h.member()
    await h.router.handleInboundMessage(first)
    const [request] = h.connectorRepo.nativeAccess.listRequests('feishu', first.createTimeMs)
    h.sendUserMessage.mockImplementationOnce(() => {
      h.activeThreads.add(h.connectorRepo.native.findSession(first, 'collaborator')!.thread_id)
      return { userMessage: null, agentMessage: null, agentMessages: [], queuedItems: [] }
    })
    await h.router.decideNativeAccess('feishu', request!.id, 'allow_group')
    await h.router.handleInboundMessage(h.member({ threadId: 'omt_parallel' }))
    expect(h.sendUserMessage).toHaveBeenCalledOnce()
    h.activeThreads.clear()
    for (let index = 0; index < 10; index++) await h.router.handleInboundMessage(h.member())
    expect(h.sendUserMessage).toHaveBeenCalledTimes(10)
    h.setNow(first.createTimeMs + 60 * 60_000)
    await h.router.handleInboundMessage(h.member())
    expect(h.sendUserMessage).toHaveBeenCalledTimes(11)
  })

  it('isolates Owner and collaborator sessions and clears both handles for only the addressed topic', async () => {
    const h = setupNativeGroup()
    h.connectorRepo.updateProviderSettings('feishu', {
      nativeGroupAccessPolicy: 'approve_per_request'
    })
    const owner = h.group({ threadId: 'omt_isolated' })
    const member = h.member({ threadId: owner.threadId })
    const otherTopic = h.group({ threadId: 'omt_other' })
    await h.router.handleInboundMessage(owner)
    await h.router.handleInboundMessage(otherTopic)
    await h.router.handleInboundMessage(member)
    const [request] = h.connectorRepo.nativeAccess.listRequests('feishu', member.createTimeMs)
    await h.router.decideNativeAccess('feishu', request!.id, 'allow_once')
    const ownerThread = h.connectorRepo.native.findSession(owner, 'owner')!
    const collaboratorThread = h.connectorRepo.native.findSession(owner, 'collaborator')!
    const otherThread = h.connectorRepo.native.findSession(otherTopic, 'owner')!
    expect(ownerThread.thread_id).not.toBe(collaboratorThread.thread_id)
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        threadId: collaboratorThread.thread_id,
        origin: expect.objectContaining({ senderTrustTier: 'collaborator' })
      })
    )
    const insert = h.database.db.prepare(`
      INSERT INTO thread_agent_sessions (thread_id, agent_id, transport, engine, native_session_id, updated_at)
      VALUES (?, ?, 'claude-sdk', 'claude', ?, ?)
    `)
    for (const session of [ownerThread, collaboratorThread, otherThread]) {
      insert.run(session.thread_id, session.agent_id, session.thread_id, owner.createTimeMs)
    }
    h.activeThreads.add(collaboratorThread.thread_id)
    await h.router.handleInboundMessage(h.group({ threadId: owner.threadId, text: '/clear' }))
    expect(h.database.db.prepare('SELECT COUNT(*) AS n FROM thread_agent_sessions').get()?.n).toBe(
      3
    )
    h.activeThreads.clear()
    await h.router.handleInboundMessage(h.group({ threadId: owner.threadId, text: '/clear' }))
    expect(h.database.db.prepare('SELECT thread_id FROM thread_agent_sessions').all()).toEqual([
      { thread_id: otherThread.thread_id }
    ])
    expect(h.connectorRepo.native.listSessions(owner)).toHaveLength(2)
  })

  it('keeps preview mixed sessions away from Owner execution when upgrading v40', async () => {
    const h = setupNativeGroup()
    const msg = h.group()
    await h.router.handleInboundMessage(msg)
    const preview = h.connectorRepo.native.findSession(msg, 'owner')!
    const { db } = h.database
    const definition = db
      .prepare("SELECT sql FROM sqlite_master WHERE name = 'connector_native_sessions'")
      .get()?.sql
    if (typeof definition !== 'string') throw new Error('Expected native session table SQL')
    const previewDefinition = definition
      .replace(/^.*trust_tier\s+TEXT.*\n/m, '')
      .replace(', trust_tier)', ')')
    const columns = `id, provider, bot_id, agent_id, project_id, external_chat_id, external_thread_key,
      chat_mode, chat_name, thread_id, last_active_at, created_at, updated_at`
    db.exec(`
      DROP TRIGGER cleanup_connector_native_thread;
      ALTER TABLE connector_native_sessions RENAME TO connector_native_final_sessions;
      ${previewDefinition};
      INSERT INTO connector_native_sessions (${columns}) SELECT ${columns} FROM connector_native_final_sessions;
      DROP TABLE connector_native_final_sessions;
      CREATE TABLE connector_native_collaborator_handles (
        thread_id TEXT NOT NULL REFERENCES connector_native_sessions(thread_id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL, transport TEXT NOT NULL, engine TEXT NOT NULL,
        native_session_id TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (thread_id, agent_id)
      );
    `)
    const handleValues = [preview.thread_id, preview.agent_id, msg.createTimeMs] as const
    for (const [table, handle] of [
      ['thread_agent_sessions', 'privileged-preview'],
      ['connector_native_collaborator_handles', 'collaborator-preview']
    ]) {
      db.prepare(`INSERT INTO ${table} (thread_id, agent_id, transport, engine, native_session_id, updated_at)
        VALUES (?, ?, 'claude-sdk', 'claude', ?, ?)`).run(
        handleValues[0],
        handleValues[1],
        handle!,
        handleValues[2]
      )
    }
    db.exec(
      'ALTER TABLE messages DROP COLUMN quote_json; DELETE FROM schema_migrations WHERE version = 41'
    )
    runPostCoreMigrations(db)
    expect(
      db.prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name = 'quote_json'").get()
    ).toBeDefined()
    expect(db.prepare('SELECT 1 FROM schema_migrations WHERE version = 41').get()).toBeDefined()
    expect(h.connectorRepo.native.findSession(msg, 'owner')).toBeUndefined()
    expect(h.connectorRepo.native.findSession(msg, 'collaborator')?.thread_id).toBe(
      preview.thread_id
    )
    expect(db.prepare('SELECT native_session_id FROM thread_agent_sessions').all()).toEqual([
      { native_session_id: 'collaborator-preview' }
    ])
    const groupMessage = createUserMessage(preview.thread_id, preview.agent_id, 'Native group')
    insertMessageRow(db, groupMessage)
    expect(
      db.prepare('SELECT 1 FROM woo_work_changes WHERE thread_id = ?').get(preview.thread_id)
    ).toBeUndefined()
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  })

  it('shows only a waiting status in the group and accepts tool approval from the Owner DM', async () => {
    const h = setupNativeGroup()
    const group = h.group({ threadId: 'omt_topic' })
    await h.router.handleInboundMessage(group)
    const native = h.connectorRepo.native.findSession(group, 'owner')!
    await h.router.nativeApprovals.request({
      kind: 'approval',
      requestId: 'approval',
      threadId: native.thread_id,
      messageId: 'local_turn_id',
      agentId: native.agent_id,
      createdAt: Date.now(),
      action: 'shell',
      title: 'Edit project file',
      detail: 'Private approval details',
      options: [{ id: 'yes', label: 'Allow once', kind: 'allow_once' }]
    })
    expect(h.sentCards).toHaveLength(2)
    const statusCard = h.sentCards.find(({ receiveId }) => receiveId === group.chatId)?.cardJson
    expect(JSON.parse(statusCard!)).toMatchObject({ schema: '2.0', config: { update_multi: true } })
    expect(h.sentCards.find(({ receiveId }) => receiveId === group.chatId)?.cardJson).toContain(
      'Waiting for owner approval'
    )
    expect(h.sentCards.find(({ receiveId }) => receiveId === group.chatId)?.cardJson).not.toContain(
      'Edit project file'
    )
    expect(h.sentCards.find(({ receiveId }) => receiveId === 'on_owner')?.cardJson).toContain(
      'Edit project file'
    )
    expect(h.connectorRepo.getProviderOverview('feishu').nativeGroupToolApprovals).toHaveLength(1)
    await h.router.handleInboundMessage(h.member({ text: '/allow', threadId: 'omt_topic' }))
    expect(h.respondToInteraction).not.toHaveBeenCalled()
    await h.router.handleInboundMessage(
      h.baseMsg({
        text: '/allow',
        parentId: 'om_out_1',
        chatType: 'p2p',
        chatId: 'oc_owner_dm',
        receivingBotId: h.otherProjectBot.id
      })
    )
    expect(h.respondToInteraction).toHaveBeenCalledWith(
      'approval',
      expect.objectContaining({ decision: 'allow_once' })
    )
  })
})

function setupWooDirectHarness() {
  const h = setupHarness(undefined, true)
  const owner = {
    botId: h.defaultBot.id,
    appId: h.defaultBot.externalAppId,
    idType: 'union_id',
    id: 'on_owner'
  } as const
  const dm = (overrides: Partial<NormalizedInboundMessage> = {}) =>
    h.baseMsg({
      chatType: 'p2p',
      chatId: 'oc_owner_dm',
      text: 'Check the release',
      ...overrides
    })
  const verify = () =>
    h.connectorRepo.upsertAllowlistEntry('feishu', {
      ...owner,
      source: 'qr_scan',
      verifiedWooAppId: owner.appId
    })
  const persistTurn = (origin?: Parameters<typeof createUserMessage>[7], internal = false) => {
    const db = h.database.db
    const request = createUserMessage(
      WOO_THREAD_ID,
      WOO_AGENT_ID,
      'Check the release',
      Date.now(),
      [],
      [],
      [],
      origin
    )
    const response = {
      ...createStreamingAgentMessage(WOO_THREAD_ID, WOO_AGENT_ID),
      status: 'done' as const,
      turnAnchor: internal,
      replyToMessageId: request.id,
      content: 'Release checked.'
    }
    insertMessageRow(db, request)
    insertMessageRow(db, response)
    db.prepare(`INSERT INTO woo_turns
      (id, request_message_id, response_message_id, source_message_id, state)
      VALUES (?, ?, ?, ?, 'finished')`).run(
      response.id,
      request.id,
      response.id,
      internal ? 'report-id' : null
    )
    return { request, response }
  }
  return { ...h, owner, dm, verify, persistTurn, wooDirect: h.wooDirect! }
}

describe('Woo Bot private Feishu connector', () => {
  it('submits Feishu text, files, and quotes to the same persisted Woo session used by Desktop', async () => {
    const h = setupWooDirectHarness()
    const db = h.database.db
    const broadcast = vi.fn()
    const runner = new ThreadTurnRunner({
      db,
      paths: h.paths,
      repository: h.repository,
      memoryStore: h.memoryStore,
      broadcast,
      getDaemonUrl: () => 'http://127.0.0.1:0',
      daemonToken: 'test-token',
      turnMcpCredentials: new TurnMcpCredentials()
    })
    vi.spyOn(runner, 'hasActiveTurnsInThread').mockReturnValue(true)
    const woo = new WooSessionService(db, h.paths, runner, broadcast, () => ({
      engine: 'claude',
      model: null,
      permissionMode: 'ask',
      reasoning: null
    }))
    h.submitWooMessage.mockImplementation(({ origin, replyToMessageId, ...input }) => {
      woo.send(input, origin, replyToMessageId)
    })
    h.verify()
    h.setWooOwner(h.owner)
    h.downloadResource.mockResolvedValue({
      bytes: Buffer.from('Release notes'),
      fileName: 'release.txt',
      mimeType: 'text/plain'
    })
    const desktop = woo.send({ content: 'Review the release' })!
    const first = h.dm({
      attachments: [{ kind: 'file', fileKey: 'file_release', fileName: 'release.txt' }]
    })
    await h.router.handleInboundMessage(first)
    await h.router.handleInboundMessage(h.dm({ parentId: first.messageId, text: 'What changed?' }))

    const messages = listThreadMessagesFromDb(db, desktop.threadId)
    expect(messages.map(({ content }) => content)).toEqual([
      'Review the release',
      'Check the release',
      'What changed?'
    ])
    const [, original, followup] = messages
    expect(original!.origin).toMatchObject({
      externalMessageId: first.messageId,
      wooDirectOwner: h.owner
    })
    expect(
      readFileSync(
        resolveThreadAttachmentPath(h.paths, WOO_THREAD_ID, original!.attachments![0]!.id),
        'utf8'
      )
    ).toBe('Release notes')
    expect(followup).toMatchObject({
      replyToMessageId: original!.id,
      quote: { scope: 'message', sourceMessageId: original!.id }
    })
    expect(db.prepare("SELECT COUNT(*) AS n FROM woo_turns WHERE state = 'queued'").get()?.n).toBe(
      3
    )
  })

  it('requires a verified, explicitly selected owner and handles pairing before submitting messages', async () => {
    const h = setupWooDirectHarness()
    h.verify()
    await h.router.handleInboundMessage(h.dm())
    expect(h.sentCards.at(-1)?.cardJson).toContain('verify your account')
    expect(h.submitWooMessage).not.toHaveBeenCalled()

    h.setWooOwner(h.owner)
    h.connectorRepo.upsertAllowlistEntry('feishu', { ...h.owner, source: 'manual' })
    await h.router.handleInboundMessage(h.dm())
    expect(h.submitWooMessage).not.toHaveBeenCalled()

    await h.router.handleInboundMessage(h.dm({ text: '654321' }))
    expect(h.connectorRepo.ensureProvider('feishu').allowlist[0]?.source).toBe('pairing_code')
    expect(h.submitWooMessage).not.toHaveBeenCalled()

    h.connectorRepo.upsertAllowlistEntry('feishu', {
      id: 'on_other',
      idType: 'union_id',
      source: 'qr_scan'
    })
    await h.router.handleInboundMessage(h.dm({ senderUnionId: 'on_other' }))
    await h.router.handleInboundMessage(h.dm({ senderType: 'unknown' }))
    h.setWooOwner({ ...h.owner, appId: 'cli_replaced' })
    await h.router.handleInboundMessage(h.dm())
    expect(h.submitWooMessage).not.toHaveBeenCalled()
    expect(h.sendUserMessage).not.toHaveBeenCalled()

    h.setWooOwner(h.owner)
    const message = h.dm()
    await Promise.all([
      h.router.handleInboundMessage(message),
      h.router.handleInboundMessage(message)
    ])
    expect(h.submitWooMessage).toHaveBeenCalledExactlyOnceWith({
      content: message.text,
      attachments: [],
      replyToMessageId: undefined,
      origin: {
        provider: 'feishu',
        senderTrustTier: 'owner',
        externalChatId: message.chatId,
        externalMessageId: message.messageId,
        wooDirectOwner: h.owner
      }
    })
    await h.router.handleInboundMessage(h.dm({ text: '/allow-session' }))
    expect(h.sentCards.at(-1)?.cardJson).toContain('Use Cowoo Desktop')
    expect(h.submitWooMessage).toHaveBeenCalledTimes(1)
  })

  it('echoes the linked reply once and resolves quotes to the stored Cowoo message', async () => {
    const h = setupWooDirectHarness()
    h.verify()
    h.setWooOwner(h.owner)
    const remoteRequest = h.dm()
    await h.router.handleInboundMessage(remoteRequest)
    const origin = h.submitWooMessage.mock.calls[0]![0].origin
    const { request, response } = h.persistTurn(origin)
    const internal = h.persistTurn(origin, true)
    const desktop = h.persistTurn()
    const otherRemoteRequest = h.dm()
    await h.router.handleInboundMessage(otherRemoteRequest)
    const otherRemote = h.persistTurn(h.submitWooMessage.mock.calls[1]![0].origin)

    expect(await h.wooDirect.reply(internal.request.id, internal.response.id)).toBe(false)
    expect(await h.wooDirect.reply(desktop.request.id, desktop.response.id)).toBe(false)
    expect(await h.wooDirect.reply(otherRemote.request.id, response.id)).toBe(false)
    expect(await h.wooDirect.reply(request.id, otherRemote.response.id)).toBe(false)
    expect(h.mockSendCard).not.toHaveBeenCalled()

    const setResponseAnchor = h.database.db.prepare(
      'UPDATE messages SET turn_anchor = ? WHERE id = ?'
    )
    setResponseAnchor.run(1, response.id)
    expect(await h.wooDirect.reply(request.id, response.id)).toBe(false)
    setResponseAnchor.run(0, response.id)

    expect(
      await Promise.all([
        h.wooDirect.reply(request.id, response.id),
        h.wooDirect.reply(request.id, response.id)
      ])
    ).toEqual([true, true])
    expect(await h.wooDirect.reply(request.id, response.id)).toBe(true)
    expect(await h.wooDirect.reply(otherRemote.request.id, response.id)).toBe(false)
    expect(h.mockSendCard).toHaveBeenCalledTimes(1)
    expect(
      h.database.db
        .prepare(`SELECT external_message_id, cowoo_message_id
        FROM connector_outbound_messages WHERE thread_id = ?`)
        .all(WOO_THREAD_ID)
    ).toEqual([{ external_message_id: 'om_out_1', cowoo_message_id: response.id }])
    expect(h.mockSendCard.mock.calls[0]?.[1]).toMatchObject({
      receiveId: remoteRequest.chatId,
      replyToMessageId: remoteRequest.messageId,
      idempotencyKey: response.id
    })

    h.connectorRepo.pruneOldRecords(Date.now() + 31 * 86_400_000)
    await h.router.handleInboundMessage(h.dm({ messageId: 'om_out_1' }))
    expect(h.submitWooMessage).toHaveBeenCalledTimes(2)
    await h.router.handleInboundMessage(h.dm({ parentId: 'om_out_1', text: 'What changed?' }))
    expect(h.submitWooMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        replyToMessageId: response.id,
        quote: {
          scope: 'message',
          sourceMessageId: response.id,
          parts: [{ messageId: response.id, text: response.content }]
        }
      })
    )
    expect(h.resolveMessageContent).not.toHaveBeenCalled()
    await h.router.handleInboundMessage(h.dm({ parentId: remoteRequest.messageId }))
    expect(h.submitWooMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        replyToMessageId: request.id,
        quote: {
          scope: 'message',
          sourceMessageId: request.id,
          parts: [{ messageId: request.id, text: request.content }]
        }
      })
    )
    await h.router.handleInboundMessage(h.dm({ chatId: 'oc_unrelated_dm', parentId: 'om_out_1' }))
    expect(h.sentCards.at(-1)?.cardJson).toContain('could not identify')
    expect(h.submitWooMessage).toHaveBeenCalledTimes(4)
  })

  it('downloads quoted Woo forwards only from the owner chat', async () => {
    const h = setupWooDirectHarness()
    h.verify()
    h.setWooOwner(h.owner)
    h.connectorRepo.updateProviderSettings('feishu', { autoReplyForwardedMessages: false })
    const parent = {
      messageId: 'om_parent',
      messageType: 'merge_forward',
      text: 'Release notes',
      attachments: [{ kind: 'file', fileKey: 'file_release', fileName: 'release.txt' }]
    } as const
    h.downloadResource.mockResolvedValue({
      bytes: Buffer.from('Release notes'),
      fileName: 'release.txt',
      mimeType: 'text/plain'
    })
    h.resolveMessageContent
      .mockResolvedValueOnce({ ...parent, chatId: 'oc_other' })
      .mockResolvedValueOnce({ ...parent, chatId: 'oc_owner_dm' })
    await h.router.handleInboundMessage(h.dm({ parentId: parent.messageId }))
    expect(h.downloadResource).not.toHaveBeenCalled()
    expect(h.submitWooMessage).not.toHaveBeenCalled()
    expect(h.sentCards.at(-1)?.cardJson).toContain('could not identify')
    await h.router.handleInboundMessage(h.dm({ parentId: parent.messageId }))
    expect(h.resolveMessageContent).toHaveBeenLastCalledWith(
      expect.anything(),
      parent.messageId,
      expect.objectContaining({ expectedChatId: 'oc_owner_dm' })
    )
    expect(h.submitWooMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        content: expect.stringContaining('> Release notes'),
        attachments: [expect.objectContaining({ name: 'release.txt' })]
      })
    )
  })

  it('asks for context when the parent is unknown and accepts a Feishu quote from the same chat', async () => {
    const h = setupWooDirectHarness()
    h.verify()
    h.setWooOwner(h.owner)
    h.resolveMessageContent.mockResolvedValueOnce(null).mockResolvedValueOnce({
      messageId: 'om_parent',
      messageType: 'text',
      text: 'Previous release',
      chatId: 'oc_owner_dm',
      attachments: []
    })
    await h.router.handleInboundMessage(h.dm({ parentId: 'om_parent' }))
    expect(h.submitWooMessage).not.toHaveBeenCalled()
    expect(h.sentCards.at(-1)?.cardJson).toContain('could not identify')

    await h.router.handleInboundMessage(h.dm({ parentId: 'om_parent' }))
    expect(h.submitWooMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        content: expect.stringContaining('> Previous release')
      })
    )
  })

  it('keeps a failed remote reply retryable and sends context if Feishu confirms the parent was recalled', async () => {
    const h = setupWooDirectHarness()
    h.verify()
    h.setWooOwner(h.owner)
    await h.router.handleInboundMessage(h.dm())
    const { request, response } = h.persistTurn(h.submitWooMessage.mock.calls[0]![0].origin)

    h.mockSendCard.mockRejectedValueOnce(new Error('Network unavailable'))
    expect(await h.wooDirect.reply(request.id, response.id)).toBe(false)
    expect(h.mockSendCard).toHaveBeenCalledTimes(1)

    h.connectorRepo.removeAllowlistEntry('feishu', h.owner.id)
    expect(await h.wooDirect.reply(request.id, response.id)).toBe(false)
    expect(h.mockSendCard).toHaveBeenCalledTimes(1)
    h.verify()

    h.mockSendCard.mockRejectedValueOnce(new FeishuApiError('Message recalled', { code: 230011 }))
    expect(await h.wooDirect.reply(request.id, response.id)).toBe(true)
    expect(h.mockSendCard).toHaveBeenCalledTimes(3)
    expect(h.mockSendCard.mock.calls[2]?.[1].replyToMessageId).toBeUndefined()
    expect(h.mockSendCard.mock.calls.every(([, card]) => card.idempotencyKey === response.id)).toBe(
      true
    )
    expect(h.sentCards.at(-1)?.cardJson).toContain('Check the release')
    expect(h.sentCards.at(-1)?.cardJson).toContain('Release checked.')
  })

  it('preserves project group and dedicated Agent Bot routing when Woo DMs are enabled', async () => {
    const h = setupWooDirectHarness()
    h.verify()
    h.setWooOwner(h.owner)
    h.connectorRepo.createBinding({
      provider: 'feishu',
      scope: 'project',
      projectId: h.project.id,
      threadId: null,
      externalChatId: 'oc_group_alpha',
      chatMode: 'thread',
      groupName: '[Cowoo] alpha',
      creatingBotId: h.defaultBot.id,
      warning: null
    })
    await h.router.handleInboundMessage(h.baseMsg())
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        targetAgentId: h.managerAgent.id,
        origin: expect.objectContaining({ senderTrustTier: 'owner' })
      })
    )
    await h.router.handleInboundMessage(h.dm({ receivingBotId: h.otherProjectBot.id }))
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        targetAgentId: h.otherProjectBot.agentId,
        origin: expect.objectContaining({ senderTrustTier: 'owner' })
      })
    )
    expect(h.submitWooMessage).not.toHaveBeenCalled()
  })
})
