import {
  FeishuApiError,
  fitFeishuCardContent,
  type NormalizedInboundAttachment,
  type NormalizedInboundMessage
} from '@cowoo/connector'
import {
  WOO_AGENT_ID,
  WOO_THREAD_ID,
  sameWooDirectOwner,
  MessageOriginSchema,
  type WooDirectOwner,
  type ConnectorProviderId,
  type MessageOrigin,
  type MessageQuote,
  type SendWooMessageInput
} from '@cowoo/shared'
import type { InboundDispatchBatch } from './connector-forward-buffer.js'
import {
  buildKnownNamesById,
  enrichAndDownloadInboundMessage
} from './connector-inbound-enrichment.js'
import { sendConnectorReplyNotice } from './connector-inbound-interactions.js'
import type { ConnectorInboundRouterDeps } from './connector-inbound-router.js'
import type { ConnectorBotRecord } from './connector-repository.js'

export interface WooDirectBridge {
  readonly getOwner: (provider: ConnectorProviderId) => WooDirectOwner | null | undefined
  readonly setOwner?: (
    provider: ConnectorProviderId,
    owner: WooDirectOwner | undefined,
    shouldUpdate?: (current: WooDirectOwner | null | undefined) => boolean
  ) => Promise<void>
  readonly submitMessage: (
    input: SendWooMessageInput & {
      readonly origin: MessageOrigin
      readonly replyToMessageId?: string
    }
  ) => void | Promise<void>
}

const BINDING_GUIDE =
  'To chat with Woo here, verify your account by QR scan or a 6-digit pairing code in Cowoo Desktop (Settings → Connectors → Feishu).'

function quoteExcerpt(content: string, maxLength: number): string {
  const normalized = content.trim()
  return normalized.length > maxLength ? normalized.slice(0, maxLength).trimEnd() + '…' : normalized
}

export class ConnectorWooDirect {
  private readonly sending = new Map<string, Promise<boolean>>()

  constructor(
    private readonly deps: Pick<
      ConnectorInboundRouterDeps,
      'db' | 'paths' | 'connectorRepo' | 'getAdapter' | 'getBotCredentials'
    >,
    private readonly bridge: WooDirectBridge
  ) {}

  private verifiedOwner(bot: ConnectorBotRecord): WooDirectOwner | null {
    const { connectorRepo } = this.deps
    const owner = this.bridge.getOwner(bot.provider)
    if (
      !owner ||
      owner.botId !== bot.id ||
      owner.appId !== bot.externalAppId ||
      bot.scope !== 'global' ||
      !bot.enabled
    )
      return null
    return connectorRepo.canSelectWooDirectOwner(bot.provider, owner) ? owner : null
  }

  matchSender(bot: ConnectorBotRecord, msg: NormalizedInboundMessage): WooDirectOwner | null {
    if (msg.chatType !== 'p2p' || msg.senderType !== 'user' || bot.provider !== msg.provider)
      return null
    const owner = this.verifiedOwner(bot)
    if (!owner) return null
    const senderId = owner.idType === 'union_id' ? msg.senderUnionId : msg.senderOpenId
    return owner.id === senderId ? owner : null
  }

  async guide(bot: ConnectorBotRecord, msg: NormalizedInboundMessage): Promise<void> {
    if (msg.senderType === 'user' && this.deps.connectorRepo.ensureProvider(msg.provider).enabled)
      await sendConnectorReplyNotice(this.deps, bot, msg, BINDING_GUIDE)
  }

