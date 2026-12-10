import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BotCredentials, ConnectorProviderAdapter } from '@cowoo/connector'
import type { Message } from '@cowoo/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ConnectorOutboundRenderer } from './connector-outbound-renderer.js'
import { ConnectorRepository } from './connector-repository.js'

const tempDirs: string[] = []

afterEach(() => {
  vi.useRealTimers()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('connector-outbound-renderer', () => {
  it('streams throttled interactive cards, consumes Desktop prompt quote, resolves fallback speaker, and attaches .md on >26KB overflow', async () => {
    vi.useFakeTimers()
    const dir = mkdtempSync(join(tmpdir(), 'cowoo-outbound-'))
    tempDirs.push(dir)
    const paths = resolveCowooPaths(dir)
    const database = new CowooDatabase(paths.dbFile)
    const memoryStore = new AgentMemoryStore(paths)
    const repository = new ProjectRepository(database.db, paths, memoryStore)
    const connectorRepo = new ConnectorRepository(database.db)

    const { project, manager: managerAgent } = repository.createProjectWithManager(
      { name: 'gamma', repoPaths: [dir], defaultWorkspaceMode: 'local' },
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

    const sendCard = vi.fn(async (_c: BotCredentials, _i: unknown) => ({
      externalMessageId: 'om_card_1'
    }))
    const patchCard = vi.fn(async () => undefined)
    const uploadFile = vi.fn(async () => ({ fileKey: 'file_key_md_1' }))
    const sendFileMessage = vi.fn(async () => ({ externalMessageId: 'om_file_1' }))

    const mockAdapter = {
      provider: 'feishu',
      sendCard,
      patchCard,
      uploadFile,
      sendFileMessage,
      listChannelBots: vi.fn(async () => ['cli_default'])
    } as unknown as ConnectorProviderAdapter

    const renderer = new ConnectorOutboundRenderer({
      db: database.db,
      repository,
      connectorRepo,
      getAdapter: () => mockAdapter,
      getBotCredentials: async (bot) => ({
        appId: bot.externalAppId,
        appSecret: 'sec',
        domain: 'feishu'
      }),
      throttleMs: 1500
    })

    // Desktop user prompt (no origin) -> captured as Desktop quote.
    const desktopUserMsg: Message = {
      id: 'u1',
      threadId: thread.id,
      senderType: 'user',
      senderAgentId: null,
      targetAgentId: managerAgent.id,
      recipientAgentIds: [managerAgent.id],
      content: 'Investigate token refresh after sleep',
      steps: [],
      status: 'done',
      usage: null,
      createdAt: 1000,
      completedAt: 1000
    }
    renderer.handleDaemonEvent({ kind: 'message_created', message: desktopUserMsg })

    // Streaming agent message -> sends initial interactive card immediately.
    const streamingMsg: Message = {
      id: 'a1',
      threadId: thread.id,
      senderType: 'agent',
      senderAgentId: managerAgent.id,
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

    expect(sendCard).toHaveBeenCalledTimes(1)
    const firstCardJson = (sendCard.mock.calls[0]![1] as { cardJson: string }).cardJson
    expect(firstCardJson).toContain('💻 From Desktop: Investigate token refresh after sleep')
    expect(firstCardJson).toContain(`**🤖 @${managerAgent.name}**`)

    // Rapid tool events within 1.5s coalesce into a single throttled patchCard call.
    renderer.handleDaemonEvent({
      kind: 'agent_event',
      threadId: thread.id,
      messageId: 'a1',
      agentId: managerAgent.id,
      event: { type: 'tool_start', toolCallId: 't1', name: 'read_file' }
    })
    renderer.handleDaemonEvent({
      kind: 'agent_event',
      threadId: thread.id,
      messageId: 'a1',
      agentId: managerAgent.id,
      event: { type: 'tool_start', toolCallId: 't2', name: 'edit_file' }
    })
    expect(patchCard).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1500)
    expect(patchCard).toHaveBeenCalledTimes(1)
    expect(patchCard.mock.calls[0]![2] as string).toContain('Editing 1 file')

    // Finalize with >26KB content -> patches truncated card AND uploads/sends .md attachment.
    const hugeBody = Array.from({ length: 500 }, (_, i) => `Section ${i}: ${'a'.repeat(80)}`).join(
      '\n'
    )
    renderer.handleDaemonEvent({
      kind: 'message_updated',
      message: { ...streamingMsg, status: 'done', content: hugeBody, completedAt: 3000 }
    })
    await vi.advanceTimersByTimeAsync(10)

    expect(patchCard).toHaveBeenCalledTimes(2)
    expect(uploadFile).toHaveBeenCalledTimes(1)
    expect(sendFileMessage).toHaveBeenCalledTimes(1)

    // connector_auth interactions MUST NEVER be forwarded to Feishu.
    sendCard.mockClear()
    renderer.handleDaemonEvent({
      kind: 'interaction_requested',
      interaction: {
        requestId: 'req_auth',
        kind: 'connector_auth',
        threadId: thread.id,
        messageId: 'a1',
        agentId: managerAgent.id,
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

    // Published send_message reply fills the active turn anchor card without being overwritten on turn end.
    sendCard.mockClear()
    patchCard.mockClear()
    const anchorMsg: Message = { ...streamingMsg, id: 'a2', turnAnchor: true }
    renderer.handleDaemonEvent({ kind: 'message_created', message: anchorMsg })
    await vi.advanceTimersByTimeAsync(10)
    expect(sendCard).toHaveBeenCalledTimes(1)

    const publishedReply: Message = {
      ...anchorMsg,
      id: 'pub_1',
      turnAnchor: undefined,
      turnId: 'a2',
      status: 'done',
      content: 'Published answer via send_message',
      completedAt: 4000
    }
    renderer.handleDaemonEvent({ kind: 'message_created', message: publishedReply })
    await vi.advanceTimersByTimeAsync(10)
    expect(patchCard).toHaveBeenCalledTimes(1)
    expect(patchCard.mock.calls[0]![2] as string).toContain('Published answer via send_message')

    // Anchor turn completion must not clobber the published card.
    renderer.handleDaemonEvent({
      kind: 'message_updated',
      message: { ...anchorMsg, status: 'done', content: '', completedAt: 4001 }
    })
    await vi.advanceTimersByTimeAsync(10)
    expect(patchCard).toHaveBeenCalledTimes(1)

    renderer.dispose()
    database.close()
  })
})
