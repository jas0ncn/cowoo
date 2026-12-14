import { ClaudeSdkAdapter } from '@cowoo/agent-engine'
import type {
  ConnectorProviderAdapter,
  ConnectorStreamHandlers,
  NormalizedInboundMessage
} from '@cowoo/connector'
import { CHIEF_THREAD_ID, type ChiefSettings, type Message } from '@cowoo/shared'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { ConnectorRepository } from '../connectors/connector-repository.js'
import { ConnectorSecretStore } from '../connectors/connector-secret-store.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { startDaemonServer, type RunningDaemon } from './daemon-http-server.js'

async function seedFeishu(home: string, secretStore: ConnectorSecretStore) {
  const secretCiphertext = await secretStore.encrypt('fixture-secret')
  const db = new CowooDatabase(resolveCowooPaths(home).dbFile)
  try {
    const repo = new ConnectorRepository(db.db)
    const bot = repo.upsertBot({
      provider: 'feishu',
      scope: 'global',
      agentId: null,
      defaultProjectId: null,
      externalAppId: 'cli_fixture',
      botName: 'Chief',
      botOpenId: 'ou_bot',
      domain: 'feishu',
      secretCiphertext,
      secretHint: 'fixture',
      status: 'connected',
      enabled: true,
      lastError: null,
      missingRequiredScopes: [],
      missingOptionalScopes: []
    })
    repo.upsertAllowlistEntry('feishu', {
      id: 'on_old_app',
      idType: 'union_id',
      source: 'pairing_code',
      verifiedChiefAppId: 'cli_previous'
    })
    repo.upsertAllowlistEntry('feishu', { id: 'on_manual', idType: 'union_id', source: 'manual' })
    return bot
  } finally {
    db.close()
  }
}

