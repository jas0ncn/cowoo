import { randomUUID } from 'node:crypto'
import type {
  ArtifactSelectionRef,
  DiffQuoteReference,
  ScreenCaptureContext,
  MessageAttachment,
  MessageQuote,
  MessageOrigin,
  QueuedTurnItem,
  TurnReasoning
} from '@cowoo/shared'

export interface EnqueueTurnInput {
  readonly quote?: MessageQuote
  readonly screenContext?: ScreenCaptureContext
  readonly threadId: string
  readonly targetAgentId: string
  readonly content: string
  readonly reasoning?: TurnReasoning
  readonly attachments?: MessageAttachment[]
  readonly diffReferences?: DiffQuoteReference[]
  readonly artifactSelections?: ArtifactSelectionRef[]
  readonly recipientAgentIds?: readonly string[]
  readonly origin?: MessageOrigin
  readonly connectorContextHint?: string
  readonly otherMentionedAgents?: readonly string[]
}

export interface InternalQueuedTurn extends QueuedTurnItem {
  readonly quote?: MessageQuote
  readonly screenContext?: ScreenCaptureContext
  readonly diffReferences?: DiffQuoteReference[]
  readonly artifactSelections?: ArtifactSelectionRef[]
  readonly recipientAgentIds?: readonly string[]
  readonly origin?: MessageOrigin
  readonly connectorContextHint?: string
  readonly otherMentionedAgents?: readonly string[]
}

export class ThreadTurnQueue {
  private readonly queues = new Map<string, InternalQueuedTurn[]>()

  enqueue(input: EnqueueTurnInput, publishedId?: string): InternalQueuedTurn {
    const item: InternalQueuedTurn = {
      id: publishedId ?? randomUUID(),
      ...(publishedId && { published: true }),
      threadId: input.threadId,
      targetAgentId: input.targetAgentId,
      content: input.content,
      ...(input.screenContext ? { screenContext: input.screenContext } : {}),
      ...(input.quote ? { quote: input.quote } : {}),
      ...(input.reasoning ? { reasoning: input.reasoning } : {}),
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
      ...(input.diffReferences?.length ? { diffReferences: input.diffReferences } : {}),
      ...(input.artifactSelections?.length ? { artifactSelections: input.artifactSelections } : {}),
      ...(input.recipientAgentIds?.length ? { recipientAgentIds: input.recipientAgentIds } : {}),
      ...(input.origin ? { origin: input.origin } : {}),
      ...(input.connectorContextHint ? { connectorContextHint: input.connectorContextHint } : {}),
      createdAt: Date.now(),
      otherMentionedAgents: input.otherMentionedAgents
    }
    const list = this.queues.get(input.threadId) ?? []
    list.push(item)
    this.queues.set(input.threadId, list)
    return item
  }

  list(threadId: string): QueuedTurnItem[] {
    return (this.queues.get(threadId) ?? []).map((item) => ({
      id: item.id,
      ...(item.published && { published: true }),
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
