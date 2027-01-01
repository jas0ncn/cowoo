import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  FeishuApiError,
  normalizeFeishuMessageEvent,
  type BotCredentials,
  type ConnectorProviderAdapter,
  type NormalizedInboundMessage
} from '@cowoo/connector'
import type { MessageOrigin } from '@cowoo/shared'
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

  const sendUserMessage = vi.fn(
    (_input: { threadId: string; content: string; origin?: MessageOrigin }) => ({
      userMessage: null,
      agentMessage: null,
      agentMessages: [],
      queuedItems: []
    })
  )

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

  const resolveMessageContent = vi.fn<
    NonNullable<ConnectorProviderAdapter['resolveMessageContent']>
  >(async () => null)
  const getChatInfo = vi.fn<NonNullable<ConnectorProviderAdapter['getChatInfo']>>(async () => ({}))
  const sendCard = vi.fn(async () => ({ externalMessageId: 'om_out_1' }))

  const adapter = {
    provider: 'feishu',
    sendCard,
    getChatInfo,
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
    getChatInfo,
    downloadResource,
    resolveMessageContent,
    sendCard,
    dmMsg
  }
}

function sharedCard(botId: string) {
  return normalizeFeishuMessageEvent(botId, {
    sender: { sender_type: 'user', sender_id: { open_id: 'ou_owner', union_id: 'on_owner' } },
    message: {
      message_id: 'om_card',
      chat_id: 'oc_dm_lead',
      chat_type: 'p2p',
      message_type: 'share_chat',
      content: JSON.stringify({ chat_id: 'oc_shared' }),
      create_time: '1700000000000'
    }
  })!
}

describe('inbound shared group cards', () => {
  it.each([undefined, 'om_card'])(
    'delivers one turn for an immediate follow-up (parent %s)',
    async (parentId) => {
      vi.useFakeTimers()
      const h = setupDmHarness()
      h.getChatInfo.mockResolvedValueOnce({ name: '  Design team  ' })
      await h.router.handleInboundMessage(sharedCard(h.agentBot.id))
      await vi.advanceTimersByTimeAsync(1_500)
      expect(h.sendUserMessage).not.toHaveBeenCalled()
      expect(h.getChatInfo).not.toHaveBeenCalled()
      await h.router.handleInboundMessage(h.dmMsg({ parentId, text: 'Summarize the discussion.' }))
      await vi.advanceTimersByTimeAsync(3_000)
      expect(h.getChatInfo).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'oc_shared')
      expect(h.resolveMessageContent).not.toHaveBeenCalled()
      expect(h.sendUserMessage).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          content: '[Shared chat] Design team (chat_id: oc_shared)\n\nSummarize the discussion.',
          origin: expect.objectContaining({
            externalChatId: 'oc_dm_lead',
            externalMessageId: 'om_dm_1'
          })
        })
      )
      h.database.close()
    }
  )

  it('flushes the card with its ID on lookup failure and quotes it locally for a late reply', async () => {
    vi.useFakeTimers()
    const h = setupDmHarness()
    h.connectorRepo.updateProviderSettings('feishu', { autoReplyForwardedMessages: false })
    h.getChatInfo.mockRejectedValueOnce(new Error('Access denied'))
    await h.router.handleInboundMessage(sharedCard(h.agentBot.id))
    await vi.advanceTimersByTimeAsync(2_000)
    expect(h.sendUserMessage).toHaveBeenCalledTimes(1)
    const sent = h.sendUserMessage.mock.calls[0]![0]
    expect(sent.content).toBe('[Shared chat] (chat_id: oc_shared)')
    insertMessageRow(
      h.database.db,
      createUserMessage(
        sent.threadId,
        h.manager.id,
        sent.content,
        1_700_000_000_000,
        [],
        [],
        [h.manager.id],
        sent.origin
      )
    )
    await h.router.handleInboundMessage(h.dmMsg({ parentId: 'om_card', text: 'Which group?' }))
    expect(h.resolveMessageContent).not.toHaveBeenCalled()
    expect(h.getChatInfo).toHaveBeenCalledTimes(1)
    expect(h.sendUserMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        content: '> [Replying to message]\n> [Shared chat] (chat_id: oc_shared)\n\nWhich group?'
      })
    )
    h.database.close()
  })

  it('recovers a legacy placeholder from the remote parent and resolves the shared group name', async () => {
    const h = setupDmHarness()
    const thread = h.repository.getOrCreateDirectThread(h.project.id, h.manager.id)!
    insertMessageRow(
      h.database.db,
      createUserMessage(
        thread.id,
        h.manager.id,
        '[Shared chat]',
        1_700_000_000_000,
        [],
        [],
        [h.manager.id],
        { provider: 'feishu', externalChatId: 'oc_dm_lead', externalMessageId: 'om_card' }
      )
    )
    h.resolveMessageContent.mockResolvedValueOnce({
      ...sharedCard(h.agentBot.id),
      messageType: 'share_chat',
      senderLabel: 'George'
    })
    h.getChatInfo.mockResolvedValueOnce({ name: 'Design team' })
    await h.router.handleInboundMessage(h.dmMsg({ parentId: 'om_card', text: 'Any updates?' }))
    expect(h.getChatInfo).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'oc_shared')
    expect(h.sendUserMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        content:
          '> [Replying to George]\n> [Shared chat] Design team (chat_id: oc_shared)\n\nAny updates?'
      })
    )
    h.database.close()
  })
})

