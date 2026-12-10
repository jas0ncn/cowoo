import { randomUUID } from 'node:crypto'
import type {
  DiffQuoteReference,
  MessageAttachment,
  MessageOrigin,
  QueuedTurnItem,
  TurnReasoning
} from '@cowoo/shared'

export interface EnqueueTurnInput {
  readonly threadId: string
  readonly targetAgentId: string
  readonly content: string
  readonly reasoning?: TurnReasoning
  readonly attachments?: MessageAttachment[]
  readonly diffReferences?: DiffQuoteReference[]
  readonly origin?: MessageOrigin
  readonly connectorContextHint?: string
  readonly triggerMessageId?: string
  readonly otherMentionedAgents?: readonly string[]
  readonly appendThreadTitlePrompt?: boolean
  readonly alreadyRecordedUserMessage?: boolean
}

export interface InternalQueuedTurn extends QueuedTurnItem {
  readonly diffReferences?: DiffQuoteReference[]
  readonly origin?: MessageOrigin
  readonly connectorContextHint?: string
  readonly triggerMessageId?: string
  readonly otherMentionedAgents?: readonly string[]
  readonly appendThreadTitlePrompt?: boolean
  readonly alreadyRecordedUserMessage?: boolean
}

export class ThreadTurnQueue {
  private readonly queues = new Map<string, InternalQueuedTurn[]>()

  enqueue(input: EnqueueTurnInput): InternalQueuedTurn {
    const item: InternalQueuedTurn = {
      id: randomUUID(),
      threadId: input.threadId,
      targetAgentId: input.targetAgentId,
      content: input.content,
      ...(input.reasoning ? { reasoning: input.reasoning } : {}),
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
      ...(input.diffReferences?.length ? { diffReferences: input.diffReferences } : {}),
      ...(input.origin ? { origin: input.origin } : {}),
      ...(input.connectorContextHint ? { connectorContextHint: input.connectorContextHint } : {}),
      createdAt: Date.now(),
      triggerMessageId: input.triggerMessageId,
      otherMentionedAgents: input.otherMentionedAgents,
      appendThreadTitlePrompt: input.appendThreadTitlePrompt,
      alreadyRecordedUserMessage: input.alreadyRecordedUserMessage
    }
    const list = this.queues.get(input.threadId) ?? []
    list.push(item)
    this.queues.set(input.threadId, list)
    return item
  }

  list(threadId: string): QueuedTurnItem[] {
    return (this.queues.get(threadId) ?? []).map((item) => ({
      id: item.id,
      threadId: item.threadId,
      targetAgentId: item.targetAgentId,
      content: item.content,
      ...(item.reasoning ? { reasoning: item.reasoning } : {}),
      ...(item.attachments ? { attachments: item.attachments } : {}),
      createdAt: item.createdAt
    }))
  }

  get(threadId: string, queueId: string): InternalQueuedTurn | null {
    return this.queues.get(threadId)?.find((item) => item.id === queueId) ?? null
  }

  remove(threadId: string, queueId: string): InternalQueuedTurn | null {
    const list = this.queues.get(threadId)
    if (!list) return null
    const index = list.findIndex((item) => item.id === queueId)
    if (index === -1) return null
    const [removed] = list.splice(index, 1)
    if (list.length === 0) this.queues.delete(threadId)
    return removed ?? null
  }

  promoteToFrontForAgent(threadId: string, queueId: string): InternalQueuedTurn | null {
    const list = this.queues.get(threadId)
    if (!list) return null
    const index = list.findIndex((item) => item.id === queueId)
    if (index === -1) return null
    const [item] = list.splice(index, 1)
    if (!item) return null
    list.unshift(item)
    return item
  }

  takeNextForAgent(threadId: string, agentId: string): InternalQueuedTurn | null {
    const list = this.queues.get(threadId)
    if (!list) return null
    const index = list.findIndex((item) => item.targetAgentId === agentId)
    if (index === -1) return null
    const [item] = list.splice(index, 1)
    if (list.length === 0) this.queues.delete(threadId)
    return item ?? null
  }

  clearThread(threadId: string): InternalQueuedTurn[] {
    const list = this.queues.get(threadId) ?? []
    this.queues.delete(threadId)
    return list
  }
}
