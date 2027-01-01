import {
  TelegramApiError,
  type TelegramClient,
  type TelegramIncomingMessage
} from '@cowoo/connector'
import type { DaemonLogWriter } from '../../server/daemon-log.js'

export async function sendTelegramReadReceipt(
  client: Pick<TelegramClient, 'setMessageReaction'>,
  token: string,
  message: TelegramIncomingMessage,
  signal: AbortSignal,
  log?: DaemonLogWriter
): Promise<void> {
  try {
    await client.setMessageReaction(
      token,
      { chatId: message.chat.id, messageId: message.message_id, emoji: '🫡' },
      signal
    )
  } catch (error) {
    if (signal.aborted) return
    const code =
      error instanceof TelegramApiError ? (error.options.reason ?? error.kind) : 'unknown'
    log?.({ event: 'telegram_reaction_failed', code })
  }
}
