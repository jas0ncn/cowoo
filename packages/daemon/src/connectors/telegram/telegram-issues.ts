import { TelegramApiError } from '@cowoo/connector'
import type { TelegramIssue } from '@cowoo/shared'

export class TelegramConnectorError extends Error {
  constructor(
    readonly issue: TelegramIssue,
    readonly status: 400 | 403 | 404 | 409 | 429 | 502
  ) {
    super(issue.message)
  }
}

export function telegramError(
  code: TelegramIssue['code'],
  message: string,
  status: TelegramConnectorError['status'] = 409
): TelegramConnectorError {
  return new TelegramConnectorError({ code, message }, status)
}

export function telegramConnectionIssue(error: unknown, now: number): TelegramIssue {
  if (error instanceof TelegramApiError) {
    if (error.kind === 'invalid_token') {
      return {
        code: 'invalid_token',
        message: 'Telegram rejected the bot token. Replace it in Connectors.'
      }
    }
    if (error.kind === 'rate_limited') {
      return {
        code: 'rate_limited',
        message: 'Telegram is rate limiting this bot.',
        retryAt: now + 1000 * (error.options.retryAfter ?? 5)
      }
    }
    if (error.kind === 'conflict') {
      if (error.options.reason === 'webhook') return telegramWebhookIssue()
      return {
        code: 'polling_conflict',
        message: 'Another process is receiving updates for this bot.'
      }
    }
  }
  return { code: 'connection_failed', message: 'Cowoo could not complete the Telegram connection.' }
}

export function telegramWebhookIssue(): TelegramIssue {
  return {
    code: 'webhook_conflict',
    message: 'An existing webhook must be removed before Cowoo can receive updates.'
  }
}
