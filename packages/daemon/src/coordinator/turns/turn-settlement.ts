import { diagnosticErrorCode, type Message } from '@cowoo/shared'
import { setTimeout as delay } from 'node:timers/promises'
import { updateMessageRow } from '../../chat/messages/thread-message-store.js'
import { rowToMessage, withTransaction, type MessageRow } from '../../db/row-mappers.js'
import type { ThreadTurnRunnerDeps } from './thread-turn-runner-deps.js'

export function isLockConflict(error: unknown) {
  // node:sqlite includes the primary SQLITE_BUSY or SQLITE_LOCKED code in the low byte.
  const code = (error as { errcode?: number })?.errcode
  const primary = typeof code === 'number' ? code & 0xff : undefined
  return primary === 5 || primary === 6
}

export function retryTurnWrite<T>(write: () => T, keepTrying?: () => boolean): T | Promise<T> {
  // Keep uncontended commits synchronous with the removal of the in-memory turn.
  try {
    return write()
  } catch (error) {
    if (!isLockConflict(error)) throw error
  }
  return retryAfterLock()

  async function retryAfterLock() {
    let wait = 25
    for (let attempt = 1; ; attempt++) {
      await delay(wait)
      wait = Math.min(wait * 2, 500)
      try {
        return write()
      } catch (error) {
        if (!isLockConflict(error) || (attempt >= 7 && !keepTrying?.())) throw error
      }
    }
  }
}

export function commitTurn(
  db: ThreadTurnRunnerDeps['db'],
  message: Message,
  engine: string,
  checkpoint?: { sid: string; tid: string },
  beforeCommit?: () => void
) {
  return withTransaction(db, () => {
    if (checkpoint && message.status === 'done') {
      message.nativeTurnId = checkpoint.tid
      db.prepare(`UPDATE messages SET native_turn_id = ?, checkpoint_sid = ?, checkpoint_engine = ?
        WHERE thread_id = ? AND (id = ? OR turn_id = ?)`).run(
        checkpoint.tid,
        checkpoint.sid,
        engine,
        message.threadId,
        message.id,
        message.id
      )
    }
    updateMessageRow(db, message)
    // Opening messages in a new thread can belong to this turn too.
    const publications = db
      .prepare(`UPDATE messages SET turn_pending = 0, turn_model = ?
        WHERE turn_id = ? AND turn_pending = 1 RETURNING *`)
      .all(message.turnModel ?? null, message.id) as unknown as MessageRow[]
    beforeCommit?.()
    return publications
  })
}

export function broadcastSettledTurn(
  deps: Pick<ThreadTurnRunnerDeps, 'broadcast' | 'log'>,
  anchor: Message,
  publications: MessageRow[]
): void {
  function send(message: Message) {
    try {
      deps.broadcast({ kind: 'message_updated', message })
    } catch (error) {
      deps.log?.({
        event: 'message_update_failed',
        messageId: message.id,
        code: diagnosticErrorCode(error)
      })
    }
  }
  send(anchor)
  for (const publication of publications) send(rowToMessage(publication))
}
