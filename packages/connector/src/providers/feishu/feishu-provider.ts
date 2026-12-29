import { listFeishuChannelMessages } from './feishu-history-fetcher.js'
import type { ChannelHistoryInput } from '../../connector-provider-adapter.js'
import type {
  BotCredentials,
  BotVerificationResult,
  ConnectorProviderAdapter,
  ConnectorBotIdentity,
  ConnectorSetupGuide,
  ConnectorStreamHandle,
  ConnectorStreamHandlers,
  CreatedChannel,
  CreateChannelInput,
  InviteBotsResult,
  MessageReactionState,
  QrRegistrationInput,
  QrRegistrationResult,
  RemoveBotsResult,
  ResolvedRemoteMessage,
  SendCardInput,
  SendFileInput
} from '../../connector-provider-adapter.js'
import {
  createFeishuChannel,
  inviteFeishuBots,
  listFeishuChannelBots,
  removeFeishuBots,
  updateFeishuChannelName
} from './feishu-group-ops.js'
import {
  assertFeishuOk,
  FeishuApiError,
  FetchFeishuApiTransport,
  type FeishuApiTransport
} from './feishu-http-client.js'
import { fetchFeishuMessageMentions } from './feishu-mentions.js'
import {
  fetchFeishuMessageContent,
  type FetchFeishuMessageOptions
} from './feishu-message-fetcher.js'
import { startFeishuQrRegistration, type RegisterAppFn } from './feishu-qr-registration.js'
import { addFeishuMessageReaction, removeFeishuMessageReaction } from './feishu-reactions.js'
import {
  fetchFeishuBotIdentity,
  resolveFeishuUserIdentity,
  verifyAndEnforceFeishuBot
} from './feishu-scope-verifier.js'
import { buildFeishuSetupGuide } from './feishu-scopes.js'
import { connectFeishuBotStream } from './feishu-ws-session.js'

interface SendMessageData {
  readonly message_id?: string
}

interface UploadFileData {
  readonly file_key?: string
}

export class FeishuConnectorProvider implements ConnectorProviderAdapter {
  readonly provider = 'feishu' as const

  constructor(
    private readonly transport: FeishuApiTransport = new FetchFeishuApiTransport(),
    private readonly registerAppImpl?: RegisterAppFn
  ) {}

  startQrRegistration(input: QrRegistrationInput): Promise<QrRegistrationResult> {
    return startFeishuQrRegistration(input, this.registerAppImpl)
  }

  fetchBotIdentity(credentials: BotCredentials): Promise<ConnectorBotIdentity> {
    return fetchFeishuBotIdentity(this.transport, credentials, AbortSignal.timeout(10_000))
  }

  verifyAndEnforceBot(
    credentials: BotCredentials,
    options: { readonly includeOptionalMentionFreeScope: boolean }
  ): Promise<BotVerificationResult> {
    return verifyAndEnforceFeishuBot(this.transport, credentials, options)
  }

  resolveUserIdentity(
    credentials: BotCredentials,
    openId: string
  ): Promise<{ readonly unionId: string | null; readonly displayName?: string }> {
    return resolveFeishuUserIdentity(this.transport, credentials, openId)
  }

  connectBotStream(
    botId: string,
    credentials: BotCredentials,
    handlers: ConnectorStreamHandlers
  ): Promise<ConnectorStreamHandle> {
    return connectFeishuBotStream(botId, credentials, handlers)
  }

  createChannel(credentials: BotCredentials, input: CreateChannelInput): Promise<CreatedChannel> {
    return createFeishuChannel(this.transport, credentials, input)
  }

  inviteBots(
    credentials: BotCredentials,
    chatId: string,
    appIds: readonly string[],
    existingBotCount?: number
  ): Promise<InviteBotsResult> {
    return inviteFeishuBots(this.transport, credentials, chatId, appIds, existingBotCount)
  }

  removeBots(
    credentials: BotCredentials,
    chatId: string,
    otherBotAppIds: readonly string[],
    creatingBotAppId?: string
  ): Promise<RemoveBotsResult> {
    return removeFeishuBots(this.transport, credentials, chatId, otherBotAppIds, creatingBotAppId)
  }

