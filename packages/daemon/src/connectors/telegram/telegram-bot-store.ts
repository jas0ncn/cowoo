import type { TelegramBotIdentity, TelegramUpdate } from '@cowoo/connector'
import {
  TelegramBotSummarySchema,
  type TelegramBotSummary,
  type TelegramIssue,
  type TelegramPerson
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from '../../db/row-mappers.js'

export interface TelegramBot extends TelegramBotSummary {
  readonly encryptedToken: string
  readonly generation: number
  readonly offset: number
  readonly cursorAt: number
}

interface BotRow {
  id: string
  telegram_bot_id: string
  role: TelegramBotSummary['role']
  agent_id: string | null
  default_project_id: string | null
  username: string
  display_name: string
  can_join_groups: number
  enabled: number
  private_enabled: number
  status: TelegramBotSummary['status']
  issue_json: string | null
  token_ciphertext: string
  generation: number
  offset: number
  cursor_at: number
}

function readBot(row: BotRow): TelegramBot {
  return {
    id: row.id,
    telegramBotId: row.telegram_bot_id,
    role: row.role,
    agentId: row.agent_id,
    defaultProjectId: row.default_project_id,
    username: row.username,
    displayName: row.display_name,
    canJoinGroups: Boolean(row.can_join_groups),
    enabled: Boolean(row.enabled),
    privateChatEnabled: Boolean(row.private_enabled),
    status: row.status,
    issue: row.issue_json ? (JSON.parse(row.issue_json) as TelegramIssue) : null,
    encryptedToken: row.token_ciphertext,
    generation: row.generation,
    offset: row.offset,
    cursorAt: row.cursor_at
  }
}

export function publicTelegramBot(bot: TelegramBot): TelegramBotSummary {
  return TelegramBotSummarySchema.parse(bot)
}

export function telegramPerson(user: {
  id: string
  username?: string
  first_name: string
  last_name?: string
}): TelegramPerson {
  return {
    userId: user.id,
    username: user.username ?? null,
    displayName:
      [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || user.username || user.id
  }
}

export class TelegramBotStore {
  constructor(readonly db: DatabaseSync) {}

  list(): TelegramBot[] {
    return (
      this.db
        .prepare('SELECT * FROM telegram_bots ORDER BY role DESC, rowid')
        .all() as unknown as BotRow[]
    ).map(readBot)
  }

  get(id: string): TelegramBot | null {
    const row = this.db.prepare('SELECT * FROM telegram_bots WHERE id = ?').get(id) as
      | BotRow
      | undefined
    return row ? readBot(row) : null
  }

  hasBotUsername(username: string): boolean {
    return Boolean(
      this.db
        .prepare('SELECT 1 FROM telegram_bots WHERE username = ? COLLATE NOCASE LIMIT 1')
        .get(username)
    )
  }

  insert(
    input: Pick<
      TelegramBot,
      'id' | 'role' | 'agentId' | 'defaultProjectId' | 'encryptedToken' | 'status' | 'issue'
    >,
    identity: TelegramBotIdentity
  ): void {
    this.db
      .prepare(`INSERT INTO telegram_bots (
      id, telegram_bot_id, role, agent_id, default_project_id, username, display_name,
      can_join_groups, private_enabled, status, issue_json, token_ciphertext
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(
        input.id,
        identity.id,
        input.role,
        input.agentId,
        input.defaultProjectId,
        identity.username,
        telegramPerson(identity).displayName,
        Number(identity.can_join_groups !== false),
        Number(input.role === 'agent'),
        input.status,
        input.issue && JSON.stringify(input.issue),
        input.encryptedToken
      )
  }

  replace(bot: TelegramBot): boolean {
    return Boolean(
      this.db
        .prepare(`UPDATE telegram_bots SET
      default_project_id = ?, username = ?, display_name = ?, can_join_groups = ?,
      enabled = ?, status = ?, issue_json = ?, token_ciphertext = ?,
      generation = generation + 1 WHERE id = ? AND generation = ?`)
        .run(
          bot.defaultProjectId,
          bot.username,
          bot.displayName,
          Number(bot.canJoinGroups),
          Number(bot.enabled),
          bot.status,
          bot.issue && JSON.stringify(bot.issue),
          bot.encryptedToken,
          bot.id,
          bot.generation
        ).changes
    )
  }

  setStatus(bot: TelegramBot, status: TelegramBot['status'], issue: TelegramIssue | null): boolean {
    const issueJson = issue && JSON.stringify(issue)
    return Boolean(
      this.db
        .prepare(`UPDATE telegram_bots SET status = ?, issue_json = ?
      WHERE id = ? AND generation = ? AND (status <> ? OR issue_json IS NOT ?)`)
        .run(status, issueJson, bot.id, bot.generation, status, issueJson).changes
    )
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM telegram_bots WHERE id = ?').run(id)
  }

  persistUpdates(bot: TelegramBot, updates: readonly TelegramUpdate[], now: number): void {
    if (updates.length === 0) return
    withTransaction(this.db, () => {
      const live = this.get(bot.id)
      if (!live?.enabled || live.generation !== bot.generation) return
      const offset = now - live.cursorAt >= 6 * 86_400_000 ? 0 : live.offset
      const insert = this.db.prepare(`INSERT OR IGNORE INTO telegram_updates
        (bot_id, update_id, generation, payload_json, received_at) VALUES (?, ?, ?, ?, ?)`)
      let nextOffset = offset
      for (const update of updates) {
        if (update.id < offset) continue
        insert.run(bot.id, update.id, bot.generation, JSON.stringify(update), now)
        nextOffset = Math.max(nextOffset, update.id + 1)
      }
      if (nextOffset > offset) {
        this.db
          .prepare('UPDATE telegram_bots SET offset = ?, cursor_at = ? WHERE id = ?')
          .run(nextOffset, now, bot.id)
      }
    })
  }

  pendingUpdates(botId: string): { update: TelegramUpdate; generation: number }[] {
    const rows = this.db
      .prepare(`SELECT payload_json, generation FROM telegram_updates
      WHERE bot_id = ? AND payload_json IS NOT NULL ORDER BY update_id LIMIT 100`)
      .all(botId) as {
      payload_json: string
      generation: number
    }[]
    return rows.map(({ payload_json, generation }) => ({
      update: JSON.parse(payload_json) as TelegramUpdate,
      generation
    }))
  }

  finishUpdate(botId: string, updateId: number): void {
    this.db
      .prepare('UPDATE telegram_updates SET payload_json = NULL WHERE bot_id = ? AND update_id = ?')
      .run(botId, updateId)
  }

  pruneUpdates(before: number): void {
    this.db
      .prepare('DELETE FROM telegram_updates WHERE payload_json IS NULL AND received_at < ?')
      .run(before)
  }

  owner(): { person: TelegramPerson | null; revision: number } {
    const row = this.db
      .prepare('SELECT owner_json, owner_revision FROM telegram_settings WHERE id = 1')
      .get() as {
      owner_json: string | null
      owner_revision: number
    }
    return {
      person: row.owner_json ? (JSON.parse(row.owner_json) as TelegramPerson) : null,
      revision: row.owner_revision
    }
  }

  setOwner(person: TelegramPerson | null): void {
    this.db
      .prepare(
        'UPDATE telegram_settings SET owner_json = ?, owner_revision = owner_revision + 1 WHERE id = 1'
      )
      .run(person && JSON.stringify(person))
  }

  revision(): number {
    return (
      this.db.prepare('SELECT revision FROM telegram_settings WHERE id = 1').get() as {
        revision: number
      }
    ).revision
  }

  bumpRevision(): void {
    this.db.exec('UPDATE telegram_settings SET revision = revision + 1 WHERE id = 1')
  }
}
