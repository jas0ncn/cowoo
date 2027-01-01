import type {
  TelegramBotSummary,
  TelegramIssue,
  TelegramPerson,
  TelegramPosition
} from '@cowoo/shared'
import type { TFunction } from 'i18next'

export function telegramBotStatus(
  t: TFunction,
  bot: TelegramBotSummary | null | undefined
): string {
  switch (bot?.status) {
    case 'connected':
      return t('connectors.status_connected', 'Connected')
    case 'connecting':
      return t('connectors.status_connecting', 'Connecting')
    case 'disabled':
      return t('telegram.disabled', 'Disabled')
    case 'reconnecting':
      return t('connectors.weixinStatusReconnecting', 'Reconnecting')
    case 'invalid_token':
      return t('telegram.invalidToken', 'Bot token invalid')
    case 'webhook_conflict':
      return t('telegram.webhook', 'Webhook configured')
    case 'rate_limited':
      return t('telegram.rateLimited', 'Rate limited')
    case 'error':
      return t('connectors.status_error', 'Error')
    default:
      return t('connectors.notConnected', 'Not connected')
  }
}

export function telegramPersonLabel(person: TelegramPerson): string {
  return `${person.displayName} · ${person.username ? `@${person.username} · ` : ''}${person.userId}`
}

export function telegramTopicLabel(t: TFunction, source: TelegramPosition): string | null {
  if (source.topic === 'general') return t('telegram.general', 'General')
  if (source.topic !== 'topic') return null
  return (
    source.topicTitle ??
    t('telegram.topicId', 'Topic {{id}}', { id: source.messageThreadId ?? '—' })
  )
}

export function telegramIssueText(
  t: TFunction,
  { code, retryAt }: Pick<TelegramIssue, 'code' | 'retryAt'>
): string {
  switch (code) {
    case 'invalid_token':
    case 'invalid_bot':
      return t(
        'telegram.invalidTokenHelp',
        'Check the bot token in BotFather, then enter it again.'
      )
    case 'duplicate_bot':
    case 'role_occupied':
      return t(
        'telegram.duplicateBot',
        'A bot already uses this role or token. Select a different bot or disconnect the current one.'
      )
    case 'bot_mismatch':
      return t(
        'telegram.botMismatch',
        'Enter a token for the same bot, or disconnect it before switching bots.'
      )
    case 'polling_conflict':
      return t(
        'telegram.pollingConflict',
        'Another service is receiving updates for this bot. Stop it before reconnecting Cowoo.'
      )
    case 'rate_limited':
      return retryAt === undefined
        ? t(
            'telegram.rateLimitedHelp',
            'Telegram is limiting requests. Try again after the limit clears.'
          )
        : t('telegram.rateLimitedUntil', 'Telegram limited requests. Try again at {{time}}.', {
            time: new Date(retryAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
          })
    case 'not_paired':
    case 'owner_mismatch':
      return t(
        'telegram.pairingRequired',
        'Pair your Telegram account to use private chat or bind a group.'
      )
    case 'pairing_expired':
    case 'binding_expired':
      return t('telegram.requestExpired', 'This link expired. Create a new link.')
    case 'confirmation_required':
    case 'binding_changed':
    case 'not_found':
      return t(
        'telegram.bindingChanged',
        'The connection or request changed. Reload and review it again.'
      )
    case 'agent_unavailable':
    case 'project_unavailable':
      return t(
        'telegram.targetUnavailable',
        'This agent or project is unavailable. Choose an active target.'
      )
    case 'bot_not_in_group':
      return t(
        'telegram.botNotInGroup',
        'Add the bot in Telegram and make sure it can send messages, then try again.'
      )
    case 'group_unavailable':
    case 'topic_unavailable':
      return t(
        'telegram.groupUnavailable',
        'The group or topic is unavailable. Check it in Telegram.'
      )
    case 'approval_expired':
      return t(
        'telegram.approvalExpired',
        'This request expired. Ask the requester to send a new one.'
      )
    case 'full_access_unavailable':
      return t('telegram.approvalUnavailable', 'This request cannot run with Full access.')
    case 'forbidden':
    case 'not_authorized':
      return t(
        'telegram.notAuthorized',
        'This action requires an authorized account in Cowoo Desktop.'
      )
    case 'bot_unavailable':
      return t('telegram.botUnavailable', 'Enable a connected Telegram bot and try again.')
    case 'reply_rejected':
      return t(
        'telegram.replyRejected',
        'Telegram rejected the reply. Check the bot and conversation permissions.'
      )
    case 'delivery_uncertain':
      return t(
        'telegram.deliveryUncertain',
        'Check Telegram for the reply before sending it again.'
      )
    default:
      return t(
        'telegram.actionFailed',
        'The Telegram action failed. Check the connection and try again.'
      )
  }
}
