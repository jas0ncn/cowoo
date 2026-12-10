import type { DatabaseSync } from 'node:sqlite'
import type { Agent, TransportKind } from '@cowoo/shared'
import type { SessionHandle } from '@cowoo/agent-engine'

export function loadAgentSessionHandle(
  db: DatabaseSync,
  threadId: string,
  agent: Agent
): SessionHandle | undefined {
  const row = db
    .prepare(
      `SELECT transport, engine, native_session_id
       FROM thread_agent_sessions
       WHERE thread_id = ? AND agent_id = ?`
    )
    .get(threadId, agent.id) as
    | { transport: TransportKind; engine: Agent['engine']; native_session_id: string }
    | undefined
  if (!row || row.transport !== agent.transport || row.engine !== agent.engine) {
    return undefined
  }
  return {
    transport: row.transport,
    engine: row.engine,
    nativeSessionId: row.native_session_id
  }
}

export function saveAgentSessionHandle(
  db: DatabaseSync,
  threadId: string,
  agent: Agent,
  nativeSessionId: string
): void {
  const now = Date.now()
  db.prepare(
    `INSERT INTO thread_agent_sessions (thread_id, agent_id, transport, engine, native_session_id, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(thread_id, agent_id) DO UPDATE SET
       transport = excluded.transport,
       engine = excluded.engine,
       native_session_id = excluded.native_session_id,
       updated_at = excluded.updated_at`
  ).run(threadId, agent.id, agent.transport, agent.engine, nativeSessionId, now)
  db.prepare('DELETE FROM session_history_anchors WHERE thread_id = ? AND agent_id = ?').run(
    threadId,
    agent.id
  )

  db.prepare(
    `INSERT OR IGNORE INTO owned_native_sessions (engine, native_session_id, created_at)
     VALUES (?, ?, ?)`
  ).run(agent.engine, nativeSessionId, now)
}
