import type { DatabaseSync } from 'node:sqlite'

export interface CowooMcpCallerIds {
  readonly projectId: string
  readonly threadId: string
  readonly agentId: string
}

/** True when the caller agent is the assigned coordinator of the project owning the active thread. */
export function isProjectManager(db: DatabaseSync, caller: CowooMcpCallerIds): boolean {
  return Boolean(
    db
      .prepare(
        'SELECT 1 FROM projects JOIN threads ON threads.project_id = projects.id WHERE projects.id = ? AND manager_agent_id = ? AND threads.id = ?'
      )
      .get(caller.projectId, caller.agentId, caller.threadId)
  )
}

export function isDirectThread(db: DatabaseSync, threadId: string): boolean {
  return Boolean(
    db.prepare('SELECT 1 FROM threads WHERE id = ? AND direct_agent_id IS NOT NULL').get(threadId)
  )
}
