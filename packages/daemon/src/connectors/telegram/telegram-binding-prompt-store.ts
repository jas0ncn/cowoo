import type { DatabaseSync } from 'node:sqlite'

export interface TelegramBindingPromptLocation {
  chatId: string
  positionKey: string
  botId: string
  botGeneration: number
  ownerRevision: number
}

export class TelegramBindingPromptStore {
  constructor(private readonly db: DatabaseSync) {}

  get(location: TelegramBindingPromptLocation): { messageId: string; sentAt: number } | undefined {
    return this.db
      .prepare(`SELECT message_id AS messageId, sent_at AS sentAt FROM telegram_binding_prompts
      WHERE chat_id = $chatId AND position_key = $positionKey AND bot_id = $botId
        AND bot_generation = $botGeneration AND owner_revision = $ownerRevision`)
      .get({ ...location }) as { messageId: string; sentAt: number } | undefined
  }

  save(location: TelegramBindingPromptLocation, messageId: string, sentAt: number): void {
    this.db
      .prepare(`INSERT INTO telegram_binding_prompts
      (chat_id, position_key, bot_id, bot_generation, owner_revision, message_id, sent_at)
      VALUES ($chatId, $positionKey, $botId, $botGeneration, $ownerRevision, $messageId, $sentAt)
      ON CONFLICT (chat_id, position_key, bot_id) DO UPDATE SET
        message_id = excluded.message_id, sent_at = excluded.sent_at,
        bot_generation = excluded.bot_generation, owner_revision = excluded.owner_revision`)
      .run({ ...location, messageId, sentAt })
  }

  clearPosition(chatId: string, positionKey: string): void {
    this.db
      .prepare('DELETE FROM telegram_binding_prompts WHERE chat_id = ? AND position_key = ?')
      .run(chatId, positionKey)
  }

  clearChat(chatId: string, botId?: string): void {
    if (botId) {
      this.db
        .prepare('DELETE FROM telegram_binding_prompts WHERE chat_id = ? AND bot_id = ?')
        .run(chatId, botId)
    } else {
      this.db.prepare('DELETE FROM telegram_binding_prompts WHERE chat_id = ?').run(chatId)
    }
  }
}
