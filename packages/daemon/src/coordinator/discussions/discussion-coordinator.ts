import { deliveryEvent, type DiscussionMessageRow } from './discussion-queries.js'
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
  buildHeartbeatPrompt,
  buildPeerTurnPrompt,
  buildWrapUpPrompt
} from './discussion-prompts.js'
import {
  TurnCompletionFallback,
  type TurnCompletionFinish
} from '../turns/turn-completion-fallback.js'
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
    readonly relayId?: string
    readonly triggerMessageId?: string
  }): Message
  abortThread?(threadId: string): boolean
}

export interface DiscussionCoordinatorOptions {
  readonly heartbeatDelayMs?: number
  readonly maxHeartbeats?: number
}

export class DiscussionCoordinator {
  private readonly heartbeatTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly heartbeatDelayMs: number
  private readonly maxHeartbeats: number
  private readonly turnFallback: TurnCompletionFallback
  private stopped = false

  constructor(
    private readonly host: DiscussionCoordinatorHost,
    options?: DiscussionCoordinatorOptions
  ) {
    this.heartbeatDelayMs = options?.heartbeatDelayMs ?? DISCUSSION_HEARTBEAT_DELAY_MS
    this.maxHeartbeats = options?.maxHeartbeats ?? MAX_DISCUSSION_HEARTBEATS
    this.turnFallback = new TurnCompletionFallback(host)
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
        `SELECT *
         FROM discussion_messages
         WHERE discussion_id = ? AND thread_id = ? AND delivery_status = 'queued'
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(active.id, threadId) as unknown as DiscussionMessageRow[]

    if (queued.length === 0) return false

    const teammates = this.host.repository.listProjectAgents(project.id)
    const agentsById = new Map(teammates.map((agent) => [agent.id, agent]))

    const publishDelivery = (row: DiscussionMessageRow, dispatchedAt: number | null) =>
      this.host.broadcast(deliveryEvent(row, dispatchedAt))
    for (const row of queued) {
      const target = agentsById.get(row.to_agent_id)
      if (!target || target.archivedAt != null) {
        this.host.db
          .prepare("UPDATE discussion_messages SET delivery_status = 'cancelled' WHERE id = ?")
          .run(row.id)
        publishDelivery(row, null)
        continue
      }
      if (this.host.isAgentBusy(threadId, target.id)) continue

      const now = nowMs
      this.host.db
        .prepare(
          "UPDATE discussion_messages SET delivery_status = 'dispatched', dispatched_at = ? WHERE id = ?"
        )
        .run(now, row.id)
      publishDelivery(row, now)

      this.cancelHeartbeat(threadId)

      const fromName = agentsById.get(row.from_agent_id)?.name ?? 'Teammate'
      const participantNames = active.participants.map(
        (participant) => agentsById.get(participant.agentId)?.name ?? participant.agentId
      )

      const started = this.host.startAgentTurn({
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
        relayId: `discussion:${active.id}:${row.id}`,
        triggerMessageId: active.anchorMessageId ?? undefined
      })
      this.turnFallback.trackDiscussion(started, active.id, target.id)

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

  onAgentPublicMessage(threadId: string, waitForHuman: boolean): void {
    if (!waitForHuman) return
    const active = getActiveDiscussion(this.host.db, threadId)
    if (!active || active.status !== 'open') return
    this.cancelHeartbeat(threadId)
    const updated = setDiscussionWaitingForHuman(this.host.db, threadId, true)
    if (updated) this.host.broadcast({ kind: 'discussion_updated', discussion: updated })
  }

  onParticipantTurnStarted(threadId: string, agentId: string): void {
    const active = getActiveDiscussion(this.host.db, threadId)
    if (!active || active.status !== 'open') return
    if (!active.participants.some((participant) => participant.agentId === agentId)) return
    this.cancelHeartbeat(threadId)
    if (!active.waitingForHuman) return
    const updated = setDiscussionWaitingForHuman(this.host.db, threadId, false)
    if (updated) this.host.broadcast({ kind: 'discussion_updated', discussion: updated })
  }

  trackUserTurn(started: Message, triggerMessageId?: string): void {
    this.turnFallback.trackUser(started, triggerMessageId)
  }

  onTurnFinished(input: TurnCompletionFinish): void {
    this.turnFallback.onTurnFinished(input)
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
    this.host.broadcast({ kind: 'message_created', message: closed.noticeMessage })
    this.host.broadcast({ kind: 'discussion_closed', discussion: closed.discussion })
    return closed.discussion
  }

  requestClose(discussionId: string): ThreadDiscussion | null {
    const existing = getDiscussionById(this.host.db, discussionId)
    if (!existing || existing.status === 'closed') return null

    const { thread, project } = this.host.resolveThreadAndProject(existing.threadId)
    if (
      isThreadArchived(thread) ||
      thread.directAgentId ||
      isHiddenThread(this.host.db, existing.threadId)
    ) {
      return null
    }

    const teammates = this.host.repository.listProjectAgents(project.id)
    const target = this.pickHeartbeatTarget(existing, teammates)
    if (!target) return null

    this.cancelHeartbeat(existing.threadId)
    const agentsById = new Map(teammates.map((agent) => [agent.id, agent]))
    const participantNames = existing.participants.map(
      (participant) => agentsById.get(participant.agentId)?.name ?? participant.agentId
    )
    const now = Date.now()

    const started = this.host.startAgentTurn({
      project,
      thread,
      teammates,
      agent: target,
      prompt: buildWrapUpPrompt({ topic: existing.topic, participantNames }),
      createdAt: now,
      relayId: `discussion:${existing.id}:wrapup:${now}`,
      triggerMessageId: existing.anchorMessageId ?? undefined
    })
    this.turnFallback.trackDiscussion(started, existing.id, target.id)

    return existing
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

    const started = this.host.startAgentTurn({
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
      relayId: `discussion:${updated.id}:heartbeat:${updated.heartbeatCount}:${now}`,
      triggerMessageId: updated.anchorMessageId ?? undefined
    })
    this.turnFallback.trackDiscussion(started, updated.id, target.id)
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
