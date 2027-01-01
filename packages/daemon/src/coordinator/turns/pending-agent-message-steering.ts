import type { AgentEngineAdapter } from '@cowoo/agent-engine'
import type { TransportKind } from '@cowoo/shared'
import { rowToHandoff, type HandoffRow } from '../../db/row-mappers.js'
import { telegramOriginForMessage } from '../../connectors/telegram/telegram-event-boundary.js'
import { getActiveDiscussion } from '../discussions/discussion-store.js'
import { buildPeerSteerPrompt } from '../discussions/discussion-prompts.js'
import { evaluateConsecutiveHandoffGuard } from '../handoffs/handoff-rate-limiter.js'
import { buildHandoffSteerPrompt } from '../handoffs/handoff-prompt.js'
import { getHandoffById } from '../handoffs/handoff-dispatcher.js'
import type { ActiveAgentTurns, ActiveTurnRecord } from './active-agent-turns.js'
import { steerActiveTurn } from './steer-queued-turn.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'

interface QueuedDiscussionRow {
  readonly id: string
  readonly from_agent_id: string
  readonly content: string
}

export class PendingAgentMessageSteering {
  constructor(
    private readonly deps: ThreadTurnRunnerDeps,
    private readonly activeTurns: ActiveAgentTurns,
    private readonly adapters: Record<TransportKind, AgentEngineAdapter>
  ) {}

  async steerPending(threadId: string, agentId?: string): Promise<void> {
    const activeTurns = (
      agentId
        ? [this.activeTurns.findForAgent(threadId, agentId)]
        : [...this.activeTurns.values()].filter((turn) => turn.threadId === threadId)
    ).filter((turn): turn is ActiveTurnRecord => Boolean(turn))
    for (const active of activeTurns) {
      if (!this.canSteer(active) || active.steering) continue
      const completion = Promise.withResolvers<void>()
      active.steering = { queueId: `agent-message:${active.agentId}`, done: completion.promise }
      try {
        await this.steerHandoffs(active)
        await this.steerDiscussionMessages(active)
      } finally {
        active.steering = undefined
        completion.resolve()
      }
    }
  }

  private canSteer(active: ActiveTurnRecord): boolean {
    return (
      active.engineStarted &&
      !active.origin &&
      !active.controller.signal.aborted &&
      active.snapshot.status === 'streaming'
    )
  }

  private namesForThread(threadId: string): Map<string, string> | null {
    const thread = this.deps.repository.getThreadById(threadId)
    const project = thread && this.deps.repository.getProjectById(thread.projectId)
    if (!thread || !project) return null
    return new Map(
      this.deps.repository.listProjectAgents(project.id).map((agent) => [agent.id, agent.name])
    )
  }

  private async steerHandoffs(active: ActiveTurnRecord): Promise<void> {
    const rows = this.deps.db
      .prepare(
        `SELECT * FROM handoff_events
         WHERE thread_id = ? AND to_agent_id = ? AND status = 'queued'
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(active.threadId, active.agentId) as unknown as HandoffRow[]
    if (rows.length === 0) return
    const names = this.namesForThread(active.threadId)
    if (!names) return
    for (const row of rows) {
      if (active.controller.signal.aborted || active.snapshot.status !== 'streaming') return
      const handoff = rowToHandoff(row)
      // Telegram handoffs need a separate turn with the original request's scoped authorization.
      if (telegramOriginForMessage(this.deps.db, handoff.sourceMessageId)) continue
      if (row.confirmed_at == null) {
        const guard = evaluateConsecutiveHandoffGuard(this.deps.db, {
          threadId: active.threadId,
          fromAgentId: handoff.fromAgentId,
          toAgentId: handoff.toAgentId
        })
        if (!guard.allowed) continue
      }
      const claimed = this.deps.db
        .prepare(
          "UPDATE handoff_events SET status = 'dispatched', dispatched_at = ? WHERE id = ? AND status = 'queued'"
        )
        .run(Date.now(), handoff.id)
      if (claimed.changes === 0) continue
      const fromName = names.get(handoff.fromAgentId) ?? 'Teammate'
      const delivery = await steerActiveTurn(this.deps, this.adapters[active.transport], active, {
        prompt: buildHandoffSteerPrompt(fromName, handoff)
      })
      if (delivery === 'rejected') {
        this.deps.db
          .prepare(
            "UPDATE handoff_events SET status = 'queued', dispatched_at = NULL WHERE id = ? AND status = 'dispatched'"
          )
          .run(handoff.id)
        return
      }
      const updated = getHandoffById(this.deps.db, handoff.id)
      if (updated) this.deps.broadcast({ kind: 'handoff_updated', handoff: updated })
    }
  }

  private async steerDiscussionMessages(active: ActiveTurnRecord): Promise<void> {
    const discussion = getActiveDiscussion(this.deps.db, active.threadId)
    if (!discussion || discussion.status !== 'open') return
    const rows = this.deps.db
      .prepare(
        `SELECT id, from_agent_id, content FROM discussion_messages
         WHERE discussion_id = ? AND to_agent_id = ? AND delivery_status = 'queued'
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(discussion.id, active.agentId) as unknown as QueuedDiscussionRow[]
    if (rows.length === 0) return
    const names = this.namesForThread(active.threadId)
    if (!names) return
    const participantNames = discussion.participants.map(
      (participant) => names.get(participant.agentId) ?? participant.agentId
    )
    for (const row of rows) {
      if (active.controller.signal.aborted || active.snapshot.status !== 'streaming') return
      const claimed = this.deps.db
        .prepare(
          "UPDATE discussion_messages SET delivery_status = 'dispatched', dispatched_at = ? WHERE id = ? AND delivery_status = 'queued'"
        )
        .run(Date.now(), row.id)
      if (claimed.changes === 0) continue
      const fromName = names.get(row.from_agent_id) ?? 'Teammate'
      const delivery = await steerActiveTurn(this.deps, this.adapters[active.transport], active, {
        prompt: buildPeerSteerPrompt({
          topic: discussion.topic,
          participantNames,
          fromName,
          content: row.content
        })
      })
      if (delivery === 'rejected') {
        this.deps.db
          .prepare(
            "UPDATE discussion_messages SET delivery_status = 'queued', dispatched_at = NULL WHERE id = ? AND delivery_status = 'dispatched'"
          )
          .run(row.id)
        return
      }
    }
  }
}
