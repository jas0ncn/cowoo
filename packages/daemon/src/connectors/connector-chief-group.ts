import { buildFeishuInteractiveCard, FeishuApiError, FEISHU_CARD_MAX_BYTES } from '@cowoo/connector'
import type { ChiefGroupRoute } from '../chief/chief-group-route.js'
import type { OutboundDispatchDeps } from './connector-outbound-dispatch.js'

export function chiefGroupCard(markdown: string): string {
  const card = buildFeishuInteractiveCard({ headerTitle: 'Chief', markdown })
  if (Buffer.byteLength(card, 'utf8') > FEISHU_CARD_MAX_BYTES)
    throw new Error('The Chief group message is too large.')
  return card
}

export async function prepareChiefGroup(
  deps: Pick<OutboundDispatchDeps, 'connectorRepo' | 'getAdapter' | 'getBotCredentials'>,
  route: ChiefGroupRoute
) {
  const { connectorRepo } = deps
  const adapter = deps.getAdapter('feishu')
  const bot = connectorRepo.getBotById(route.botId)
  if (
    !adapter ||
    !bot?.enabled ||
    bot.provider !== 'feishu' ||
    !connectorRepo.ensureProvider('feishu').enabled
  )
    throw new Error('The group connector is unavailable.')
  const credentials = await deps.getBotCredentials(bot)
  if (!credentials) throw new Error('The group bot is unavailable.')
  const audience =
    (await adapter
      .getChannelAudience?.(credentials, route.chatId)
      .catch(() => 'unknown' as const)) ?? 'unknown'

  return {
    audience,
    speakerIdentity: `${bot.domain}:${bot.externalAppId}`,
    async send(threadId: string, messageId: string, cardJson: string) {
      const currentBot = connectorRepo.getBotById(bot.id)
      if (
        !currentBot?.enabled ||
        currentBot.externalAppId !== bot.externalAppId ||
        currentBot.secretCiphertext !== bot.secretCiphertext ||
        !connectorRepo.ensureProvider('feishu').enabled
      )
        return { status: 'failed' as const }
      try {
        const result = await adapter.sendCard(credentials, {
          receiveIdType: 'chat_id',
          receiveId: route.chatId,
          replyToMessageId: route.rootMessageId,
          replyInThread: route.rootMessageId ? true : undefined,
          idempotencyKey: messageId,
          cardJson
        })
        connectorRepo.recordOutboundMessage({
          provider: 'feishu',
          externalMessageId: result.externalMessageId,
          cowooMessageId: messageId,
          threadId,
          botId: bot.id
        })
        return { status: 'synced' as const, externalMessageId: result.externalMessageId }
      } catch (error) {
        // A transport interruption may have occurred after acceptance.
        const definitive =
          error instanceof FeishuApiError &&
          ((error.httpStatus != null && error.httpStatus >= 400 && error.httpStatus < 500) ||
            (error.code != null && error.httpStatus == null))
        return { status: definitive ? ('failed' as const) : ('uncertain' as const) }
      }
    }
  }
}
