import {
  WOO_THREAD_ID,
  type DaemonRuntimeInfo,
  type Message,
  type MessageAttachment,
  type QueuedTurnItem,
  type SendMessageInput
} from '@cowoo/shared'
import { conversationApiPath, daemonFetch } from '../lib/daemon-client'

export interface PostThreadMessageResponse {
  userMessage: Message | null
  agentMessage?: Message | null
  agentMessages?: Message[]
  queuedItems?: QueuedTurnItem[]
}

export function postThreadMessage(
  daemon: DaemonRuntimeInfo,
  threadId: string,
  payload: {
    targetAgentId: string
    content: string
    reasoningByAgentId?: SendMessageInput['reasoningByAgentId']
    attachments?: readonly MessageAttachment[]
    targetAgentIds?: readonly string[]
    diffReferences?: Readonly<SendMessageInput['diffReferences']>
    quote?: Message['quote']
    screenContext?: Message['screenContext']
    artifactSelections?: Readonly<SendMessageInput['artifactSelections']>
  },
  signal?: AbortSignal
): Promise<PostThreadMessageResponse> {
  const woo = threadId === WOO_THREAD_ID
  return daemonFetch<PostThreadMessageResponse>(
    daemon,
    `${conversationApiPath(threadId)}/messages`,
    {
      method: 'POST',
      signal,
      body: JSON.stringify({
        targetAgentId: woo ? undefined : payload.targetAgentId,
        targetAgentIds: !woo && payload.targetAgentIds?.length ? payload.targetAgentIds : undefined,
        reasoningByAgentId: woo ? undefined : payload.reasoningByAgentId,
        diffReferences: !woo && payload.diffReferences?.length ? payload.diffReferences : undefined,
        artifactSelections:
          !woo && payload.artifactSelections?.length ? payload.artifactSelections : undefined,
        content: payload.content,
        ...(payload.attachments?.length ? { attachments: payload.attachments } : {}),
        ...(payload.quote ? { quote: payload.quote } : {}),
        screenContext: woo ? undefined : payload.screenContext
      })
    }
  )
}
