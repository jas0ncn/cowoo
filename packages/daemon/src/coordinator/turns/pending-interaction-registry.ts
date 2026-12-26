import { randomUUID } from 'node:crypto'
import type {
  ApprovalOption,
  ConnectorAuthSessionStatus,
  ConnectorBotScope,
  ConnectorProviderId,
  InteractionResponseInput,
  PendingConnectorAuthInteraction,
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

export interface LocalConnectorAuthRequest {
  readonly threadId: string
  readonly messageId: string
  readonly agentId: string
  readonly provider: ConnectorProviderId
  readonly scope: ConnectorBotScope
  readonly targetAgentId: string | null
  readonly targetAgentName: string | null
  readonly defaultProjectId: string | null
  readonly sessionId: string
  readonly status: ConnectorAuthSessionStatus
  readonly qrUrl: string | null
  readonly expiresAt: number | null
  readonly errorMessage: string | null
  readonly signal?: AbortSignal
}

/** Tracks in-flight approval, ask-user, and connector-auth prompts across threads and agents. */
export class PendingInteractionRegistry {
  private readonly entries = new Map<string, RegisteredInteraction>()
  private readonly localResolvers = new Map<string, (response: InteractionResponseInput) => void>()

  register(interaction: PendingInteraction, transport: TransportKind): PendingInteraction {
    this.entries.set(interaction.requestId, { interaction, transport })
    return interaction
  }

  registerConnectorAuth(
    params: LocalConnectorAuthRequest,
    onRegistered: (interaction: PendingConnectorAuthInteraction) => void,
    onCancelled?: () => void
  ): {
    readonly requestId: string
    readonly interaction: PendingConnectorAuthInteraction
  } {
    const requestId = randomUUID()
    const interaction: PendingConnectorAuthInteraction = {
      requestId,
      kind: 'connector_auth',
      threadId: params.threadId,
      messageId: params.messageId,
      agentId: params.agentId,
      provider: params.provider,
      scope: params.scope,
      targetAgentId: params.targetAgentId,
      targetAgentName: params.targetAgentName,
      defaultProjectId: params.defaultProjectId,
      sessionId: params.sessionId,
      status: params.status,
      qrUrl: params.qrUrl,
      expiresAt: params.expiresAt,
      errorMessage: params.errorMessage,
      createdAt: Date.now()
    }
    const abort = () => {
      this.entries.delete(requestId)
      this.localResolvers.delete(requestId)
      onCancelled?.()
    }
    if (params.signal?.aborted) {
      onCancelled?.()
    } else {
      params.signal?.addEventListener('abort', abort, { once: true })
      this.localResolvers.set(requestId, (response) => {
        params.signal?.removeEventListener('abort', abort)
        if (response.kind === 'connector_auth' && response.cancelled) {
          onCancelled?.()
        }
      })
      this.register(interaction, 'acp')
      onRegistered(interaction)
    }
    return { requestId, interaction }
  }

  updateConnectorAuth(
    requestId: string,
    patch: Partial<
      Pick<PendingConnectorAuthInteraction, 'status' | 'qrUrl' | 'expiresAt' | 'errorMessage'>
    >
  ): PendingConnectorAuthInteraction | null {
    const existing = this.entries.get(requestId)
    if (!existing || existing.interaction.kind !== 'connector_auth') return null
    const updated: PendingConnectorAuthInteraction = {
      ...existing.interaction,
      ...patch
    }
    this.entries.set(requestId, { ...existing, interaction: updated })
    return updated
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
        this.resolveLocal(
          id,
          entry.interaction.kind === 'connector_auth'
            ? { kind: 'connector_auth', cancelled: true }
            : { kind: 'approval', decision: 'deny' }
        )
      }
    }
    return removed
  }
}

export function deniedResponse(interaction: { kind: string }): InteractionResponseInput {
  return interaction.kind === 'ask_user'
    ? { kind: 'ask_user', cancelled: true, answers: {} }
    : { kind: 'approval', decision: 'deny' }
}
