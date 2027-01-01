interface MockBot {
  id: number
  username: string
  webhook: boolean
  invalid: boolean
  updates: Record<string, unknown>[]
  lastOffset: number
}

export interface MockTelegramUser {
  id: number
  is_bot: boolean
  first_name: string
  username?: string
}

export interface MockTelegramChat {
  id: number
  type: 'private' | 'group' | 'supergroup'
  title?: string
  username?: string
  is_forum?: boolean
}

interface LoggedCall {
  botId: number
  method: string
  body: Record<string, unknown>
}

type SendFault = 'blocked' | 'migrated' | 'rate_limited' | 'unknown'

function failure(code: number, description: string, parameters?: Record<string, number>): Response {
  return Response.json({ ok: false, error_code: code, description, parameters }, { status: code })
}

function success(result: unknown): Response {
  return Response.json({ ok: true, result })
}

export class MockTelegramApi {
  readonly calls: LoggedCall[] = []
  readonly accepted: (LoggedCall & { messageId: number })[] = []
  private readonly bots = new Map<string, MockBot>()
  private readonly faults = new Map<string, SendFault[]>()
  private readonly rejectedReactions = new Set<number>()
  private readonly members = new Map<string, string>()
  private nextUpdate = 1
  private nextMessage = 9000

  bot(id: number, username: string, webhook = false): string {
    const token = `${id}:fixture-token-${username}`
    this.bots.set(token, { id, username, webhook, invalid: false, updates: [], lastOffset: 0 })
    return token
  }

  invalidate(token: string): void {
    this.bots.get(token)!.invalid = true
  }

  member(botId: number, chatId: number, status: string): void {
    this.members.set(`${botId}:${chatId}`, status)
  }

  failNextSend(botId: number, fault: SendFault): void {
    const key = String(botId)
    const queued = this.faults.get(key) ?? []
    queued.push(fault)
    this.faults.set(key, queued)
  }

  failNextReaction(botId: number): void {
    this.rejectedReactions.add(botId)
  }

  push(token: string, update: Record<string, unknown>): number {
    const id = this.nextUpdate++
    this.bots.get(token)!.updates.push({ update_id: id, ...update })
    return id
  }

  replayUpdate(token: string, id: number): void {
    const { updates } = this.bots.get(token)!
    const update = updates.find((entry) => entry.update_id === id)
    if (!update) throw new Error('Fixture update not found.')
    updates.push(update)
  }

  message(
    token: string,
    chat: MockTelegramChat,
    from: MockTelegramUser,
    id: number,
    text: string,
    extra: Record<string, unknown> = {}
  ): number {
    return this.push(token, {
      message: { chat, from, message_id: id, text, date: Math.floor(Date.now() / 1000), ...extra }
    })
  }

  offset(token: string): number {
    return this.bots.get(token)!.lastOffset
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const [, token, method] = /^\/bot([^/]+)\/([^/]+)$/.exec(url.pathname) ?? []
    const bot = this.bots.get(token ?? '')
    if (!bot || bot.invalid || !method) return failure(401, `Invalid fixture credential: ${token}`)
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    this.calls.push({ botId: bot.id, method, body })
    if (method === 'getMe')
      return success({
        id: bot.id,
        is_bot: true,
        first_name: bot.username,
        username: bot.username,
        can_join_groups: true
      })
    if (method === 'getWebhookInfo')
      return success({ url: bot.webhook ? 'https://fixture.invalid/existing-webhook' : '' })
    if (method === 'deleteWebhook') {
      bot.webhook = false
      return success(true)
    }
    if (method === 'getChatMember') {
      return success({ status: this.members.get(`${bot.id}:${body.chat_id}`) ?? 'member' })
    }
    if (method === 'getUpdates') {
      if (bot.webhook) return failure(409, 'Conflict: webhook is active')
      const offset = Number(body.offset)
      bot.lastOffset = offset
      return success(bot.updates.filter((entry) => Number(entry.update_id) >= offset).slice(0, 100))
    }
    if (method === 'setMessageReaction') {
      if (this.rejectedReactions.delete(bot.id))
        return failure(400, 'Bad Request: REACTION_INVALID')
      return success(true)
    }
    if (method === 'sendMessage') {
      const fault = this.faults.get(String(bot.id))?.shift()
      if (fault === 'blocked') return failure(403, 'Forbidden: bot is not a member of the chat')
      if (fault === 'migrated')
        return failure(400, 'Bad Request: group chat was upgraded to a supergroup chat', {
          migrate_to_chat_id: -100999
        })
      if (fault === 'rate_limited') return failure(429, 'Too many requests', { retry_after: 1 })
      if (fault === 'unknown') throw new Error(`Fixture lost the response from ${url.href}`)
      const messageId = this.nextMessage++
      this.accepted.push({ botId: bot.id, method, body, messageId })
      return success({ message_id: messageId })
    }
    return failure(400, 'Unexpected method')
  }
}
