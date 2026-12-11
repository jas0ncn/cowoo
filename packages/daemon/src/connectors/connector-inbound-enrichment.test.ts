import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  FeishuApiError,
  type BotCredentials,
  type ConnectorProviderAdapter,
  type NormalizedInboundMessage
} from '@cowoo/connector'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { createUserMessage, insertMessageRow } from '../chat/messages/thread-message-store.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ConnectorInboundRouter } from './connector-inbound-router.js'
import { ConnectorRepository } from './connector-repository.js'

const tempDirs: string[] = []
const routersToDispose: ConnectorInboundRouter[] = []

afterEach(() => {
  for (const router of routersToDispose.splice(0)) router.dispose()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.useRealTimers()
})

function setupDmHarness(forwardBufferOptions?: {
  readonly mergeForwardWaitMs?: number
  readonly mediaSeedWaitMs?: number
}) {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-enrich-'))
  tempDirs.push(dir)
  const repoPath = join(dir, 'repo')
  mkdirSync(repoPath)
  const paths = resolveCowooPaths(join(dir, 'data'))
  const database = new CowooDatabase(paths.dbFile)
  const memoryStore = new AgentMemoryStore(paths)
  const repository = new ProjectRepository(database.db, paths, memoryStore)
  const connectorRepo = new ConnectorRepository(database.db)

  const { project, manager } = repository.createProjectWithManager(
    { name: 'alpha', repoPaths: [repoPath], defaultWorkspaceMode: 'local' },
    'claude'
  )

  const agentBot = connectorRepo.upsertBot({
    provider: 'feishu',
    scope: 'agent',
    agentId: manager.id,
    defaultProjectId: project.id,
    externalAppId: 'cli_agent_1',
    botName: 'Lead Bot',
    botOpenId: 'ou_bot_lead',
    domain: 'feishu',
    secretCiphertext: 'v1:x',
    secretHint: '••••1111',
    status: 'connected',
    enabled: true,
    lastError: null,
    missingRequiredScopes: [],
    missingOptionalScopes: []
  })

  connectorRepo.upsertAllowlistEntry('feishu', {
    id: 'on_owner',
    idType: 'union_id',
    displayName: 'Owner George',
    source: 'qr_scan',
    addedAt: 1
  })

  const sendUserMessage = vi.fn(() => ({
    userMessage: null,
    agentMessage: null,
    agentMessages: [],
    queuedItems: []
  }))

  const downloadResource = vi.fn(
    async (
      _creds: BotCredentials,
      input: {
        messageId: string
        candidateMessageIds?: readonly string[]
        fileKey: string
        type: 'image' | 'file'
      }
    ) => ({
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      fileName: `${input.fileKey}.png`,
      mimeType: 'image/png'
    })
  )

  const resolveMessageContent = vi.fn(
    async (_creds: BotCredentials, _messageId: string, _options?: unknown) => null
  )
  const sendCard = vi.fn(async () => ({ externalMessageId: 'om_out_1' }))

  const adapter = {
    provider: 'feishu',
    sendCard,
    downloadResource,
    resolveMessageContent
  } as unknown as ConnectorProviderAdapter

  const router = new ConnectorInboundRouter({
    db: database.db,
    paths,
    repository,
    connectorRepo,
    turnRunner: {
      sendUserMessage,
      abortThread: vi.fn(() => true),
      listThreadInteractions: () => [],
      listThreadHandoffs: () => [],
      respondToInteraction: vi.fn(async () => undefined),
      approveHandoff: vi.fn(),
      cancelHandoff: vi.fn(),
      hasActiveTurnsInThread: () => false
    },
    getAdapter: () => adapter,
    getBotCredentials: async () => ({
      appId: 'cli_agent_1',
      appSecret: 'secret',
      domain: 'feishu'
    }),
    consumePairingCode: () => false,
    broadcast: () => undefined,
    now: () => 1_700_000_000_000,
    forwardBufferOptions
  })
  routersToDispose.push(router)

  const dmMsg = (overrides: Partial<NormalizedInboundMessage> = {}): NormalizedInboundMessage => ({
    provider: 'feishu',
    receivingBotId: agentBot.id,
    messageId: 'om_dm_1',
    chatId: 'oc_dm_lead',
    chatType: 'p2p',
    messageType: 'text',
    senderType: 'user',
    senderOpenId: 'ou_owner',
    senderUnionId: 'on_owner',
    text: 'hello',
    rawText: 'hello',
    mentions: [],
    attachments: [],
    createTimeMs: 1_700_000_000_000,
    ...overrides
  })

  return {
    database,
    repository,
    connectorRepo,
    project,
    manager,
    agentBot,
    router,
    sendUserMessage,
    downloadResource,
    resolveMessageContent,
    sendCard,
    dmMsg
  }
}