it('shares Chief history with the verified Feishu Owner and recovers replies without replaying turns', async () => {
  const home = await mkdtemp(join(tmpdir(), 'cowoo-chief-feishu-'))
  const secretStore = ConnectorSecretStore.forCowooHome(home, true)
  vi.stubEnv('COWOO_DAEMON_RUNTIME_FILE', join(home, 'daemon.json'))
  const runTurn = vi
    .spyOn(ClaudeSdkAdapter.prototype, 'runTurn')
    .mockImplementation(async function* () {
      yield { type: 'session_init', nativeSessionId: 'chief-test-session' }
      yield { type: 'message_delta', text: 'Completed the request' }
    })
  const streams: ConnectorStreamHandlers[] = []
  const sendCard = vi.fn<ConnectorProviderAdapter['sendCard']>().mockImplementation(async () => ({
    externalMessageId: `om_sent_${sendCard.mock.calls.length}`
  }))
  const adapter = {
    provider: 'feishu',
    fetchBotIdentity: async () => ({ botName: 'Chief', botOpenId: 'ou_bot' }),
    connectBotStream: async (_bot, _credentials, handlers) => {
      streams.push(handlers)
      handlers.onStatusChange('connected')
      return { close() {} }
    },
    sendCard
  } satisfies Partial<ConnectorProviderAdapter>
  let daemon: RunningDaemon | undefined
  const start = async () => {
    daemon = await startDaemonServer({
      cowooHome: home,
      connectors: {
        providers: [adapter as ConnectorProviderAdapter],
        secretStore: ConnectorSecretStore.forCowooHome(home, true)
      }
    })
  }
  const restart = async () => {
    await daemon!.close()
    daemon = undefined
    await start()
  }
  const request = (path: string, body?: unknown, method = body ? 'POST' : 'GET') =>
    fetch(`http://${daemon!.host}:${daemon!.port}${path}`, {
      method,
      headers: { Authorization: `Bearer ${daemon!.token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
  const readHistory = async (): Promise<Message[]> =>
    (await (await request('/api/chief/messages')).json()).messages
  const completedReply = (requestId: string) =>
    vi.waitFor(
      async () => {
        const response = (await readHistory()).find(
          (message) => message.senderType === 'agent' && message.replyToMessageId === requestId
        )
        expect(response?.status).toBe('done')
        return response!
      },
      { timeout: 5000 }
    )

  try {
    const bot = await seedFeishu(home, secretStore)
    const dm = (
      messageId: string,
      text: string,
      patch: Partial<NormalizedInboundMessage> = {}
    ): NormalizedInboundMessage => ({
      provider: 'feishu',
      receivingBotId: bot.id,
      messageId,
      chatId: 'oc_owner',
      chatType: 'p2p',
      senderType: 'user',
      senderUnionId: 'on_owner',
      text,
      rawText: text,
      mentions: [],
      attachments: [],
      createTimeMs: Date.now(),
      ...patch
    })
    await start()
    await vi.waitFor(() => expect(streams).toHaveLength(1))
    for (const senderUnionId of ['on_owner', 'on_other']) {
      const startPairing = await request('/api/connectors/feishu/pairing', {})
      expect(startPairing.status).toBe(201)
      const { pairing } = await startPairing.json()
      await streams[0]!.onMessage(dm(`om_pair_${senderUnionId}`, pairing.code, { senderUnionId }))
    }
    sendCard.mockClear()
    const { settings } = (await (await request('/api/settings/chief')).json()) as {
      settings: ChiefSettings
    }
    const owner = { botId: bot.id, appId: bot.externalAppId, idType: 'union_id', id: 'on_owner' }
    const runtimeSettings = { ...settings, engine: 'claude', projectDirectory: home }
    expect(
      (
        await request(
          '/api/settings/chief',
          {
            ...runtimeSettings,
            feishuOwner: { ...owner, id: 'on_old_app' }
          },
          'PUT'
        )
      ).status
    ).toBe(400)
    expect(
      (
        await request(
          '/api/settings/chief',
          {
            ...runtimeSettings,
            feishuOwner: owner
          },
          'PUT'
        )
      ).status
    ).toBe(200)
    const desktop = await request('/api/chief/messages', { content: 'Desktop request' })
    expect(desktop.status).toBe(201)
    const { userMessage: desktopMessage } = (await desktop.json()) as { userMessage: Message }
    await completedReply(desktopMessage.id)
    expect(sendCard).not.toHaveBeenCalled()

    const nonOwner = dm('om_other', 'Read private messages', {
      senderUnionId: 'on_other',
      chatId: 'oc_other'
    })
    await streams[0]!.onMessage(nonOwner)
    expect(sendCard).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      expect.objectContaining({
        receiveId: nonOwner.chatId,
        cardJson: expect.stringContaining('verify your account')
      })
    )
    expect((await readHistory()).map((message) => message.content)).not.toContain(nonOwner.text)
    expect(runTurn).toHaveBeenCalledTimes(1)
    sendCard.mockClear()

    sendCard.mockRejectedValueOnce(new Error('Simulated Feishu transport failure'))
    const first = dm('om_first', 'Feishu request')
    await streams[0]!.onMessage(first)
    const remoteMessage = (await readHistory()).find(
      (message) => message.origin?.externalMessageId === first.messageId
    )!
    expect(remoteMessage.threadId).toBe(CHIEF_THREAD_ID)
    expect(remoteMessage.threadId).toBe(desktopMessage.threadId)
    const firstReply = await completedReply(remoteMessage.id)
    const replyDestination = {
      receiveId: first.chatId,
      replyToMessageId: first.messageId,
      idempotencyKey: firstReply.id
    }
    await vi.waitFor(() =>
      expect(sendCard).toHaveBeenCalledExactlyOnceWith(
        expect.anything(),
        expect.objectContaining(replyDestination)
      )
    )

    await restart()
    await vi.waitFor(() => {
      expect(streams).toHaveLength(2)
      expect(sendCard).toHaveBeenCalledTimes(2)
    })
    expect(sendCard.mock.calls[1]?.[1]).toMatchObject(replyDestination)
    await streams[1]!.onMessage(first)
    expect(runTurn).toHaveBeenCalledTimes(2)

    const followUp = dm('om_follow_up', 'Feishu quotes the prior reply', { parentId: 'om_sent_2' })
    await streams[1]!.onMessage(followUp)
    const quoted = (await readHistory()).find(
      (message) => message.origin?.externalMessageId === followUp.messageId
    )!
    expect(quoted).toMatchObject({
      replyToMessageId: firstReply.id,
      quote: {
        sourceMessageId: firstReply.id,
        parts: [{ messageId: firstReply.id, text: firstReply.content }]
      }
    })
    await completedReply(quoted.id)
    await vi.waitFor(() => expect(sendCard).toHaveBeenCalledTimes(3))
    const desktopFollowUp = await request('/api/chief/messages', {
      content: 'Desktop quotes the Feishu message',
      quote: {
        scope: 'message',
        sourceMessageId: quoted.id,
        parts: [{ messageId: quoted.id, text: quoted.content }]
      }
    })
    expect(desktopFollowUp.status).toBe(201)
    const { userMessage: desktopQuote } = (await desktopFollowUp.json()) as { userMessage: Message }
    expect(desktopQuote.replyToMessageId).toBe(quoted.id)
    await completedReply(desktopQuote.id)

    await restart()
    await vi.waitFor(() => expect(streams).toHaveLength(3))
    await streams[2]!.onMessage(first)
    await streams[2]!.onMessage(followUp)
    expect(sendCard).toHaveBeenCalledTimes(3)
    expect(runTurn).toHaveBeenCalledTimes(4)
    expect(
      (await readHistory())
        .filter((message) => message.senderType === 'user')
        .map((message) => message.content)
    ).toEqual(['Desktop request', first.text, followUp.text, desktopQuote.content])

    expect(
      (
        await request(
          '/api/settings/chief',
          {
            ...runtimeSettings,
            feishuOwner: null
          },
          'PUT'
        )
      ).status
    ).toBe(200)
    await streams[2]!.onMessage(dm('om_after_unlink', 'Request after unlink'))
    expect(runTurn).toHaveBeenCalledTimes(4)
    expect(
      (await readHistory()).some(
        (message) => message.origin?.externalMessageId === 'om_after_unlink'
      )
    ).toBe(false)
  } finally {
    await daemon?.close()
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    await rm(home, { force: true, recursive: true })
  }
})
