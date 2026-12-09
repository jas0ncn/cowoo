import { randomUUID } from 'node:crypto'
import type {
  ApprovalOption,
  InteractionResponseInput,
  PendingInteraction,
  TransportKind,
  UnifiedAgentEvent
} from '@cowoo/shared'
import { STANDARD_APPROVAL_OPTIONS } from '@cowoo/agent-engine'

export interface RegisteredInteraction {
  readonly interaction: PendingInteraction
  readonly transport: TransportKind
}

export function eventToPendingInteraction(
  event: UnifiedAgentEvent,
  context: {
    readonly threadId: string
    readonly messageId: string
    readonly agentId: string
    readonly nowMs?: number
  }
): PendingInteraction | null {
  const createdAt = context.nowMs ?? Date.now()
  if (event.type === 'permission_request') {
    return {
      requestId: event.requestId,
      kind: 'approval',
      threadId: context.threadId,
      messageId: context.messageId,
      agentId: context.agentId,
      title: event.title?.trim() || event.action,
      action: event.action,
      detail: event.detail,
      options:
        event.options && event.options.length > 0 ? event.options : [...STANDARD_APPROVAL_OPTIONS],
      createdAt
    }
  }
  if (event.type === 'ask_user_request') {
    return {
      requestId: event.requestId,
      kind: 'ask_user',
      threadId: context.threadId,
      messageId: context.messageId,
      agentId: context.agentId,
      questions: event.questions,
      createdAt
    }
  }
  return null
}

export interface LocalApprovalRequest {
  readonly threadId: string
  readonly messageId: string
  readonly agentId: string
  readonly title: string
  readonly action: string
  readonly detail?: string
  readonly options?: ApprovalOption[]
  readonly signal?: AbortSignal
}

/** Tracks in-flight approval and ask-user prompts across threads and agents. */
export class PendingInteractionRegistry {
  private readonly entries = new Map<string, RegisteredInteraction>()
  private readonly localResolvers = new Map<string, (response: InteractionResponseInput) => void>()

  register(interaction: PendingInteraction, transport: TransportKind): PendingInteraction {
    this.entries.set(interaction.requestId, { interaction, transport })
    return interaction
  }

  requestLocalApproval(
    params: LocalApprovalRequest,
    onRegistered: (interaction: PendingInteraction) => void
  ): Promise<'allow_once' | 'allow_always' | 'deny'> {
    const requestId = randomUUID()
    const interaction: PendingInteraction = {
      requestId,
      kind: 'approval',
      threadId: params.threadId,
      messageId: params.messageId,
      agentId: params.agentId,
      title: params.title,
      action: params.action,
      detail: params.detail,
      options: params.options ?? [
        { id: 'allow_once', label: 'Allow once', kind: 'allow_once' },
        { id: 'allow_session', label: 'Always allow site', kind: 'allow_session' },
        { id: 'deny', label: 'Deny', kind: 'deny' }
      ],
      createdAt: Date.now()
    }
    if (params.signal?.aborted) return Promise.resolve('deny')

    return new Promise((resolve) => {
      const abort = () => {
        this.localResolvers.delete(requestId)
        resolve('deny')
      }
      params.signal?.addEventListener('abort', abort, { once: true })
      this.localResolvers.set(requestId, (response) => {
        params.signal?.removeEventListener('abort', abort)
        if (response.kind !== 'approval') {
          resolve('deny')
          return
        }
        if (response.decision === 'allow_session') resolve('allow_always')
        else if (response.decision === 'allow_once') resolve('allow_once')
        else resolve('deny')
      })
      this.register(interaction, 'acp')
      onRegistered(interaction)
    })
  }

  resolveLocal(requestId: string, response: InteractionResponseInput): boolean {
    const resolver = this.localResolvers.get(requestId)
    if (!resolver) return false
    this.localResolvers.delete(requestId)
    resolver(response)
    return true
  }

  listForThread(threadId: string): PendingInteraction[] {
    const results: PendingInteraction[] = []
    for (const entry of this.entries.values()) {
      if (entry.interaction.threadId === threadId) {
        results.push(entry.interaction)
      }
    }
    return results.toSorted(
      (a, b) =>
        a.createdAt - b.createdAt ||
        (a.requestId < b.requestId ? -1 : a.requestId > b.requestId ? 1 : 0)
    )
  }

  listAll(): PendingInteraction[] {
    return [...this.entries.values()]
      .map((entry) => entry.interaction)
      .toSorted(
        (a, b) =>
          a.createdAt - b.createdAt ||
          (a.requestId < b.requestId ? -1 : a.requestId > b.requestId ? 1 : 0)
      )
  }

  peekThreadId(requestId: string): string | null {
    return this.entries.get(requestId)?.interaction.threadId ?? null
  }

  take(requestId: string): RegisteredInteraction | null {
    const existing = this.entries.get(requestId) ?? null
    if (existing) {
      this.entries.delete(requestId)
    }
    return existing
  }

  clearForMessage(messageId: string): PendingInteraction[] {
    const removed: PendingInteraction[] = []
    for (const [id, entry] of this.entries.entries()) {
      if (entry.interaction.messageId === messageId) {
        removed.push(entry.interaction)
        this.entries.delete(id)
        this.resolveLocal(id, { kind: 'approval', decision: 'deny' })
      }
    }
    return removed
  }
}
