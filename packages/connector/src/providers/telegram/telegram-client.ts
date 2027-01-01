import { z } from 'zod'

const telegramId = z.number().int().transform(String)

export const TelegramUserSchema = z.object({
  id: telegramId,
  is_bot: z.boolean(),
  first_name: z.string(),
  last_name: z.string().optional(),
  username: z.string().optional()
})

const botSchema = TelegramUserSchema.extend({
  is_bot: z.literal(true),
  username: z.string().regex(/^[A-Za-z0-9_]+$/),
  can_join_groups: z.boolean().optional()
})

const chatSchema = z.object({
  id: telegramId,
  type: z.enum(['private', 'group', 'supergroup', 'channel']),
  title: z.string().optional(),
  username: z
    .string()
    .regex(/^[A-Za-z0-9_]+$/)
    .optional(),
  is_forum: z.boolean().optional()
})

const membershipSchema = z.object({
  status: z.enum(['creator', 'administrator', 'member', 'restricted', 'left', 'kicked']),
  is_member: z.boolean().optional(),
  can_send_messages: z.boolean().optional()
})

const messageEntitySchema = z.object({
  type: z.string(),
  offset: z.number().int().nonnegative(),
  length: z.number().int().positive()
})

const messageSchema = z.object({
  message_id: telegramId,
  chat: chatSchema,
  from: TelegramUserSchema.optional(),
  sender_chat: z.unknown().optional(),
  via_bot: z.unknown().optional(),
  is_automatic_forward: z.boolean().optional(),
  date: z.number().int(),
  text: z.string().optional(),
  entities: z.array(messageEntitySchema).optional().catch(undefined),
  is_topic_message: z.boolean().optional(),
  message_thread_id: telegramId.optional(),
  reply_to_message: z
    .object({ message_id: telegramId, from: TelegramUserSchema.optional() })
    .optional(),
  migrate_to_chat_id: telegramId.optional(),
  migrate_from_chat_id: telegramId.optional(),
  forum_topic_created: z.object({ name: z.string() }).optional(),
  forum_topic_edited: z.object({ name: z.string().optional() }).optional(),
  forum_topic_closed: z.unknown().optional(),
  forum_topic_reopened: z.unknown().optional(),
  general_forum_topic_hidden: z.unknown().optional(),
  general_forum_topic_unhidden: z.unknown().optional()
})

const updateEnvelopeSchema = z.object({
  update_id: z.number().int().nonnegative(),
  message: z.unknown().optional(),
  my_chat_member: z.unknown().optional()
})
const membershipUpdateSchema = z.object({
  chat: chatSchema,
  new_chat_member: membershipSchema.extend({ user: TelegramUserSchema })
})

export type TelegramUser = z.infer<typeof TelegramUserSchema>
export type TelegramBotIdentity = z.infer<typeof botSchema>
export type TelegramChat = z.infer<typeof chatSchema>
export type TelegramIncomingMessage = z.infer<typeof messageSchema>
export type TelegramMembership = z.infer<typeof membershipSchema>
export interface TelegramUpdate {
  readonly id: number
  readonly message?: TelegramIncomingMessage
  readonly membership?: z.infer<typeof membershipUpdateSchema>
}

export type TelegramApiErrorKind =
  | 'invalid_token'
  | 'rate_limited'
  | 'conflict'
  | 'rejected'
  | 'unknown'

export class TelegramApiError extends Error {
  constructor(
    readonly kind: TelegramApiErrorKind,
    readonly options: {
      readonly retryAfter?: number
      readonly reason?: 'membership' | 'topic' | 'reply' | 'webhook' | 'reaction'
      readonly migratedTo?: string
    } = {}
  ) {
    super('Telegram Bot API request failed: ' + kind)
  }
}

const errorSchema = z.object({
  ok: z.literal(false),
  error_code: z.number().int(),
  description: z.string().optional(),
  parameters: z
    .object({
      retry_after: z.number().int().positive().optional(),
      migrate_to_chat_id: telegramId.optional()
    })
    .optional()
})

