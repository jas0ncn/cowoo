import type { DatabaseSync } from 'node:sqlite'
import {
  isThreadArchived,
  type Agent,
  type Message,
  type Project,
  type Thread
} from '@cowoo/shared'
import type { ProjectRepository } from '../../db/project-repository.js'
import { isHiddenThread } from '../../connectors/connector-native-group-visibility.js'
import { getActiveDiscussion } from '../discussions/discussion-store.js'
import {
  buildDiscussionCompletionCheckPrompt,
  buildUserCompletionCheckPrompt
} from './turn-completion-prompts.js'

export interface TurnCompletionFallbackHost {
  readonly db: DatabaseSync
  readonly repository: ProjectRepository
  resolveThreadAndProject(threadId: string): { thread: Thread; project: Project }
  isAgentBusy(threadId: string, agentId: string): boolean
  startAgentTurn(params: {
    readonly project: Project
    readonly thread: Thread
    readonly teammates: readonly Agent[]
    readonly agent: Agent
    readonly prompt: string
    readonly createdAt: number
    readonly relayId?: string
    readonly triggerMessageId?: string
  }): Message
}

export interface TurnCompletionFinish {
  readonly messageId: string
  readonly threadId: string
  readonly agentId: string
  readonly status: Message['status']
  readonly communicationTools?: ReadonlySet<string>
}

type PendingTurnWake =
  | {
      readonly kind: 'discussion'
      readonly discussionId: string
      readonly threadId: string
      readonly agentId: string
    }
  | {
      readonly kind: 'user'
      readonly threadId: string
      readonly agentId: string
      readonly triggerMessageId?: string
    }

export class TurnCompletionFallback {
  private readonly wakes = new Map<string, PendingTurnWake>()

  constructor(private readonly host: TurnCompletionFallbackHost) {}

  trackDiscussion(started: Message, discussionId: string, agentId: string): void {
    this.wakes.set(started.id, {
      kind: 'discussion',
      discussionId,
      threadId: started.threadId,
      agentId
    })
  }

  trackUser(started: Message, triggerMessageId?: string): void {
    this.wakes.set(started.id, {
      kind: 'user',
      threadId: started.threadId,
      agentId: started.senderAgentId ?? '',
      triggerMessageId
    })
  }

  onTurnFinished(input: TurnCompletionFinish): void {
    const wake = this.wakes.get(input.messageId)
    if (!wake) return
    this.wakes.delete(input.messageId)
    if (input.status !== 'done' || input.communicationTools?.size) return
    if (
      this.host.db
        .prepare(
          "SELECT 1 FROM messages WHERE turn_id = ? AND turn_anchor = 0 AND sender_type = 'agent' LIMIT 1"
        )
        .get(input.messageId)
    )
      return
    if (wake.threadId !== input.threadId || wake.agentId !== input.agentId) return
    if (this.host.isAgentBusy(wake.threadId, wake.agentId)) return

    if (wake.kind === 'discussion') this.nudgeDiscussion(input, wake)
    else this.nudgeUser(input, wake)
  }

  private nudgeDiscussion(
    input: TurnCompletionFinish,
    wake: Extract<PendingTurnWake, { kind: 'discussion' }>
  ): void {
    const active = getActiveDiscussion(this.host.db, wake.threadId)
    if (
      !active ||
      active.id !== wake.discussionId ||
      active.status !== 'open' ||
      active.waitingForHuman
    )
      return
    const { thread, project } = this.host.resolveThreadAndProject(wake.threadId)
    if (isThreadArchived(thread) || thread.directAgentId || isHiddenThread(this.host.db, thread.id))
      return
    const teammates = this.host.repository.listProjectAgents(project.id)
    const agent = teammates.find((item) => item.id === wake.agentId && item.archivedAt == null)
    if (!agent) return
    const agentsById = new Map(teammates.map((item) => [item.id, item]))
    const participantNames = active.participants.map(
      (participant) => agentsById.get(participant.agentId)?.name ?? participant.agentId
    )
    const now = Date.now()
    this.host.startAgentTurn({
      project,
      thread,
      teammates,
      agent,
      prompt: buildDiscussionCompletionCheckPrompt({ topic: active.topic, participantNames }),
      createdAt: now,
      relayId: `discussion:${active.id}:noaction:${input.messageId}:${now}`,
      triggerMessageId: active.anchorMessageId ?? undefined
    })
  }

  private nudgeUser(
    input: TurnCompletionFinish,
    wake: Extract<PendingTurnWake, { kind: 'user' }>
  ): void {
    const { thread, project } = this.host.resolveThreadAndProject(wake.threadId)
    if (isThreadArchived(thread)) return
    const teammates = this.host.repository.listProjectAgents(project.id)
    const agent = teammates.find((item) => item.id === wake.agentId && item.archivedAt == null)
    if (!agent) return
    const now = Date.now()
    this.host.startAgentTurn({
      project,
      thread,
      teammates,
      agent,
      prompt: buildUserCompletionCheckPrompt(),
      createdAt: now,
      relayId: `turn-check:${input.messageId}:${now}`,
      triggerMessageId: wake.triggerMessageId
    })
  }
}