  async receive(bot: ConnectorBotRecord, batch: InboundDispatchBatch): Promise<void> {
    const { db, paths, connectorRepo } = this.deps
    const msg = batch.primaryMessage
    const owner = this.matchSender(bot, msg)
    if (!owner) {
      await this.guide(bot, msg)
      return
    }
    let extraAttachments: readonly NormalizedInboundAttachment[] | undefined
    const knownNamesById = buildKnownNamesById(
      connectorRepo.ensureProvider(msg.provider).allowlist,
      msg
    )
    const seeds = batch.seedMessages.filter((seed) => this.matchSender(bot, seed))
    const adapter = this.deps.getAdapter(msg.provider)
    const credentials = adapter ? await this.deps.getBotCredentials(bot) : null
    const parentId =
      msg.parentId &&
      msg.parentId !== msg.messageId &&
      !seeds.some((seed) => seed.messageId === msg.parentId)
        ? msg.parentId
        : undefined
    let quote = ''
    let structuredQuote: MessageQuote | undefined
    let replyToMessageId: string | undefined
    if (parentId) {
      const localParent = db
        .prepare(`
        SELECT id, content FROM messages WHERE thread_id = ? AND sender_type = 'user'
          AND status = 'done' AND turn_anchor = 0
          AND json_extract(origin_json, '$.provider') = ?
          AND json_extract(origin_json, '$.externalChatId') = ?
          AND json_extract(origin_json, '$.externalMessageId') = ?
          AND json_extract(origin_json, '$.wooDirectOwner.botId') = ?
          AND json_extract(origin_json, '$.wooDirectOwner.appId') = ?
          AND json_extract(origin_json, '$.wooDirectOwner.idType') = ?
          AND json_extract(origin_json, '$.wooDirectOwner.id') = ?
        UNION ALL
        SELECT response.id, response.content
        FROM connector_outbound_messages mapped
        JOIN messages response ON response.id = mapped.cowoo_message_id
        JOIN woo_turns turn ON turn.response_message_id = response.id AND turn.source_message_id IS NULL
        JOIN messages request ON request.id = turn.request_message_id
        WHERE response.thread_id = ? AND response.status = 'done' AND response.turn_anchor = 0
          AND mapped.provider = ?
          AND mapped.external_message_id = ? AND mapped.bot_id = ?
          AND json_extract(request.origin_json, '$.wooDirectOwner.appId') = ?
          AND json_extract(request.origin_json, '$.wooDirectOwner.idType') = ?
          AND json_extract(request.origin_json, '$.wooDirectOwner.id') = ?
          AND json_extract(request.origin_json, '$.externalChatId') = ?
        LIMIT 1
      `)
        .get(
          WOO_THREAD_ID,
          msg.provider,
          msg.chatId,
          parentId,
          bot.id,
          owner.appId,
          owner.idType,
          owner.id,
          WOO_THREAD_ID,
          msg.provider,
          parentId,
          bot.id,
          owner.appId,
          owner.idType,
          owner.id,
          msg.chatId
        ) as { id: string; content: string } | undefined
      if (localParent) {
        replyToMessageId = localParent.id
        quote = quoteExcerpt(localParent.content, 1600)
        if (quote && localParent.content.length <= 1600) {
          structuredQuote = {
            scope: 'message',
            sourceMessageId: localParent.id,
            parts: [{ messageId: localParent.id, text: localParent.content }]
          }
        }
      } else if (credentials && adapter?.resolveMessageContent) {
        const remote = await adapter
          .resolveMessageContent(credentials, parentId, {
            expectedChatId: msg.chatId,
            knownNamesById
          })
          .catch(() => null)
        if (remote?.chatId === msg.chatId) {
          quote = quoteExcerpt(remote.text, 1600)
          extraAttachments = remote.attachments
        }
      }
      if (!replyToMessageId && !quote) {
        await sendConnectorReplyNotice(
          this.deps,
          bot,
          msg,
          'I could not identify the message you replied to. Please resend your request with the relevant context.'
        )
        return
      }
    }

    const { content, savedAttachments, skippedNotes } = await enrichAndDownloadInboundMessage({
      db,
      paths,
      adapter,
      credentials,
      threadId: WOO_THREAD_ID,
      binding: null,
      msg: { ...msg, parentId: undefined },
      knownNamesById,
      extraAttachments,
      seedMessages: seeds,
      mergedWithFollowup: batch.mergedWithFollowup
    })
    if (skippedNotes.length)
      await sendConnectorReplyNotice(this.deps, bot, msg, skippedNotes.join('\n'))
    if (!content && !savedAttachments.length) return

    const currentBot = connectorRepo.getBotById(bot.id)
    const currentOwner = currentBot && this.matchSender(currentBot, msg)
    if (!currentOwner || !sameWooDirectOwner(owner, currentOwner)) return

    await this.bridge.submitMessage({
      content:
        quote && !structuredQuote
          ? `Quoted Feishu message (context):\n${quote
              .split('\n')
              .map((line) => `> ${line}`)
              .join('\n')}\n\n${content}`
          : content,
      attachments: savedAttachments,
      ...(structuredQuote ? { quote: structuredQuote } : {}),
      replyToMessageId,
      origin: {
        provider: msg.provider,
        externalChatId: msg.chatId,
        externalMessageId: msg.messageId,
        senderTrustTier: 'owner',
        wooDirectOwner: owner
      }
    })
  }

