import type { DatabaseSync } from 'node:sqlite'
import {
  isThreadArchived,
  type Agent,
  type DaemonWsEvent,
  type Message,
  type Project,
  type Thread,
  type ThreadDiscussion
} from '@cowoo/shared'
import type { ProjectRepository } from '../../db/project-repository.js'
import { isHiddenThread } from '../../connectors/connector-native-group-visibility.js'
import type { DaemonLogWriter } from '../../server/daemon-log.js'
import {
  approvePausedDiscussion,
  DISCUSSION_HEARTBEAT_DELAY_MS,
  forceCloseDiscussion,
  getActiveDiscussion,
  getDiscussionById,
  incrementDiscussionHeartbeat,
  MAX_DISCUSSION_HEARTBEATS,
  setDiscussionWaitingForHuman
} from './discussion-store.js'

export interface DiscussionCoordinatorHost {
  readonly db: DatabaseSync
  readonly repository: ProjectRepository
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly log?: DaemonLogWriter
  resolveThreadAndProject(threadId: string): { thread: Thread; project: Project }
  hasActiveTurnsInThread(threadId: string): boolean
  hasPendingInteractions(threadId: string): boolean
  isAgentBusy(threadId: string, agentId: string): boolean
  startAgentTurn(params: {
    readonly project: Project
    readonly thread: Thread
    readonly teammates: readonly Agent[]
    readonly agent: Agent
    readonly prompt: string
    readonly createdAt: number
    readonly triggerMessageId?: string
  }): Message
  abortThread?(threadId: string): boolean
}

export interface DiscussionCoordinatorOptions {
  readonly heartbeatDelayMs?: number
  readonly maxHeartbeats?: number
}

interface QueuedPeerRow {
  id: string
  discussion_id: string
  from_agent_id: string
  to_agent_id: string
  content: string
  created_at: number
}

function buildPeerTurnPrompt(input: {
  readonly topic: string
  readonly participantNames: readonly string[]
  readonly fromName: string
  readonly content: string
}): string {
  return [
    `[Internal Discussion: "${input.topic}"]`,
    `Participants: ${input.participantNames.join(', ')}`,
    `Private peer message from ${input.fromName}:`,
    '',
    input.content,
    '',
    '---',
    'You are inside an active internal discussion.',
    '- Use `send_to_peer` to reply or bring in another teammate (invisible to the user timeline).',
    '- Use `read_discussion` if you need earlier peer messages from this discussion.',
    '- Use `send_message` ONLY when you need to ask the user a question or share an urgent update directly with the user.',
    '- Once the work is done and a conclusion is ready, any member may call `close_discussion` with the final user-facing summary.'
  ].join('\n')
}

function buildHeartbeatPrompt(input: {
  readonly topic: string
  readonly participantNames: readonly string[]
  readonly heartbeatNumber: number
  readonly maxHeartbeats: number
}): string {
  return [
    `[Discussion Heartbeat (${input.heartbeatNumber}/${input.maxHeartbeats}): "${input.topic}"]`,
    `Participants: ${input.participantNames.join(', ')}`,
    '',
    'All teammates in this open internal discussion have stopped and no peer messages are queued, yet the discussion is still open.',
    'Please call `read_discussion` to review the latest peer messages and current progress, then either:',
    '1. Continue the discussion via `send_to_peer` if follow-up work is still needed,',
    '2. Ask the user for clarification or unblock via `send_message` if human input is needed, or',
    '3. Call `close_discussion` with the final user-facing summary if the task is complete.'
  ].join('\n')
}

export class DiscussionCoordinator {
  private readonly heartbeatTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly heartbeatDelayMs: number
  private readonly maxHeartbeats: number
  private stopped = false

  constructor(
    private readonly host: DiscussionCoordinatorHost,
    options?: DiscussionCoordinatorOptions
  ) {
    this.heartbeatDelayMs = options?.heartbeatDelayMs ?? DISCUSSION_HEARTBEAT_DELAY_MS
    this.maxHeartbeats = options?.maxHeartbeats ?? MAX_DISCUSSION_HEARTBEATS
  }

