import { isThreadArchived, type DaemonWsEvent, type ThreadStatus } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { reconcileOrphanedStreamingMessages } from '../../chat/messages/thread-message-store.js'
import type { ProjectRepository } from '../../db/project-repository.js'
import type { CowooPaths } from '../../paths/cowoo-paths.js'
import { hasLiveSiblingDaemon } from '../../server/daemon-runtime-file.js'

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
  if (hasLiveSiblingDaemon(paths)) reconcileStaleRunningThreads(host)
  else {
    reconcileOrphanedStreamingMessages(host.db)
    host.db.exec("UPDATE messages SET steer_status = 'uncertain' WHERE steer_status = 'pending'")
  }
}