describe('connector inbound merge_forward, forward buffer, and parent_id enrichment', () => {
  it('defaults legacy settings to on and preserves sibling preferences in both directions', () => {
    const h = setupDmHarness()
    const settings = () => h.connectorRepo.ensureProvider('feishu').settings
    expect(settings().autoReplyForwardedMessages).toBe(true)
    h.connectorRepo.updateProviderSettings('feishu', {
      mentionFreeGroupReplies: true,
      nativeGroupAccessPolicy: 'approve_per_request'
    })
    h.connectorRepo.updateProviderSettings('feishu', { autoReplyForwardedMessages: false })
    expect(settings()).toMatchObject({
      mentionFreeGroupReplies: true,
      nativeGroupAccessPolicy: 'approve_per_request',
      autoReplyForwardedMessages: false
    })
    h.connectorRepo.updateProviderSettings('feishu', { mentionFreeGroupReplies: false })
    expect(settings().autoReplyForwardedMessages).toBe(false)
    h.database.close()
  })

  it('still delivers standalone media and ordinary text when forward replies are disabled', async () => {
    const h = setupDmHarness({ mediaSeedWaitMs: 0 })
    h.connectorRepo.updateProviderSettings('feishu', { autoReplyForwardedMessages: false })
    await h.router.handleInboundMessage(
      h.dmMsg({
        messageType: 'image',
        text: '',
        rawText: '',
        attachments: [{ kind: 'image', fileKey: 'img_single' }]
      })
    )
    await h.router.handleInboundMessage(h.dmMsg({ messageId: 'om_text' }))
    expect(h.sendUserMessage).toHaveBeenCalledTimes(2)
    expect(h.sendUserMessage.mock.calls[0]![0]).toMatchObject({ attachments: [{ kind: 'image' }] })
    expect(h.sendUserMessage.mock.calls[1]![0].content).toBe('hello')
    h.database.close()
  })

  it('reads the latest setting at expiry and drops consecutive forwards drained by /status', async () => {
    const h = setupDmHarness({ mergeForwardWaitMs: 500 })
    const forward = (messageId: string) =>
      h.router.handleInboundMessage(
        h.dmMsg({ messageId, messageType: 'merge_forward', text: '', rawText: '' })
      )
    vi.useFakeTimers()
    try {
      await forward('first')
      h.connectorRepo.updateProviderSettings('feishu', { autoReplyForwardedMessages: false })
      await vi.advanceTimersByTimeAsync(501)
      await forward('second')
      await forward('third')
      await h.router.handleInboundMessage(h.dmMsg({ messageId: 'status', text: '/status' }))
      expect(h.sendCard).toHaveBeenCalledTimes(1)
      expect(h.sendUserMessage).not.toHaveBeenCalled()
      expect(h.resolveMessageContent).not.toHaveBeenCalled()
      await forward('fourth')
      h.connectorRepo.updateProviderSettings('feishu', { autoReplyForwardedMessages: true })
      await vi.advanceTimersByTimeAsync(501)
      expect(h.sendUserMessage).toHaveBeenCalledTimes(1)
      expect(h.resolveMessageContent).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
      h.database.close()
    }
  })

  it.each([true, false])(
    'merges merge_forward + immediate follow-up into 1 turn, suppresses duplicate quote, and marks unavailable images without Feishu spam (auto-reply %s)',
    async (autoReplyForwardedMessages) => {
      const h = setupDmHarness({ mergeForwardWaitMs: 500, mediaSeedWaitMs: 300 })
      h.connectorRepo.updateProviderSettings('feishu', { autoReplyForwardedMessages })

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
    }
  )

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

  it.each([true, false])(
    'recovers a silent root only when creating the topic (existing link %s)',
    async (existing) => {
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

      h.connectorRepo.updateProviderSettings('feishu', { autoReplyForwardedMessages: false })
      const root = h.dmMsg({
        messageId: 'om_topic_root',
        chatId: 'oc_topic_group',
        chatType: 'group',
        messageType: 'merge_forward',
        text: '',
        rawText: ''
      })
      await h.router.handleInboundMessage(root)
      expect(
        h.connectorRepo.getThreadLinkByExternalKey('feishu', root.chatId, root.messageId)
      ).toBeNull()
      expect(h.sendUserMessage).not.toHaveBeenCalled()
      if (existing) {
        const thread = h.repository.createThread({
          projectId: h.project.id,
          title: 'Existing topic',
          workspaceMode: 'local'
        })
        h.connectorRepo.upsertThreadLink({
          provider: 'feishu',
          externalChatId: root.chatId,
          externalThreadKey: root.messageId,
          threadId: thread.id,
          rootMessageId: root.messageId,
          lastAddressedAgentId: null
        })
      }
      h.resolveMessageContent.mockResolvedValueOnce({
        messageId: root.messageId,
        messageType: 'merge_forward',
        text: 'Original notes',
        attachments: [{ kind: 'image', fileKey: 'img_root' }]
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

      if (!existing) {
        expect(h.sendUserMessage.mock.calls.at(-1)![0].content).toContain('Original notes')
        expect(h.downloadResource).toHaveBeenCalledTimes(1)
        await h.router.handleInboundMessage(
          h.dmMsg({
            messageId: 'another',
            chatId: root.chatId,
            chatType: 'group',
            rootId: root.messageId,
            parentId: root.messageId,
            text: 'follow up in topic'
          })
        )
      }
      expect(h.resolveMessageContent).toHaveBeenCalledTimes(existing ? 0 : 1)
      expect((h.sendUserMessage.mock.calls.at(-1)![0] as { content: string }).content).toBe(
        'follow up in topic'
      )
      h.database.close()
    }
  )
})
