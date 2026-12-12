import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  BotCredentials,
  ConnectorProviderAdapter,
  NormalizedInboundMessage
} from '@cowoo/connector'
import type { PendingAskUserInteraction } from '@cowoo/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { createUserMessage, insertMessageRow } from '../chat/messages/thread-message-store.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ConnectorInboundRouter } from './connector-inbound-router.js'
import { ConnectorRepository } from './connector-repository.js'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function setupHarness(initialNow = 1_700_000_000_000) {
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
    botName: 'Cowoo Chief',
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
  let activePairingCode: string | null = '654321'

  const sendUserMessage = vi.fn(() => ({
    userMessage: null,
    agentMessage: null,
    agentMessages: [],
    queuedItems: []
  }))
  const respondToInteraction = vi.fn(async () => undefined)
  const abortThread = vi.fn(() => true)

  const mockAdapter = {
    provider: 'feishu',
    sendCard: vi.fn(
      async (_creds: BotCredentials, input: { cardJson: string; receiveId: string }) => {
        sentCards.push({ cardJson: input.cardJson, receiveId: input.receiveId })
        return { externalMessageId: `om_out_${sentCards.length}` }
      }
    )
  } as unknown as ConnectorProviderAdapter

  const router = new ConnectorInboundRouter({
    db: database.db,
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
      hasActiveTurnsInThread: () => false
    },
    getAdapter: () => mockAdapter,
    getBotCredentials: async (bot) => ({
      appId: bot.externalAppId,
      appSecret: 'sec',
      domain: 'feishu'
    }),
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
    rawText: 'hello team',
    mentions: [],
    attachments: [],
    createTimeMs: currentNow,
    ...overrides
  })

  return {
    database,
    repository,
    connectorRepo,
    project,
    managerAgent,
    qaAgent,
    defaultBot,
    otherProjectBot,
    router,
    sentCards,
    sendUserMessage,
    respondToInteraction,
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

    // 6-digit pairing code DM to Chief Bot adds union_id to allowlist.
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
    expect(h.sentCards.at(-1)?.cardJson).toContain('Cowoo Chief Bot')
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

  it('routes new Chief topics to the Lead despite a name collision and continues the explicitly addressed agent', async () => {
    const h = setupHarness()
    h.connectorRepo.upsertAllowlistEntry('feishu', {
      id: 'on_owner',
      idType: 'union_id',
      source: 'qr_scan'
    })
    h.repository.createAgent({
      scope: 'project',
      projectId: h.project.id,
      name: 'Cowoo Chief',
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
    const chief = { openId: h.defaultBot.botOpenId, name: 'Cowoo Chief', key: '@_user_1' }
    await h.router.handleInboundMessage(
      h.baseMsg({
        messageId: 'om_topic',
        threadId: 'omt_topic',
        text: '@Cowoo Chief start',
        mentions: [chief]
      })
    )
    const thread = h.connectorRepo.getThreadLinkByExternalKey(
      'feishu',
      'oc_group_alpha',
      'omt_topic'
    )
    expect(thread?.threadId).toBeTruthy()
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        threadId: thread?.threadId,
        targetAgentIds: [h.managerAgent.id]
      })
    )

    await h.router.handleInboundMessage(
      h.baseMsg({
        threadId: 'omt_topic',
        text: 'review this',
        mentions: [{ openId: agentBot.botOpenId, name: 'QA Bot', key: '@_user_2' }]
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
        text: '@Cowoo Chief continue',
        mentions: [chief]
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
      text: '@Cowoo Chief continue',
      mentions: [{ openId: h.defaultBot.botOpenId, name: 'Cowoo Chief', key: '@_user_1' }]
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
    await h.router.handleInboundMessage(
      h.baseMsg({ messageId: 'om_arch_1', text: 'still working?' })
    )
    expect(h.sendUserMessage).not.toHaveBeenCalled()
    expect(h.sentCards.at(-1)?.cardJson).toContain('archived in Cowoo')

    await h.router.handleInboundMessage(h.baseMsg({ messageId: 'om_arch_status', text: '/status' }))
    expect(h.sentCards.at(-1)?.cardJson).toContain('archived')
    h.database.close()
  })
})
