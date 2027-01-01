import { randomUUID } from 'node:crypto'
import type { TelegramPairing, TelegramPerson } from '@cowoo/shared'
import { withTransaction } from '../../db/row-mappers.js'
import type { TelegramBotRegistry } from './telegram-bot-registry.js'
import type { TelegramBot, TelegramBotStore } from './telegram-bot-store.js'
import {
  telegramChallenge,
  telegramChallengeDigest,
  telegramChallengeLifetime
} from './telegram-challenge.js'
import type { TelegramGroupStore } from './telegram-group-store.js'
import { telegramError } from './telegram-issues.js'

export class TelegramPairingService {
  constructor(
    private readonly deps: {
      bots: TelegramBotStore
      groups: TelegramGroupStore
      registry: TelegramBotRegistry
      now: () => number
      changed: () => void
    }
  ) {}

  private get db() {
    return this.deps.bots.db
  }

  pairing(): TelegramPairing | null {
    const row = this.db
      .prepare('SELECT details_json FROM telegram_pairing WHERE singleton = 1')
      .get() as { details_json: string } | undefined
    return row ? (JSON.parse(row.details_json) as TelegramPairing) : null
  }

  startPairing(botId: string): { pairingId: string; startUrl: string } {
    const bot = this.usableBot(botId)
    const code = telegramChallenge('pair')
    const pairing: TelegramPairing = {
      id: randomUUID(),
      botId,
      status: 'waiting_for_start',
      candidate: null,
      expiresAt: this.deps.now() + telegramChallengeLifetime
    }
    this.db
      .prepare(`INSERT INTO telegram_pairing (singleton, code_hash, generation, details_json)
      VALUES (1, ?, ?, ?) ON CONFLICT (singleton) DO UPDATE SET
      code_hash = excluded.code_hash, generation = excluded.generation, details_json = excluded.details_json`)
      .run(telegramChallengeDigest(code), bot.generation, JSON.stringify(pairing))
    this.deps.changed()
    return { pairingId: pairing.id, startUrl: `https://t.me/${bot.username}?start=${code}` }
  }

  acceptPairing(bot: TelegramBot, code: string, person: TelegramPerson): void {
    const pairing = this.pairing()
    if (
      pairing?.botId !== bot.id ||
      pairing.status !== 'waiting_for_start' ||
      pairing.expiresAt <= this.deps.now()
    )
      return
    const owner = this.deps.bots.owner().person
    if (owner && owner.userId !== person.userId) return
    const result = this.db
      .prepare(`UPDATE telegram_pairing SET details_json = ?, code_hash = ''
      WHERE singleton = 1 AND code_hash = ? AND generation = ? AND json_extract(details_json, '$.id') = ?`)
      .run(
        JSON.stringify({ ...pairing, status: 'awaiting_confirmation', candidate: person }),
        telegramChallengeDigest(code),
        bot.generation,
        pairing.id
      )
    if (result.changes) this.deps.changed()
  }

  confirmPairing(id: string): void {
    const pairing = this.requirePairing(id)
    if (
      pairing.status !== 'awaiting_confirmation' ||
      !pairing.candidate ||
      pairing.expiresAt <= this.deps.now()
    ) {
      throw telegramError('pairing_expired', 'Open a new pairing link and press Start in Telegram.')
    }
    const candidate = pairing.candidate
    const bot = this.usableBot(pairing.botId)
    if (
      !this.db
        .prepare('SELECT 1 FROM telegram_pairing WHERE singleton = 1 AND generation = ?')
        .get(bot.generation)
    ) {
      throw telegramError('pairing_expired', 'The bot changed. Start a new pairing request.')
    }
    const owner = this.deps.bots.owner().person
    if (owner && owner.userId !== candidate.userId)
      throw telegramError(
        'owner_mismatch',
        'Revoke the paired account before pairing a different account.'
      )
    withTransaction(this.db, () => {
      if (!owner) this.deps.bots.setOwner(candidate)
      this.savePairing({ ...pairing, status: 'confirmed' })
    })
    this.deps.changed()
  }

  cancelPairing(id: string): void {
    const pairing = this.requirePairing(id)
    if (this.pairingPending(pairing)) {
      this.savePairing({ ...pairing, status: 'cancelled' })
      this.deps.changed()
    }
  }

  revokeOwner(): void {
    withTransaction(this.db, () => {
      this.deps.bots.setOwner(null)
      this.deps.groups.access.clearAccess()
      this.db.exec(`UPDATE telegram_bots SET private_enabled = 0 WHERE role = 'woo';
        DELETE FROM telegram_pairing;
        UPDATE telegram_binding_requests SET status = 'cancelled' WHERE status = 'waiting_for_group';`)
    })
    this.deps.changed()
  }

  expire(): boolean {
    const pairing = this.pairing()
    const now = this.deps.now()
    const bot = pairing && this.deps.bots.get(pairing.botId)
    const expiry =
      pairing &&
      this.pairingPending(pairing) &&
      (pairing.expiresAt <= now ||
        !bot?.enabled ||
        !this.db
          .prepare('SELECT 1 FROM telegram_pairing WHERE singleton = 1 AND generation = ?')
          .get(bot.generation))
    if (pairing && expiry) this.savePairing({ ...pairing, status: 'expired' })
    return Boolean(expiry)
  }

  private usableBot(id: string): TelegramBot {
    const bot = this.deps.registry.require(id)
    if (!this.deps.registry.isUsable(bot))
      throw telegramError(
        'bot_unavailable',
        'Enable the Telegram bot and resolve its connection issue.'
      )
    return bot
  }

  private requirePairing(id: string): TelegramPairing {
    const pairing = this.pairing()
    if (pairing?.id !== id)
      throw telegramError('not_found', 'Telegram pairing request not found.', 404)
    return pairing
  }

  private pairingPending(pairing: TelegramPairing): boolean {
    return pairing.status === 'waiting_for_start' || pairing.status === 'awaiting_confirmation'
  }

  private savePairing(pairing: TelegramPairing): void {
    this.db
      .prepare('UPDATE telegram_pairing SET details_json = ?, code_hash = ? WHERE singleton = 1')
      .run(JSON.stringify(pairing), '')
  }
}