  reply(requestMessageId: string, responseMessageId: string): Promise<boolean> {
    const key = JSON.stringify([requestMessageId, responseMessageId])
    const pending = this.sending.get(key)
    if (pending) return pending
    const send = this.sendReply(requestMessageId, responseMessageId).finally(() => {
      this.sending.delete(key)
    })
    this.sending.set(key, send)
    return send
  }

  private async sendReply(requestMessageId: string, responseMessageId: string): Promise<boolean> {
    const { db, connectorRepo } = this.deps
    const row = db
      .prepare(`
      SELECT request.origin_json, request.content AS request_content, response.content
      FROM woo_turns turn
      JOIN messages request ON request.id = turn.request_message_id
      JOIN messages response ON response.id = turn.response_message_id
      WHERE request.id = ? AND response.id = ? AND turn.source_message_id IS NULL
        AND request.thread_id = ? AND request.sender_type = 'user' AND request.origin_json IS NOT NULL
        AND response.thread_id = request.thread_id AND response.sender_type = 'agent'
        AND response.sender_agent_id = ? AND response.status = 'done' AND response.turn_anchor = 0
    `)
      .get(requestMessageId, responseMessageId, WOO_THREAD_ID, WOO_AGENT_ID) as
      | { origin_json: string; request_content: string; content: string }
      | undefined
    if (!row?.content.trim()) return false
    const parsed = MessageOriginSchema.safeParse(JSON.parse(row.origin_json))
    if (!parsed.success) return false
    const { provider, wooDirectOwner, externalMessageId, externalChatId } = parsed.data
    if (!wooDirectOwner || !externalMessageId || !externalChatId) return false

    if (
      db
        .prepare(`SELECT 1 FROM connector_outbound_messages
      WHERE provider = ? AND thread_id = ? AND cowoo_message_id = ?`)
        .get(provider, WOO_THREAD_ID, responseMessageId)
    )
      return true

    const activeBot = () => {
      const bot = connectorRepo.getBotById(wooDirectOwner.botId)
      const owner = bot?.provider === provider ? this.verifiedOwner(bot) : null
      return owner && sameWooDirectOwner(owner, wooDirectOwner) ? bot : null
    }
    const bot = activeBot()
    const adapter = this.deps.getAdapter(provider)
    if (!bot || !adapter) return false
    const destination = { receiveIdType: 'chat_id' as const, receiveId: externalChatId }
    const cardDestination = { ...destination, idempotencyKey: responseMessageId }
    try {
      const credentials = await this.deps.getBotCredentials(bot)
      if (!credentials || !activeBot()) return false
      let parent: string | undefined = externalMessageId
      let fitted = fitFeishuCardContent({ markdown: row.content })
      let sent
      try {
        sent = await adapter.sendCard(credentials, {
          ...cardDestination,
          replyToMessageId: parent,
          cardJson: fitted.cardJson
        })
      } catch (error) {
        if (
          !(error instanceof FeishuApiError) ||
          (error.code !== 230011 && error.code !== 230110) ||
          !activeBot()
        )
          return false
        parent = undefined
        const context = quoteExcerpt(row.request_content.replace(/\s+/g, ' '), 160)
        fitted = fitFeishuCardContent({
          markdown: `**Reply to your earlier Feishu request**\n\n${context ? `> ${context}\n\n` : ''}${row.content}`
        })
        sent = await adapter.sendCard(credentials, {
          ...cardDestination,
          cardJson: fitted.cardJson
        })
      }
      connectorRepo.recordOutboundMessage({
        provider,
        externalMessageId: sent.externalMessageId,
        cowooMessageId: responseMessageId,
        threadId: WOO_THREAD_ID,
        botId: bot.id
      })

      if (fitted.overflowMarkdown && activeBot()) {
        const uploaded = await adapter.uploadFile(credentials, {
          fileName: 'woo-response.md',
          bytes: Buffer.from(fitted.overflowMarkdown, 'utf8')
        })
        if (activeBot()) {
          const file = await adapter.sendFileMessage(credentials, {
            ...destination,
            replyToMessageId: parent,
            fileKey: uploaded.fileKey
          })
          connectorRepo.recordOutboundMessage({
            provider,
            externalMessageId: file.externalMessageId,
            cowooMessageId: responseMessageId,
            threadId: WOO_THREAD_ID,
            botId: bot.id
          })
        }
      }
      return true
    } catch {
      return false
    }
  }
}
