import type { ConnectorBotStatus, ConnectorProviderId, ConnectorRegion } from '@cowoo/shared'

export interface BotCredentials {
  readonly appId: string
  readonly appSecret: string
  readonly domain: ConnectorRegion
}

export interface QrRegistrationInput {
  readonly appName: string
  readonly appDescription: string
  readonly existingAppId?: string
  readonly createOnly?: boolean
  readonly includeOptionalMentionFreeScope: boolean
  readonly signal: AbortSignal
  readonly onQrReady: (info: { readonly url: string; readonly expiresAt: number }) => void
}

export interface QrRegistrationResult {
  readonly appId: string
  readonly appSecret: string
  readonly domain: ConnectorRegion
  readonly scannerOpenId?: string
}

export interface ConnectorBotIdentity {
  readonly botName: string | null
  readonly botOpenId: string | null
}

export interface BotVerificationResult extends ConnectorBotIdentity {
  readonly botName: string
  readonly domain: ConnectorRegion
  readonly subscriptionType: string | null
  readonly websocketEnforced: boolean
  readonly missingRequiredScopes: readonly string[]
  readonly missingOptionalScopes: readonly string[]
  readonly batchImportJson: string | null
  readonly openPlatformUrl: string
}

export interface NormalizedInboundAttachment {
  readonly kind: 'image' | 'file'
  readonly fileKey: string
  readonly fileName?: string
  readonly mimeType?: string
  readonly sourceMessageId?: string
  readonly candidateMessageIds?: readonly string[]
}

export interface NormalizedInboundMention {
  readonly key: string
  readonly openId?: string
  readonly unionId?: string
  readonly appId?: string
  readonly mentionedType?: 'user' | 'bot'
  readonly name?: string
}

export interface ResolvedMessageMention {
  readonly key?: string
  readonly id?: string
  readonly idType?: string
  readonly name?: string
}

export interface NormalizedInboundMessage {
  readonly provider: ConnectorProviderId
  readonly receivingBotId: string
  readonly messageId: string
  readonly chatId: string
  readonly chatType: 'p2p' | 'group'
  readonly messageType?: string
  readonly rawContent?: string
  readonly sharedChatId?: string
  readonly senderType: 'user' | 'bot' | 'app' | 'unknown'
  readonly senderOpenId?: string
  readonly senderUnionId?: string
  readonly rootId?: string
  readonly parentId?: string
  readonly threadId?: string
  readonly text: string
  readonly rawText: string
  readonly mentions: readonly NormalizedInboundMention[]
  readonly attachments: readonly NormalizedInboundAttachment[]
  readonly createTimeMs: number
}

export interface ResolvedRemoteMessage {
  readonly messageId: string
  readonly messageType: string
  readonly chatId?: string
  readonly sharedChatId?: string
  readonly threadId?: string
  readonly text: string
  readonly attachments: readonly NormalizedInboundAttachment[]
  readonly senderLabel?: string
  readonly senderOpenId?: string
  readonly senderIsFallback?: boolean
  readonly createTimeMs?: number
}

export interface ChannelHistoryInput {
  readonly chatId: string
  readonly threadId?: string
  readonly limit: number
  readonly cursor?: string
  readonly knownNamesById?: ReadonlyMap<string, string>
  readonly onIdentityLearned?: (openId: string, name: string) => void
}

export type ChannelHistoryFailure =
  | {
      readonly ok: false
      readonly status: 'permission_missing'
      readonly missingScope: 'im:message.group_msg'
    }
  | {
      readonly ok: false
      readonly status: 'restricted'
      readonly code: number
      readonly reason: string
    }
  | { readonly ok: false; readonly status: 'unavailable' }

export type ChannelHistoryResult =
  | ChannelHistoryFailure
  | {
      readonly ok: true
      readonly messages: readonly ResolvedRemoteMessage[]
      readonly nextCursor?: string
    }

export interface ConnectorStreamHandlers {
  readonly getBotOpenId?: () => string | null | undefined
  readonly onMessage: (message: NormalizedInboundMessage) => void | Promise<void>
  readonly onStatusChange: (status: ConnectorBotStatus, errorMessage?: string | null) => void
}

export interface ConnectorStreamHandle {
  close(): void
}

export interface CreateChannelInput {
  readonly name: string
  readonly chatMode: 'thread' | 'chat'
  readonly ownerId: string
  readonly ownerIdType?: 'union_id' | 'open_id'
  readonly botAppIds: readonly string[]
  readonly idempotencyKey: string
}

export interface CreatedChannel {
  readonly externalChatId: string
  readonly name: string
  readonly skippedBotAppIds: readonly string[]
  readonly botCapReached: boolean
}

