import { isThreadArchived, type DaemonWsEvent, type ThreadStatus } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../../db/project-repository.js'
import { withTransaction } from '../../db/row-mappers.js'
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

export function reconcileStartupThreadStates(
  host: ThreadStatusReconcilerHost,
  paths: CowooPaths
): void {
  withTransaction(host.db, () => {
    const siblings = listLiveSiblingDaemons(paths)
    const siblingsByPid = new Map(siblings.map((sibling) => [sibling.pid, sibling.instanceId]))
    const hasLegacySibling = siblings.some(({ instanceId }) => !instanceId)
    const owners = host.db
      .prepare(
        `SELECT DISTINCT streaming_owner_id AS id, streaming_owner_pid AS pid
         FROM messages WHERE status = 'streaming' AND streaming_owner_id IS NOT NULL`
      )
      .all() as Array<{ id: string; pid: number }>
    const exitedOwners: Array<string | null> = owners
      .filter(({ id, pid }) => {
        const siblingId = siblingsByPid.get(pid)
        if (siblingId) return siblingId !== id
        // An older process can keep running after its runtime file has been replaced.
        return pid === process.pid || !isPidAlive(pid)
      })
      .map(({ id }) => id)
    if (exitedOwners.length === owners.length && siblings.length === 0) {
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
