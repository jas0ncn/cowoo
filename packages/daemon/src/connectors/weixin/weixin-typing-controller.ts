import { isWeixinStaleTokenError, type WeixinHttpClient } from '@cowoo/connector'
import type { WeixinRepository } from './weixin-repository.js'

const TYPING_TICKET_TTL_MS = 24 * 60 * 60_000
const TYPING_BACKOFF_INITIAL_MS = 2_000
const TYPING_BACKOFF_MAX_MS = 60 * 60_000

export class WeixinTypingController {
  private backoffUntil = 0
  private backoffMs = TYPING_BACKOFF_INITIAL_MS

  constructor(
    private readonly deps: {
      readonly weixinRepo: WeixinRepository
      readonly client: WeixinHttpClient
      readonly getBotToken: () => Promise<string | null>
      readonly onStaleToken: () => Promise<void> | void
      readonly now: () => number
    }
  ) {}

  reset(): void {
    this.backoffUntil = 0
    this.backoffMs = TYPING_BACKOFF_INITIAL_MS
  }

  async sendStatus(status: 1 | 2): Promise<void> {
    const account = this.deps.weixinRepo.getAccount()
    if (!account || !account.enabled || account.status === 'paused_reauth') return
    const now = this.deps.now()
    if (account.pausedUntil !== null && account.pausedUntil > now) return

    const botToken = await this.deps.getBotToken()
    if (!botToken) return
    const ticket = await this.resolveTicket(botToken)
    if (!ticket) return

    try {
      await this.deps.client.sendTyping({
        baseUrl: account.baseUrl,
        botToken,
        ilinkUserId: account.ownerUserId,
        typingTicket: ticket,
        status,
        signal: AbortSignal.timeout(5_000)
      })
    } catch (error) {
      if (isWeixinStaleTokenError(error)) {
        await this.deps.onStaleToken()
      }
    }
  }

  private async resolveTicket(botToken: string): Promise<string | null> {
    const account = this.deps.weixinRepo.getAccount()
    if (!account) return null
    const session = this.deps.weixinRepo.getSession(account.ilinkBotId, account.ownerUserId)
    if (!session) return null

    const now = this.deps.now()
    if (
      session.typingTicket &&
      session.typingTicketUpdatedAt &&
      now - session.typingTicketUpdatedAt < TYPING_TICKET_TTL_MS
    ) {
      return session.typingTicket
    }
    if (now < this.backoffUntil) return null

    try {
      const res = await this.deps.client.getConfig({
        baseUrl: account.baseUrl,
        botToken,
        ilinkUserId: account.ownerUserId,
        contextToken: session.contextToken ?? undefined,
        signal: AbortSignal.timeout(5_000)
      })
      if (res.typing_ticket) {
        this.backoffMs = TYPING_BACKOFF_INITIAL_MS
        this.backoffUntil = 0
        this.deps.weixinRepo.updateTypingTicket(
          account.ilinkBotId,
          account.ownerUserId,
          res.typing_ticket,
          now
        )
        return res.typing_ticket
      }
    } catch (error) {
      if (isWeixinStaleTokenError(error)) {
        await this.deps.onStaleToken()
        return null
      }
      this.backoffUntil = now + this.backoffMs
      this.backoffMs = Math.min(TYPING_BACKOFF_MAX_MS, this.backoffMs * 2)
    }
    return null
  }
}