  drainNextPeerMessage(threadId: string, nowMs = Date.now()): boolean {
    if (this.stopped) return false
    const active = getActiveDiscussion(this.host.db, threadId)
    if (!active || active.status !== 'open') return false

    const { thread, project } = this.host.resolveThreadAndProject(threadId)
    if (isThreadArchived(thread) || thread.directAgentId || isHiddenThread(this.host.db, threadId))
      return false

    const queued = this.host.db
      .prepare(
        `SELECT id, discussion_id, from_agent_id, to_agent_id, content, created_at
         FROM discussion_messages
         WHERE discussion_id = ? AND thread_id = ? AND delivery_status = 'queued'
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(active.id, threadId) as unknown as QueuedPeerRow[]

    if (queued.length === 0) return false

    const teammates = this.host.repository.listProjectAgents(project.id)
    const agentsById = new Map(teammates.map((agent) => [agent.id, agent]))

    for (const row of queued) {
      const target = agentsById.get(row.to_agent_id)
      if (!target || target.archivedAt != null) {
        this.host.db
          .prepare("UPDATE discussion_messages SET delivery_status = 'cancelled' WHERE id = ?")
          .run(row.id)
        continue
      }
      if (this.host.isAgentBusy(threadId, target.id)) continue

      const now = nowMs
      this.host.db
        .prepare(
          "UPDATE discussion_messages SET delivery_status = 'dispatched', dispatched_at = ? WHERE id = ?"
        )
        .run(now, row.id)

      this.cancelHeartbeat(threadId)

      const fromName = agentsById.get(row.from_agent_id)?.name ?? 'Teammate'
      const participantNames = active.participants.map(
        (participant) => agentsById.get(participant.agentId)?.name ?? participant.agentId
      )

      this.host.startAgentTurn({
        project,
        thread,
        teammates,
        agent: target,
        prompt: buildPeerTurnPrompt({
          topic: active.topic,
          participantNames,
          fromName,
          content: row.content
        }),
        createdAt: Math.max(now, row.created_at + 1),
        triggerMessageId: active.anchorMessageId ?? undefined
      })

      const refreshed = getDiscussionById(this.host.db, active.id)
      if (refreshed) this.host.broadcast({ kind: 'discussion_updated', discussion: refreshed })
      return true
    }

    return false
  }

  scheduleHeartbeatIfStalled(threadId: string): void {
    this.cancelHeartbeat(threadId)
    if (this.stopped) return

    const stall = this.checkStallCandidate(threadId)
    if (!stall) return

    const timer = setTimeout(() => {
      this.heartbeatTimers.delete(threadId)
      this.fireHeartbeat(threadId)
    }, this.heartbeatDelayMs)
    this.heartbeatTimers.set(threadId, timer)
  }

  cancelHeartbeat(threadId: string): void {
    const timer = this.heartbeatTimers.get(threadId)
    if (!timer) return
    clearTimeout(timer)
    this.heartbeatTimers.delete(threadId)
  }

  onUserMessage(threadId: string): void {
    this.cancelHeartbeat(threadId)
    const updated = setDiscussionWaitingForHuman(this.host.db, threadId, false)
    if (updated) this.host.broadcast({ kind: 'discussion_updated', discussion: updated })
  }

  onAgentPublicMessage(threadId: string, triggeredHandoff: boolean): void {
    if (triggeredHandoff) return
    const active = getActiveDiscussion(this.host.db, threadId)
    if (!active || active.status !== 'open') return
    this.cancelHeartbeat(threadId)
    const updated = setDiscussionWaitingForHuman(this.host.db, threadId, true)
    if (updated) this.host.broadcast({ kind: 'discussion_updated', discussion: updated })
  }

  approveDiscussion(discussionId: string): ThreadDiscussion | null {
    const updated = approvePausedDiscussion(this.host.db, discussionId)
    if (!updated) return null
    this.host.broadcast({ kind: 'discussion_updated', discussion: updated })
    while (this.drainNextPeerMessage(updated.threadId)) {
      // Dispatch all approved queued messages for idle teammates.
    }
    this.scheduleHeartbeatIfStalled(updated.threadId)
    return getDiscussionById(this.host.db, discussionId)
  }

  forceClose(discussionId: string): ThreadDiscussion | null {
    const existing = getDiscussionById(this.host.db, discussionId)
    if (!existing) return null
    this.cancelHeartbeat(existing.threadId)
    this.host.abortThread?.(existing.threadId)
    const closed = forceCloseDiscussion(this.host.db, discussionId)
    if (!closed) return null
    this.host.broadcast({ kind: 'discussion_closed', discussion: closed })
    return closed
  }

  reconcileStartupDiscussions(): void {
    const openRows = this.host.db
      .prepare("SELECT thread_id FROM thread_discussions WHERE status = 'open'")
      .all() as { thread_id: string }[]

    for (const row of openRows) {
      try {
        let drained = false
        while (this.drainNextPeerMessage(row.thread_id)) drained = true
        if (!drained) this.scheduleHeartbeatIfStalled(row.thread_id)
      } catch {
        // Ignore orphan open discussions whose thread or project no longer exists on startup.
      }
    }
  }

  stop(): void {
    this.stopped = true
    for (const timer of this.heartbeatTimers.values()) clearTimeout(timer)
    this.heartbeatTimers.clear()
  }

  private checkStallCandidate(threadId: string): {
    readonly discussion: ThreadDiscussion
    readonly thread: Thread
    readonly project: Project
  } | null {
    if (this.stopped) return null
    const discussion = getActiveDiscussion(this.host.db, threadId)
    if (!discussion || discussion.status !== 'open') return null
    if (discussion.waitingForHuman) return null
    if (discussion.heartbeatCount >= this.maxHeartbeats) return null
    if (this.host.hasActiveTurnsInThread(threadId)) return null
    if (this.host.hasPendingInteractions(threadId)) return null

    const queuedPeer = this.host.db
      .prepare(
        "SELECT 1 FROM discussion_messages WHERE discussion_id = ? AND delivery_status = 'queued' LIMIT 1"
      )
      .get(discussion.id)
    if (queuedPeer) return null

    const pendingHandoff = this.host.db
      .prepare(
        "SELECT 1 FROM handoff_events WHERE thread_id = ? AND status IN ('queued', 'pending_confirm') LIMIT 1"
      )
      .get(threadId)
    if (pendingHandoff) return null

    const { thread, project } = this.host.resolveThreadAndProject(threadId)
    if (isThreadArchived(thread) || thread.directAgentId || isHiddenThread(this.host.db, threadId))
      return null
    return { discussion, thread, project }
  }

  private fireHeartbeat(threadId: string): void {
    const stall = this.checkStallCandidate(threadId)
    if (!stall) return

    const { discussion, thread, project } = stall
    const teammates = this.host.repository.listProjectAgents(project.id)
    const target = this.pickHeartbeatTarget(discussion, teammates)
    if (!target) return

    const now = Date.now()
    const updated = incrementDiscussionHeartbeat(this.host.db, discussion.id, now)
    if (!updated) return
    this.host.broadcast({ kind: 'discussion_updated', discussion: updated })

    const agentsById = new Map(teammates.map((agent) => [agent.id, agent]))
    const participantNames = updated.participants.map(
      (participant) => agentsById.get(participant.agentId)?.name ?? participant.agentId
    )

    this.host.startAgentTurn({
      project,
      thread,
      teammates,
      agent: target,
      prompt: buildHeartbeatPrompt({
        topic: updated.topic,
        participantNames,
        heartbeatNumber: updated.heartbeatCount,
        maxHeartbeats: this.maxHeartbeats
      }),
      createdAt: now,
      triggerMessageId: updated.anchorMessageId ?? undefined
    })
  }

  private pickHeartbeatTarget(
    discussion: ThreadDiscussion,
    teammates: readonly Agent[]
  ): Agent | null {
    const activeById = new Map(
      teammates.filter((agent) => agent.archivedAt == null).map((agent) => [agent.id, agent])
    )
    const initiator = activeById.get(discussion.initiatorAgentId)
    if (initiator) return initiator

    const recentRow = this.host.db
      .prepare(
        `SELECT from_agent_id FROM discussion_messages
         WHERE discussion_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT 1`
      )
      .get(discussion.id) as { from_agent_id: string } | undefined
    if (recentRow) {
      const recent = activeById.get(recentRow.from_agent_id)
      if (recent) return recent
    }

    for (const participant of discussion.participants) {
      const member = activeById.get(participant.agentId)
      if (member) return member
    }
    return null
  }
}
