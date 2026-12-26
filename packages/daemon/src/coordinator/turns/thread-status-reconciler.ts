import {
  WOO_THREAD_ID,
  isThreadArchived,
  type DaemonWsEvent,
  type ThreadStatus
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../../db/project-repository.js'
import { rowToMessage, withTransaction, type MessageRow } from '../../db/row-mappers.js'
import { broadcastSettledTurn } from './turn-settlement.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import { isPidAlive, listLiveSiblingDaemons } from '../../server/daemon-runtime-file.js'

export interface ThreadStatusReconcilerHost {
  readonly db: DatabaseSync
  readonly repository: ProjectRepository
  hasActiveTurnsInThread(threadId: string): boolean
  setThreadStatus(threadId: string, status: ThreadStatus): void
}

export function updateAndBroadcastThreadStatus(
  deps: {
    readonly repository: ProjectRepository
    readonly broadcast: (event: DaemonWsEvent) => void
  },
  threadId: string,
  status: ThreadStatus
): void {
  deps.repository.updateThreadStatus(threadId, status)
  const meta = deps.repository.getThreadRoutingMeta(threadId)
  deps.broadcast({
    kind: 'thread_status_changed',
    threadId,
    status,
    ...(meta ? { projectId: meta.projectId } : {}),
    ...(meta?.directAgentId ? { directAgentId: meta.directAgentId } : {})
  })
}

export function settleThreadStatusWhenIdle(
  host: ThreadStatusReconcilerHost,
  threadId: string
): void {
  if (host.hasActiveTurnsInThread(threadId)) return
  const thread = host.repository.getThreadById(threadId)
  if (!thread || isThreadArchived(thread)) return
  const pending = host.db
    .prepare("SELECT 1 FROM handoff_events WHERE thread_id = ? AND status = 'pending_confirm'")
    .get(threadId)
  const nextStatus: ThreadStatus = pending ? 'paused_guard' : 'idle'
  if (thread.status !== nextStatus) host.setThreadStatus(threadId, nextStatus)
}

export function reconcileStaleRunningThreads(
  host: ThreadStatusReconcilerHost,
  threadIds?: readonly string[]
): void {
  const runningRows = threadIds
    ? threadIds.flatMap((id) => {
        const row = host.db
          .prepare(
            `SELECT t.id
             FROM threads t
             WHERE t.id = ?
               AND t.status = 'running'
               AND t.archived_at IS NULL
               AND NOT EXISTS (
                 SELECT 1 FROM messages m
                 WHERE m.thread_id = t.id AND m.status = 'streaming'
               )`
          )
          .get(id) as { id: string } | undefined
        return row ? [row] : []
      })
    : (host.db
        .prepare(
          `SELECT t.id
           FROM threads t
           WHERE t.status = 'running'
             AND t.archived_at IS NULL
             AND NOT EXISTS (
               SELECT 1 FROM messages m
               WHERE m.thread_id = t.id AND m.status = 'streaming'
             )`
        )
        .all() as { id: string }[])
  for (const { id } of runningRows) {
    if (host.hasActiveTurnsInThread(id)) continue
    settleThreadStatusWhenIdle(host, id)
  }
}

function streamingOwners(paths: CowooPaths) {
  const siblings = listLiveSiblingDaemons(paths)
  const siblingsByPid = new Map(siblings.map((sibling) => [sibling.pid, sibling.instanceId]))
  const hasLegacySibling = siblings.some(({ instanceId }) => !instanceId)
  return {
    hasSiblings: siblings.length > 0,
    hasLegacySibling,
    isLive(id: string | null, pid: number | null) {
      if (!id) return hasLegacySibling
      if (!pid || pid === process.pid) return false
      const siblingId = siblingsByPid.get(pid)
      // A daemon can outlive its runtime file. A new instance at the same PID cannot own the old turn.
      return siblingId ? siblingId === id : isPidAlive(pid)
    }
  }
}

export function listStreamingTurnIds(db: DatabaseSync, threadId: string): string[] {
  const rows = db
    .prepare(
      `SELECT id FROM messages
       WHERE thread_id = ? AND sender_type = 'agent' AND status = 'streaming'
         AND (turn_anchor = 1 OR thread_id = ?)`
    )
    .all(threadId, WOO_THREAD_ID) as { id: string }[]
  return rows.map(({ id }) => id)
}

export function reconcileStoppedTurn(
  deps: ThreadTurnRunnerDeps,
  host: ThreadStatusReconcilerHost,
  threadId: string,
  messageId: string
): boolean {
  const { db, paths } = deps
  const result = withTransaction(db, () => {
    const row = db
      .prepare(
        `SELECT * FROM messages
         WHERE thread_id = ? AND id = ? AND sender_type = 'agent'
           AND (turn_anchor = 1 OR thread_id = ?)`
      )
      .get(threadId, messageId, WOO_THREAD_ID) as
      | (MessageRow & {
          streaming_owner_id: string | null
          streaming_owner_pid: number | null
        })
      | undefined
    if (!row) return
    const aborted = row.status === 'streaming'
    if (aborted) {
      if (streamingOwners(paths).isLive(row.streaming_owner_id, row.streaming_owner_pid)) return
      row.status = 'aborted'
      row.completed_at ??= Date.now()
      db.prepare(
        `UPDATE messages SET status = 'aborted', completed_at = ?,
         streaming_owner_id = NULL, streaming_owner_pid = NULL
         WHERE thread_id = ? AND id = ? AND status = 'streaming'`
      ).run(row.completed_at, threadId, messageId)
      if (threadId === WOO_THREAD_ID) {
        db.prepare(
          "UPDATE woo_turns SET state = 'finished' WHERE response_message_id = ? AND state = 'running'"
        ).run(messageId)
      }
    }
    db.prepare('UPDATE messages SET turn_pending = 0 WHERE turn_id = ? AND turn_pending = 1').run(
      messageId
    )
    const publications = db
      .prepare('SELECT * FROM messages WHERE turn_id = ? ORDER BY created_at, rowid')
      .all(messageId) as unknown as MessageRow[]
    return { aborted, message: rowToMessage(row), publications }
  })
  if (!result) return false

  broadcastSettledTurn(deps, result.message, result.publications)
  reconcileStaleRunningThreads(host, [threadId])
  if (result.aborted && threadId === WOO_THREAD_ID) {
    deps.onWooTurnFinished?.(messageId)
  }
  return result.aborted
}

export function reconcileStartupThreadStates(
  host: ThreadStatusReconcilerHost,
  paths: CowooPaths
): void {
  withTransaction(host.db, () => {
    const { hasSiblings, hasLegacySibling, isLive } = streamingOwners(paths)
    const owners = host.db
      .prepare(
        `SELECT DISTINCT streaming_owner_id AS id, streaming_owner_pid AS pid
         FROM messages WHERE status = 'streaming' AND streaming_owner_id IS NOT NULL`
      )
      .all() as Array<{ id: string; pid: number }>
    const exitedOwners: Array<string | null> = owners
      .filter(({ id, pid }) => !isLive(id, pid))
      .map(({ id }) => id)
    if (exitedOwners.length === owners.length && !hasSiblings) {
      host.db
        .prepare(
          `UPDATE messages
         SET status = 'aborted', completed_at = COALESCE(completed_at, ?),
             streaming_owner_id = NULL, streaming_owner_pid = NULL
         WHERE status = 'streaming'`
        )
        .run(Date.now())
      host.db.exec('UPDATE messages SET turn_pending = 0 WHERE turn_pending = 1')
      host.db.exec("UPDATE messages SET steer_status = 'uncertain' WHERE steer_status = 'pending'")
      return
    }

    if (!hasLegacySibling) exitedOwners.push(null)
    const finalizePublications = host.db.prepare(
      `UPDATE messages SET turn_pending = 0
       WHERE turn_pending = 1 AND turn_id IN (
         SELECT id FROM messages WHERE status = 'streaming' AND streaming_owner_id IS ?
       )`
    )
    const abortTurns = host.db.prepare(
      `UPDATE messages
       SET status = 'aborted', completed_at = COALESCE(completed_at, ?),
           streaming_owner_id = NULL, streaming_owner_pid = NULL
       WHERE status = 'streaming' AND streaming_owner_id IS ?
       RETURNING thread_id`
    )
    const affectedThreadIds = new Set<string>()
    for (const ownerId of exitedOwners) {
      finalizePublications.run(ownerId)
      for (const { thread_id } of abortTurns.all(Date.now(), ownerId) as Array<{
        thread_id: string
      }>) {
        affectedThreadIds.add(thread_id)
      }
    }
    const settleSteering = `UPDATE messages SET steer_status = 'uncertain'
       WHERE steer_status = 'pending' AND NOT EXISTS (
         SELECT 1 FROM messages AS active
         WHERE active.thread_id = messages.thread_id AND active.status = 'streaming'
       )`
    if (!hasLegacySibling) {
      host.db.exec(settleSteering)
      return
    }
    const settleThreadSteering = host.db.prepare(`${settleSteering} AND thread_id = ?`)
    for (const threadId of affectedThreadIds) {
      settleThreadSteering.run(threadId)
    }
  })
  reconcileStaleRunningThreads(host)
}