  updateChannelName(credentials: BotCredentials, chatId: string, name: string): Promise<void> {
    return updateFeishuChannelName(this.transport, credentials, chatId, name)
  }

  listChannelBots(credentials: BotCredentials, chatId: string): Promise<readonly string[]> {
    return listFeishuChannelBots(this.transport, credentials, chatId)
  }

  async getChannelAudience(credentials: BotCredentials, chatId: string) {
    const response = await this.transport.requestJson<{
      external?: boolean
      chat_mode?: string
      chat_tag?: string
      chat_type?: string
    }>(credentials, { method: 'GET', path: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}` })
    const chat = assertFeishuOk(response, 'Feishu get group information failed')
    if (chat.external === true || chat.chat_tag === 'customer_service') return 'external' as const
    return chat.external === false &&
      chat.chat_type === 'private' &&
      (chat.chat_mode === 'group' || chat.chat_mode === 'topic')
      ? ('internal' as const)
      : ('unknown' as const)
  }

  async sendCard(
    credentials: BotCredentials,
    input: SendCardInput
  ): Promise<{ readonly externalMessageId: string }> {
    if (input.replyToMessageId) {
      const resp = await this.transport.requestJson<SendMessageData>(credentials, {
        method: 'POST',
        path: `/open-apis/im/v1/messages/${encodeURIComponent(input.replyToMessageId)}/reply`,
        body: {
          msg_type: 'interactive',
          content: input.cardJson,
          ...(input.idempotencyKey ? { uuid: input.idempotencyKey } : {}),
          ...(input.replyInThread ? { reply_in_thread: true } : {})
        }
      })
      const data = assertFeishuOk(resp, 'Feishu reply interactive card failed')
      if (!data.message_id) throw new Error('Feishu reply card missing message_id')
      return { externalMessageId: data.message_id }
    }

    const resp = await this.transport.requestJson<SendMessageData>(credentials, {
      method: 'POST',
      path: '/open-apis/im/v1/messages',
      query: { receive_id_type: input.receiveIdType },
      body: {
        receive_id: input.receiveId,
        msg_type: 'interactive',
        content: input.cardJson,
        ...(input.idempotencyKey ? { uuid: input.idempotencyKey } : {})
      }
    })
    const data = assertFeishuOk(resp, 'Feishu send interactive card failed')
    if (!data.message_id) throw new Error('Feishu send card missing message_id')
    return { externalMessageId: data.message_id }
  }

  async patchCard(
    credentials: BotCredentials,
    externalMessageId: string,
    cardJson: string
  ): Promise<void> {
    const resp = await this.transport.requestJson(credentials, {
      method: 'PATCH',
      path: `/open-apis/im/v1/messages/${encodeURIComponent(externalMessageId)}`,
      body: { content: cardJson }
    })
    assertFeishuOk(resp, 'Feishu patch interactive card failed')
  }

  addMessageReaction(
    credentials: BotCredentials,
    messageId: string,
    state: MessageReactionState
  ): Promise<{ readonly reactionId: string | null }> {
    return addFeishuMessageReaction(this.transport, credentials, messageId, state)
  }

  removeMessageReaction(
    credentials: BotCredentials,
    messageId: string,
    reactionId: string
  ): Promise<void> {
    return removeFeishuMessageReaction(this.transport, credentials, messageId, reactionId)
  }

  async uploadFile(
    credentials: BotCredentials,
    input: { readonly fileName: string; readonly bytes: Uint8Array }
  ): Promise<{ readonly fileKey: string }> {
    const formData = new FormData()
    formData.append('file_type', 'stream')
    formData.append('file_name', input.fileName)
    formData.append('file', new Blob([new Uint8Array(input.bytes)]), input.fileName)
    const resp = await this.transport.uploadFormData<UploadFileData>(credentials, {
      path: '/open-apis/im/v1/files',
      formData
    })
    const data = assertFeishuOk(resp, 'Feishu im/v1/files upload failed')
    if (!data.file_key) throw new Error('Feishu file upload missing file_key')
    return { fileKey: data.file_key }
  }

  async sendFileMessage(
    credentials: BotCredentials,
    input: SendFileInput
  ): Promise<{ readonly externalMessageId: string }> {
    const content = JSON.stringify({ file_key: input.fileKey })
    if (input.replyToMessageId) {
      const resp = await this.transport.requestJson<SendMessageData>(credentials, {
        method: 'POST',
        path: `/open-apis/im/v1/messages/${encodeURIComponent(input.replyToMessageId)}/reply`,
        body: {
          msg_type: 'file',
          content,
          ...(input.replyInThread ? { reply_in_thread: true } : {})
        }
      })
      const data = assertFeishuOk(resp, 'Feishu reply file failed')
      if (!data.message_id) throw new Error('Feishu reply file missing message_id')
      return { externalMessageId: data.message_id }
    }

    const resp = await this.transport.requestJson<SendMessageData>(credentials, {
      method: 'POST',
      path: '/open-apis/im/v1/messages',
      query: { receive_id_type: input.receiveIdType },
      body: {
        receive_id: input.receiveId,
        msg_type: 'file',
        content
      }
    })
    const data = assertFeishuOk(resp, 'Feishu send file failed')
    if (!data.message_id) throw new Error('Feishu send file missing message_id')
    return { externalMessageId: data.message_id }
  }

  async downloadResource(
    credentials: BotCredentials,
    input: {
      readonly messageId: string
      readonly candidateMessageIds?: readonly string[]
      readonly fileKey: string
      readonly type: 'image' | 'file'
    }
  ): Promise<{
    readonly bytes: Uint8Array
    readonly fileName?: string
    readonly mimeType?: string
  }> {
    const orderedIds: string[] = []
    const seen = new Set<string>()
    for (const id of [...(input.candidateMessageIds ?? []), input.messageId]) {
      const trimmed = id.trim()
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed)
        orderedIds.push(trimmed)
      }
    }

    let lastError: unknown
    for (let i = 0; i < orderedIds.length; i += 1) {
      const candidateId = orderedIds[i]!
      try {
        const result = await this.transport.downloadBinary(credentials, {
          path: `/open-apis/im/v1/messages/${encodeURIComponent(candidateId)}/resources/${encodeURIComponent(input.fileKey)}`,
          query: { type: input.type }
        })
        return {
          bytes: result.bytes,
          fileName: result.fileName,
          mimeType: result.contentType
        }
      } catch (error) {
        lastError = error
        const canFallback =
          i < orderedIds.length - 1 &&
          error instanceof FeishuApiError &&
          (error.code === 234003 || error.code === 234043)
        if (!canFallback) break
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Feishu resource download failed')
  }

  listChannelMessages(credentials: BotCredentials, input: ChannelHistoryInput) {
    return listFeishuChannelMessages(this.transport, credentials, input)
  }

  private readonly chatInfo = new Map<
    string,
    { expires: number; name?: string; chatMode?: string }
  >()

  async getChatInfo(credentials: BotCredentials, chatId: string) {
    const key = JSON.stringify([credentials.domain, credentials.appId, chatId])
    const cached = this.chatInfo.get(key)
    if (cached && cached.expires > Date.now()) return cached
    let info: { name?: string; chatMode?: string } = {}
    try {
      const response = await this.transport.requestJson<{ name?: string; chat_mode?: string }>(
        credentials,
        { method: 'GET', path: `/open-apis/im/v1/chats/${encodeURIComponent(chatId)}` }
      )
      const data = assertFeishuOk(response, 'Feishu group details unavailable')
      info = { name: data.name, chatMode: data.chat_mode }
    } catch {
      // Group names are optional metadata.
    }
    if (this.chatInfo.size >= 1_000) this.chatInfo.delete(this.chatInfo.keys().next().value!)
    this.chatInfo.set(key, { ...info, expires: Date.now() + 15 * 60_000 })
    return info
  }

  resolveMessageMentions(credentials: BotCredentials, messageId: string) {
    return fetchFeishuMessageMentions(this.transport, credentials, messageId)
  }

  resolveMessageContent(
    credentials: BotCredentials,
    messageId: string,
    options?: FetchFeishuMessageOptions
  ): Promise<ResolvedRemoteMessage | null> {
    return fetchFeishuMessageContent(this.transport, credentials, messageId, options)
  }

  buildSetupGuide(missingScopes?: readonly string[]): ConnectorSetupGuide {
    return buildFeishuSetupGuide(missingScopes)
  }
}
