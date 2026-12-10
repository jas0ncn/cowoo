import type { Thread } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import type { ThreadTurnRunner } from '../../coordinator/turns/thread-turn-runner.js'

export type ThreadBusyReason =
  | 'streaming'
  | 'queued'
  | 'pending_handoff'
  | 'pending_interaction'
  | 'paused_guard'

export function getThreadBusyReason(
  db: DatabaseSync,
  turnRunner: Pick<
    ThreadTurnRunner,
    'hasActiveTurnsInThread' | 'listThreadQueue' | 'listThreadInteractions'
  >,
  thread: Pick<Thread, 'id' | 'status'>
): ThreadBusyReason | null {
  if (thread.status === 'paused_guard') return 'paused_guard'
  if (turnRunner.listThreadInteractions(thread.id).length > 0) return 'pending_interaction'
  if (
    turnRunner.hasActiveTurnsInThread(thread.id) ||
    thread.status === 'running' ||
    Boolean(
      db
        .prepare("SELECT 1 FROM messages WHERE thread_id = ? AND status = 'streaming' LIMIT 1")
        .get(thread.id)
    )
  ) {
    return 'streaming'
  }
  if (turnRunner.listThreadQueue(thread.id).length > 0) return 'queued'
  if (
    db
      .prepare(
        "SELECT 1 FROM handoff_events WHERE thread_id = ? AND status IN ('queued', 'pending_confirm') LIMIT 1"
      )
      .get(thread.id)
  ) {
    return 'pending_handoff'
  }
  return null
}