function apiError(body: z.infer<typeof errorSchema>): TelegramApiError {
  const code = body.error_code
  const description = body.description ?? ''
  if (code === 401 || code === 404) return new TelegramApiError('invalid_token')
  if (code === 429)
    return new TelegramApiError('rate_limited', { retryAfter: body.parameters?.retry_after })
  if (code === 409) {
    return new TelegramApiError('conflict', {
      reason: /webhook/i.test(description) ? 'webhook' : undefined
    })
  }
  if (code < 400 || code >= 500) return new TelegramApiError('unknown')
  if (/REACTION_INVALID/i.test(description))
    return new TelegramApiError('rejected', { reason: 'reaction' })
  const reason = /topic|thread/i.test(description)
    ? 'topic'
    : /reply|message to be replied/i.test(description)
      ? 'reply'
      : code === 403 || /not enough rights|chat not found|kicked|not a member/i.test(description)
        ? 'membership'
        : undefined
  return new TelegramApiError('rejected', {
    reason,
    migratedTo: body.parameters?.migrate_to_chat_id
  })
}

export interface TelegramSendInput {
  readonly chatId: string
  readonly text: string
  readonly messageThreadId?: string
  readonly replyToMessageId?: string
}

export interface TelegramReactionInput {
  readonly chatId: string
  readonly messageId: string
  readonly emoji: string
}

export class TelegramClient {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  getMe(token: string) {
    return this.request(token, 'getMe', {}, botSchema)
  }

  async hasWebhook(token: string, signal?: AbortSignal): Promise<boolean> {
    const info = await this.request(
      token,
      'getWebhookInfo',
      {},
      z.object({ url: z.string() }),
      signal
    )
    return info.url.length > 0
  }

  async deleteWebhook(token: string, signal?: AbortSignal): Promise<void> {
    await this.request(
      token,
      'deleteWebhook',
      { drop_pending_updates: false },
      z.literal(true),
      signal
    )
  }

  getChatMember(token: string, chatId: string, userId: string, signal?: AbortSignal) {
    return this.request(
      token,
      'getChatMember',
      { chat_id: chatId, user_id: Number(userId) },
      membershipSchema,
      signal
    )
  }

  async getUpdates(token: string, offset: number, signal: AbortSignal): Promise<TelegramUpdate[]> {
    const updates = await this.request(
      token,
      'getUpdates',
      { offset, timeout: 25, allowed_updates: ['message', 'my_chat_member'] },
      z.array(updateEnvelopeSchema),
      signal,
      35_000
    )
    return updates.map((update) => {
      const message = messageSchema.safeParse(update.message)
      const membership = membershipUpdateSchema.safeParse(update.my_chat_member)
      return { id: update.update_id, message: message.data, membership: membership.data }
    })
  }

  async sendMessage(
    token: string,
    input: TelegramSendInput,
    signal?: AbortSignal
  ): Promise<string> {
    const sent = await this.request(
      token,
      'sendMessage',
      {
        chat_id: input.chatId,
        text: input.text,
        ...(input.messageThreadId ? { message_thread_id: Number(input.messageThreadId) } : {}),
        ...(input.replyToMessageId
          ? { reply_parameters: { message_id: Number(input.replyToMessageId) } }
          : {})
      },
      z.object({ message_id: telegramId }),
      signal
    )
    return sent.message_id
  }

  async setMessageReaction(
    token: string,
    input: TelegramReactionInput,
    signal?: AbortSignal
  ): Promise<void> {
    await this.request(
      token,
      'setMessageReaction',
      {
        chat_id: input.chatId,
        message_id: Number(input.messageId),
        reaction: [{ type: 'emoji', emoji: input.emoji }]
      },
      z.literal(true),
      signal
    )
  }

  private async request<Result>(
    token: string,
    method: string,
    payload: Record<string, unknown>,
    schema: z.ZodType<Result>,
    signal?: AbortSignal,
    timeout = 15_000
  ): Promise<Result> {
    const deadline = AbortSignal.timeout(timeout)
    let response: Response
    let body: unknown
    try {
      response = await this.fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, deadline]) : deadline
      })
      body = await response.json()
    } catch {
      throw new TelegramApiError('unknown')
    }
    const failure = errorSchema.safeParse(body)
    if (failure.success) throw apiError(failure.data)
    const result = z.object({ ok: z.literal(true), result: schema }).safeParse(body)
    if (response.ok && result.success) return result.data.result
    throw new TelegramApiError('unknown')
  }
}