export interface InviteBotsResult {
  readonly invitedAppIds: readonly string[]
  readonly skippedAppIds: readonly string[]
  readonly capReached: boolean
}

export interface RemoveBotsResult {
  readonly removedAppIds: readonly string[]
  readonly failedAppIds: readonly string[]
}

export type MessageReactionState = 'loading' | 'done'

export interface SendCardInput {
  readonly receiveIdType: 'chat_id' | 'union_id' | 'open_id'
  readonly receiveId: string
  readonly cardJson: string
  readonly idempotencyKey?: string
  readonly replyToMessageId?: string
  readonly replyInThread?: boolean
}

export interface SendFileInput {
  readonly receiveIdType: 'chat_id' | 'union_id' | 'open_id'
  readonly receiveId: string
  readonly fileKey: string
  readonly replyToMessageId?: string
  readonly replyInThread?: boolean
}

export interface ConnectorSetupGuide {
  readonly provider: ConnectorProviderId
  readonly title: string
  readonly summary: string
  readonly requiredScopes: readonly string[]
  readonly optionalScopes: readonly string[]
  readonly missingScopes: readonly string[]
  readonly batchImportJson: string
  readonly openPlatformUrl: string
  readonly steps: readonly string[]
}

export interface ConnectorProviderAdapter {
  readonly provider: ConnectorProviderId

  startQrRegistration(input: QrRegistrationInput): Promise<QrRegistrationResult>

  fetchBotIdentity(credentials: BotCredentials): Promise<ConnectorBotIdentity>

  verifyAndEnforceBot(
    credentials: BotCredentials,
    options: { readonly includeOptionalMentionFreeScope: boolean }
  ): Promise<BotVerificationResult>

  resolveUserIdentity(
    credentials: BotCredentials,
    openId: string
  ): Promise<{ readonly unionId: string | null; readonly displayName?: string }>

  connectBotStream(
    botId: string,
    credentials: BotCredentials,
    handlers: ConnectorStreamHandlers
  ): Promise<ConnectorStreamHandle>

  createChannel(credentials: BotCredentials, input: CreateChannelInput): Promise<CreatedChannel>

  inviteBots(
    credentials: BotCredentials,
    chatId: string,
    appIds: readonly string[],
    existingBotCount?: number
  ): Promise<InviteBotsResult>

  removeBots(
    credentials: BotCredentials,
    chatId: string,
    otherBotAppIds: readonly string[],
    creatingBotAppId?: string
  ): Promise<RemoveBotsResult>

  updateChannelName(credentials: BotCredentials, chatId: string, name: string): Promise<void>

  listChannelBots(credentials: BotCredentials, chatId: string): Promise<readonly string[]>

  getChannelAudience?(
    credentials: BotCredentials,
    chatId: string
  ): Promise<'internal' | 'external' | 'unknown'>

  sendCard(
    credentials: BotCredentials,
    input: SendCardInput
  ): Promise<{ readonly externalMessageId: string }>

  patchCard(credentials: BotCredentials, externalMessageId: string, cardJson: string): Promise<void>

  addMessageReaction?(
    credentials: BotCredentials,
    messageId: string,
    state: MessageReactionState
  ): Promise<{ readonly reactionId: string | null }>

  removeMessageReaction?(
    credentials: BotCredentials,
    messageId: string,
    reactionId: string
  ): Promise<void>

  uploadFile(
    credentials: BotCredentials,
    input: { readonly fileName: string; readonly bytes: Uint8Array }
  ): Promise<{ readonly fileKey: string }>

  sendFileMessage(
    credentials: BotCredentials,
    input: SendFileInput
  ): Promise<{ readonly externalMessageId: string }>

  downloadResource(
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
  }>

  listChannelMessages?(
    credentials: BotCredentials,
    input: ChannelHistoryInput
  ): Promise<ChannelHistoryResult>

  getChatInfo?(
    credentials: BotCredentials,
    chatId: string
  ): Promise<{ readonly name?: string; readonly chatMode?: string }>

  resolveMessageMentions?(
    credentials: BotCredentials,
    messageId: string
  ): Promise<readonly ResolvedMessageMention[]>

  resolveMessageContent?(
    credentials: BotCredentials,
    messageId: string,
    options?: {
      readonly expectedChatId?: string
      readonly knownNamesById?: ReadonlyMap<string, string>
      readonly isContactApiSkipped?: (openId: string) => boolean
      readonly onContactApiError?: (openId: string, code: number | undefined) => void
      readonly onIdentityLearned?: (openId: string, name: string) => void
    }
  ): Promise<ResolvedRemoteMessage | null>

  buildSetupGuide(missingScopes?: readonly string[]): ConnectorSetupGuide
}
