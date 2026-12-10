import type { BotCredentials, MessageReactionState } from '../../connector-provider-adapter.js'
import { assertFeishuOk, type FeishuApiTransport } from './feishu-http-client.js'

export const FEISHU_REACTION_EMOJI_TYPES: Record<MessageReactionState, string> = {
  loading: 'OneSecond',
  done: 'DONE'
}

interface AddReactionData {
  readonly reaction_id?: string
}

export async function addFeishuMessageReaction(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  messageId: string,
  state: MessageReactionState
): Promise<{ readonly reactionId: string | null }> {
  const resp = await transport.requestJson<AddReactionData>(credentials, {
    method: 'POST',
    path: `/open-apis/im/v1/messages/${encodeURIComponent(messageId)}/reactions`,
    body: {
      reaction_type: {
        emoji_type: FEISHU_REACTION_EMOJI_TYPES[state]
      }
    }
  })
  const data = assertFeishuOk(resp, 'Feishu im/v1/messages reactions create failed')
  return { reactionId: data.reaction_id ?? null }
}

export async function removeFeishuMessageReaction(
  transport: FeishuApiTransport,
  credentials: BotCredentials,
  messageId: string,
  reactionId: string
): Promise<void> {
  const resp = await transport.requestJson(credentials, {
    method: 'DELETE',
    path: `/open-apis/im/v1/messages/${encodeURIComponent(messageId)}/reactions/${encodeURIComponent(reactionId)}`
  })
  assertFeishuOk(resp, 'Feishu im/v1/messages reactions delete failed')
}
