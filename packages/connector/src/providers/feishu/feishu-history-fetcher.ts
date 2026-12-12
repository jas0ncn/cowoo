import type {
  BotCredentials,
  ChannelHistoryFailure,
  ChannelHistoryInput,
  ChannelHistoryResult,
  ResolvedRemoteMessage
} from '../../connector-provider-adapter.js'
import { assertFeishuOk, FeishuApiError, type FeishuApiTransport } from './feishu-http-client.js'
import {
  fetchFeishuMessageContent,
  normalizeFeishuHistoryMessage,
  type FeishuApiMessageItem
} from './feishu-message-fetcher.js'
import { FEISHU_GROUP_HISTORY_SCOPE } from './feishu-scopes.js'

const HISTORY_RESTRICTIONS = new Map([
  [230073, 'pre_join_history_disabled'],
  [231203, 'confidential_group'],
  [230027, 'external_group_restricted']
])

export function feishuHistoryFailure(error: unknown): ChannelHistoryFailure {
  const code = error instanceof FeishuApiError ? error.code : undefined
  if (code === 99991672) {
    return { ok: false, status: 'permission_missing', missingScope: FEISHU_GROUP_HISTORY_SCOPE }
  }
  const reason = code === undefined ? undefined : HISTORY_RESTRICTIONS.get(code)
  return code !== undefined && reason
    ? { ok: false, status: 'restricted', code, reason }
    : { ok: false, status: 'unavailable' }
}

export async function listFeishuChannelMessages(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  input: ChannelHistoryInput
): Promise<ChannelHistoryResult> {
  try {
    const limit = Math.max(1, Math.min(50, Math.trunc(input.limit)))
    const response = await transport.requestJson<{
      readonly items?: readonly FeishuApiMessageItem[]
      readonly page_token?: string
      readonly has_more?: boolean
    }>(credentials, {
      method: 'GET',
      path: '/open-apis/im/v1/messages',
      query: {
        container_id_type: input.threadId ? 'thread' : 'chat',
        container_id: input.threadId ?? input.chatId,
        sort_type: 'ByCreateTimeDesc',
        page_size: limit,
        page_token: input.cursor,
        user_id_type: 'open_id',
        with_sender_name: true
      }
    })
    const data = assertFeishuOk(response, 'Feishu group history unavailable')
    const items = (data.items ?? [])
      .slice(0, limit)
      .filter((item) => !item.chat_id || item.chat_id === input.chatId)
    const messages: ResolvedRemoteMessage[] = []
    const options = { ...input, expectedChatId: input.chatId, isContactApiSkipped: () => true }
    for (let index = 0; index < items.length; index += 5) {
      const batch = await Promise.all(
        items.slice(index, index + 5).map(async (item) => {
          if (item.message_id && item.msg_type === 'merge_forward' && !item.deleted) {
            try {
              const expanded = await fetchFeishuMessageContent(
                transport,
                credentials,
                item.message_id,
                options
              )
              if (expanded) return expanded
            } catch {
              // Keep the history entry if the forward itself cannot be expanded.
            }
          }
          return normalizeFeishuHistoryMessage(transport, credentials, item, [], options)
        })
      )
      for (const message of batch) if (message) messages.push(message)
    }
    return { ok: true, messages, nextCursor: data.has_more ? data.page_token : undefined }
  } catch (error) {
    return feishuHistoryFailure(error)
  }
}