describe('connector inbound merge_forward, forward buffer, and parent_id enrichment', () => {
  it('merges merge_forward + immediate follow-up into 1 turn, suppresses duplicate quote, and marks unavailable images without Feishu spam', async () => {
    const h = setupDmHarness({ mergeForwardWaitMs: 500, mediaSeedWaitMs: 300 })

    h.resolveMessageContent.mockResolvedValueOnce({
      messageId: 'om_mf_combo',
      messageType: 'merge_forward',
      text: '[Merged and Forwarded Messages]\n- **王杨旋**: 实验放到100吧 [Image]',
      senderLabel: 'George',
      senderOpenId: 'ou_owner',
      senderIsFallback: false,
      attachments: [
        {
          kind: 'image',
          fileKey: 'img_v3_blocked',
          sourceMessageId: 'om_child_1',
          candidateMessageIds: ['om_mf_combo', 'om_child_1']
        }
      ]
    })
    h.downloadResource.mockRejectedValueOnce(
      new FeishuApiError('Cross-chat restricted', { code: 234043, httpStatus: 400 })
    )

    // 1. User forwards merge_forward (buffered), then immediately replies with question.
    await h.router.handleInboundMessage(
      h.dmMsg({ messageId: 'om_mf_combo', messageType: 'merge_forward', text: '', rawText: '' })
    )
    expect(h.sendUserMessage).not.toHaveBeenCalled()

    await h.router.handleInboundMessage(
      h.dmMsg({
        messageId: 'om_reply_combo',
        parentId: 'om_mf_combo',
        text: '这都讲了啥'
      })
    )

    // Single turn, single remote fetch, single download attempt, zero Feishu error spam.
    expect(h.resolveMessageContent).toHaveBeenCalledTimes(1)
    expect(h.downloadResource).toHaveBeenCalledTimes(1)
    expect(h.downloadResource).toHaveBeenCalledWith(expect.anything(), {
      messageId: 'om_child_1',
      candidateMessageIds: ['om_mf_combo', 'om_child_1'],
      fileKey: 'img_v3_blocked',
      type: 'image'
    })
    expect(h.sendCard).not.toHaveBeenCalled()
    expect(h.sendUserMessage).toHaveBeenCalledTimes(1)

    const sent = h.sendUserMessage.mock.calls[0]![0] as { content: string }
    expect(sent.content).toContain('[Merged and Forwarded Messages]')
    expect(sent.content).toContain('- **王杨旋**: 实验放到100吧 [Image (unavailable)]')
    expect(sent.content).toContain('\n\n这都讲了啥')
    expect(sent.content).toContain('Feishu cross-chat restrictions')
    // Duplicate quote block suppressed because parentId === merged seed ID.
    expect(sent.content).not.toContain('> [Replying to')
    h.database.close()
  })

  it('flushes standalone merge_forward after grace window when no follow-up arrives', async () => {
    const h = setupDmHarness({ mergeForwardWaitMs: 40, mediaSeedWaitMs: 30 })
    h.resolveMessageContent.mockResolvedValueOnce({
      messageId: 'om_mf_solo',
      messageType: 'merge_forward',
      text: '[Merged and Forwarded Messages]\n- **Alice**: 检查截图\n- **Alice**: [Image]',
      attachments: [
        {
          kind: 'image',
          fileKey: 'img_child_1',
          sourceMessageId: 'om_child_img',
          candidateMessageIds: ['om_mf_solo', 'om_child_img']
        }
      ]
    })

    await h.router.handleInboundMessage(
      h.dmMsg({ messageId: 'om_mf_solo', messageType: 'merge_forward', text: '', rawText: '' })
    )
    expect(h.sendUserMessage).not.toHaveBeenCalled()

    await vi.waitFor(() => expect(h.sendUserMessage).toHaveBeenCalledTimes(1))
    const sent = h.sendUserMessage.mock.calls[0]![0] as {
      content: string
      attachments?: readonly { name: string }[]
    }
    expect(sent.content).toContain('[Merged and Forwarded Messages]')
    expect(sent.content).toContain('检查截图')
    expect(sent.attachments).toHaveLength(1)
    h.database.close()
  })

  it('degrades gracefully when merge_forward remote fetch fails', async () => {
    const h = setupDmHarness({ mergeForwardWaitMs: 0 })
    h.resolveMessageContent.mockRejectedValueOnce(new Error('network error'))

    await h.router.handleInboundMessage(
      h.dmMsg({ messageId: 'om_mf_fail', messageType: 'merge_forward', text: '', rawText: '' })
    )

    expect(h.sendUserMessage).toHaveBeenCalledTimes(1)
    const sent = h.sendUserMessage.mock.calls[0]![0] as { content: string }
    expect(sent.content).toBe('[Merged and Forwarded Message]')
    h.database.close()
  })

  it('uses local SQLite parent first, falls back remotely for missing/legacy parent, and avoids User (ou_...) quote headers', async () => {
    const h = setupDmHarness({ mergeForwardWaitMs: 0 })
    const directThread = h.repository.getOrCreateDirectThread(h.project.id, h.manager.id)!

    // 1. Local parent -> zero remote API calls.
    insertMessageRow(
      h.database.db,
      createUserMessage(
        directThread.id,
        h.manager.id,
        'Local message about login bug',
        1_700_000_000_000,
        [],
        [],
        [h.manager.id],
        { provider: 'feishu', externalMessageId: 'om_local_parent', externalChatId: 'oc_dm_lead' }
      )
    )
    await h.router.handleInboundMessage(
      h.dmMsg({
        messageId: 'om_reply_local',
        parentId: 'om_local_parent',
        text: '你能读到这里的消息吗'
      })
    )
    expect(h.resolveMessageContent).not.toHaveBeenCalled()
    expect((h.sendUserMessage.mock.calls[0]![0] as { content: string }).content).toBe(
      '> [Replying to message]\n> Local message about login bug\n\n你能读到这里的消息吗'
    )

    // 2. Legacy unexpanded placeholder -> fetches remotely and passes identity cache options.
    insertMessageRow(
      h.database.db,
      createUserMessage(
        directThread.id,
        h.manager.id,
        'Merged and Forwarded Message',
        1_700_000_000_100,
        [],
        [],
        [h.manager.id],
        { provider: 'feishu', externalMessageId: 'om_legacy_mf', externalChatId: 'oc_dm_lead' }
      )
    )
    h.resolveMessageContent.mockResolvedValueOnce({
      messageId: 'om_legacy_mf',
      messageType: 'merge_forward',
      text: '[Merged and Forwarded Messages]\n- **Alice**: 原群聊第1条',
      senderLabel: 'Alice',
      senderIsFallback: false,
      attachments: [
        {
          kind: 'image',
          fileKey: 'img_quoted_1',
          sourceMessageId: 'om_quoted_child',
          candidateMessageIds: ['om_legacy_mf', 'om_quoted_child']
        }
      ]
    })
    await h.router.handleInboundMessage(
      h.dmMsg({
        messageId: 'om_reply_legacy',
        parentId: 'om_legacy_mf',
        text: '你能读到这里的消息吗'
      })
    )
    expect(h.resolveMessageContent).toHaveBeenCalledWith(
      expect.anything(),
      'om_legacy_mf',
      expect.objectContaining({
        knownNamesById: new Map([
          ['on_owner', 'Owner George'],
          ['ou_owner', 'Owner George']
        ])
      })
    )
    expect((h.sendUserMessage.mock.calls[1]![0] as { content: string }).content).toContain(
      '> [Replying to Alice]'
    )

    // 3. Remote fallback sender for self-quote -> "your earlier message" (never "User (ou_...)").
    h.resolveMessageContent.mockResolvedValueOnce({
      messageId: 'om_older_self',
      messageType: 'text',
      text: 'Earlier note',
      senderLabel: 'User (ou_owner…)',
      senderOpenId: 'ou_owner',
      senderIsFallback: true,
      attachments: []
    })
    await h.router.handleInboundMessage(
      h.dmMsg({ messageId: 'om_reply_self', parentId: 'om_older_self', text: 'check this' })
    )
    expect((h.sendUserMessage.mock.calls[2]![0] as { content: string }).content).toBe(
      '> [Replying to your earlier message]\n> Earlier note\n\ncheck this'
    )

    // 4. Remote fallback sender for another user -> generic "> [Replying to message]".
    h.resolveMessageContent.mockResolvedValueOnce({
      messageId: 'om_older_other',
      messageType: 'text',
      text: 'Colleague note',
      senderLabel: 'User (ou_other…)',
      senderOpenId: 'ou_other',
      senderIsFallback: true,
      attachments: []
    })
    await h.router.handleInboundMessage(
      h.dmMsg({ messageId: 'om_reply_other', parentId: 'om_older_other', text: 'thoughts?' })
    )
    expect((h.sendUserMessage.mock.calls[3]![0] as { content: string }).content).toBe(
      '> [Replying to message]\n> Colleague note\n\nthoughts?'
    )
    h.database.close()
  })

  it('skips redundant quoting when parentId equals rootId in a project topic-message group', async () => {
    const h = setupDmHarness({ mergeForwardWaitMs: 0 })
    h.connectorRepo.createBinding({
      provider: 'feishu',
      scope: 'project',
      projectId: h.project.id,
      threadId: null,
      externalChatId: 'oc_topic_group',
      chatMode: 'thread',
      groupName: '[Cowoo] alpha',
      creatingBotId: h.agentBot.id,
      warning: null
    })

    await h.router.handleInboundMessage(
      h.dmMsg({
        messageId: 'om_topic_reply',
        chatId: 'oc_topic_group',
        chatType: 'group',
        rootId: 'om_topic_root',
        parentId: 'om_topic_root',
        text: 'follow up in topic'
      })
    )

    expect(h.resolveMessageContent).not.toHaveBeenCalled()
    expect((h.sendUserMessage.mock.calls[0]![0] as { content: string }).content).toBe(
      'follow up in topic'
    )
    h.database.close()
  })
})
