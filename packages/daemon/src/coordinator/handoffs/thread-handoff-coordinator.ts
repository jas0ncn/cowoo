import type { DatabaseSync } from 'node:sqlite'
import type { Agent, DaemonWsEvent, HandoffEvent, Message, Project, Thread } from '@cowoo/shared'
import type { ProjectRepository } from '../../db/project-repository.js'
import { buildHandoffPrompt } from './handoff-prompt.js'
import type { DaemonLogWriter } from '../../server/daemon-log.js'
import { dequeueNextHandoff, getHandoffById, setHandoffStatus } from './handoff-dispatcher.js'

export interface HandoffCoordinatorHost {
  readonly db: DatabaseSync
  readonly repository: ProjectRepository
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly log?: DaemonLogWriter
  resolveThreadAndProject(threadId: string): { thread: Thread; project: Project }
  hasActiveTurnsInThread(threadId: string): boolean
  setThreadStatus(threadId: string, status: Thread['status']): void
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

function requirePendingHandoff(db: DatabaseSync, handoffId: string): HandoffEvent {
  const existing = getHandoffById(db, handoffId)
  if (!existing) throw new Error(`Handoff not found: ${handoffId}`)
  if (existing.status !== 'pending_confirm') {
    throw new Error(`Handoff "${handoffId}" is already ${existing.status}.`)
  }
  return existing
}

export function approvePendingHandoff(
  host: HandoffCoordinatorHost,
  handoffId: string
): { readonly handoff: HandoffEvent; readonly agentMessage: Message | null } {
  const existing = requirePendingHandoff(host.db, handoffId)
  const { thread, project } = host.resolveThreadAndProject(existing.threadId)
  const teammates = host.repository.listProjectAgents(project.id)
  const toAgent = teammates.find((a) => a.id === existing.toAgentId)
  const fromAgent = teammates.find((a) => a.id === existing.fromAgentId)
  if (!toAgent) {
    host.log?.({ event: 'handoff_target_missing', handoffId: existing.id, threadId: thread.id })
    throw new Error(`Target agent not found: ${existing.toAgentId}`)
  }

  const now = Date.now()
  const status = host.isAgentBusy(thread.id, toAgent.id) ? 'queued' : 'dispatched'
  host.db
    .prepare(
      'UPDATE handoff_events SET confirmed_at = ?, status = ?, dispatched_at = ? WHERE id = ?'
    )
    .run(now, status, status === 'dispatched' ? now : null, existing.id)
  const dispatched = getHandoffById(host.db, existing.id) ?? existing
  host.broadcast({ kind: 'handoff_updated', handoff: dispatched })
  const agentMessage =
    status === 'dispatched'
      ? host.startAgentTurn({
          project,
          thread,
          teammates,
          agent: toAgent,
          prompt: deliveryPrompt(host.db, fromAgent?.name ?? 'Teammate', dispatched),
          createdAt: now + 1,
          relayId: dispatched.id,
          triggerMessageId: dispatched.sourceMessageId
        })
      : null
  return { handoff: dispatched, agentMessage }
}

export function cancelPendingHandoff(
  host: HandoffCoordinatorHost,
  handoffId: string
): HandoffEvent {
  const existing = requirePendingHandoff(host.db, handoffId)
  const cancelled = setHandoffStatus(host.db, existing.id, 'cancelled') ?? {
    ...existing,
    status: 'cancelled' as const
  }
  host.broadcast({ kind: 'handoff_updated', handoff: cancelled })
  if (!host.hasActiveTurnsInThread(cancelled.threadId)) {
    host.setThreadStatus(cancelled.threadId, 'idle')
  }
  return cancelled
}

function deliveryPrompt(db: DatabaseSync, name: string, handoff: HandoffEvent): string {
  const source = db
    .prepare('SELECT turn_id FROM messages WHERE id = ?')
    .get(handoff.sourceMessageId) as { turn_id: string | null } | undefined
  if (!source?.turn_id) return buildHandoffPrompt(name, handoff)
  return `Message from ${name} (message ID: ${handoff.sourceMessageId}):\n\n${handoff.content}`
}

function settleIdleThreadStatus(host: HandoffCoordinatorHost, threadId: string): void {
  if (host.hasActiveTurnsInThread(threadId)) return
  const pending = host.db
    .prepare("SELECT 1 FROM handoff_events WHERE thread_id = ? AND status = 'pending_confirm'")
    .get(threadId)
  host.setThreadStatus(threadId, pending ? 'paused_guard' : 'idle')
}

export function drainNextThreadHandoff(host: HandoffCoordinatorHost, threadId: string): boolean {
  const { thread, project } = host.resolveThreadAndProject(threadId)
  const queued = host.db
    .prepare(
      "SELECT id, to_agent_id FROM handoff_events WHERE thread_id = ? AND status = 'queued' ORDER BY created_at, rowid"
    )
    .all(thread.id) as { id: string; to_agent_id: string }[]
  const next = queued.find((item) => !host.isAgentBusy(threadId, item.to_agent_id))
  if (!next) {
    settleIdleThreadStatus(host, threadId)
    return false
  }

  const decision = dequeueNextHandoff(host.db, { threadId: thread.id, handoffId: next.id })
  if (decision.action === 'none') {
    settleIdleThreadStatus(host, threadId)
    return false
  }
  if (decision.action === 'pause') {
    host.setThreadStatus(thread.id, 'paused_guard')
    host.broadcast({
      kind: 'handoff_updated',
      handoff: decision.handoff,
      guardReason: decision.guardReason
    })
    return true
  }
  const teammates = host.repository.listProjectAgents(project.id)
  const toAgent = teammates.find((a) => a.id === decision.handoff.toAgentId)
  const fromAgent = teammates.find((a) => a.id === decision.handoff.fromAgentId)
  host.broadcast({ kind: 'handoff_updated', handoff: decision.handoff })
  if (!toAgent) {
    host.log?.({
      event: 'handoff_target_missing',
      handoffId: decision.handoff.id,
      threadId: thread.id
    })
    const cancelled = setHandoffStatus(host.db, decision.handoff.id, 'cancelled')
    if (cancelled) host.broadcast({ kind: 'handoff_updated', handoff: cancelled })
    if (!host.hasActiveTurnsInThread(thread.id)) host.setThreadStatus(thread.id, 'idle')
    return true
  }
  host.startAgentTurn({
    project,
    thread,
    teammates,
    agent: toAgent,
    prompt: deliveryPrompt(host.db, fromAgent?.name ?? 'Teammate', decision.handoff),
    createdAt: Date.now(),
    relayId: decision.handoff.id,
    triggerMessageId: decision.handoff.sourceMessageId
  })
  return true
}
