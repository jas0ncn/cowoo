import { randomBytes, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { engineDisplayName, type Agent, type EngineKind, type TransportKind } from '@cowoo/shared'
import type { HandoffHistoryResult } from './agent-handoff-history.js'

export interface AgentSessionRecord {
  readonly engine: EngineKind
  readonly transport: TransportKind
  readonly nativeSessionId: string
}

export interface RuntimeSnapshot {
  readonly engine: EngineKind
  readonly engineName: string
  readonly modelId: string | null
  readonly modelLabel: string | null
}

export interface SelectedModel {
  readonly id: string | null
  readonly label: string | null
}

export interface AgentHandoffRow {
  readonly id: string
  readonly projectId: string
  readonly threadId: string
  readonly agentId: string
  readonly turnId: string
  readonly previousNativeSessionId: string
  readonly previousEngine: EngineKind
  readonly previousEngineName: string
  readonly previousTransport: TransportKind | null
  readonly previousModelKnown: boolean
  readonly previousModelId: string | null
  readonly previousModelLabel: string | null
  readonly nextEngine: EngineKind
  readonly nextEngineName: string
  readonly nextModelId: string | null
  readonly nextModelLabel: string | null
  readonly nextNativeSessionId: string | null
  readonly noticeMessageId: string | null
  readonly refToken: string
  readonly status: string
  readonly historyInjected: boolean
  readonly historyTruncated: boolean
}

interface AgentHandoffDbRow {
  id: string
  project_id: string
  thread_id: string
  agent_id: string
  turn_id: string
  previous_native_session_id: string
  previous_engine: string
  previous_engine_name: string
  previous_transport: string | null
  previous_model_known: number
  previous_model_id: string | null
  previous_model_label: string | null
  next_engine: string
  next_engine_name: string
  next_model_id: string | null
  next_model_label: string | null
  next_native_session_id: string | null
  notice_message_id: string | null
  ref_token: string
  status: string
  history_injected: number
  history_truncated: number
}

interface RuntimeSnapshotRow {
  engine: string
  engine_name: string
  model_id: string | null
  model_label: string | null
}

const HANDOFF_COLUMNS = `id, project_id, thread_id, agent_id, turn_id, previous_native_session_id,
  previous_engine, previous_engine_name, previous_transport, previous_model_known,
  previous_model_id, previous_model_label, next_engine, next_engine_name,
  next_model_id, next_model_label, next_native_session_id, notice_message_id,
  ref_token, status, history_injected, history_truncated`

function mapHandoffRow(row: AgentHandoffDbRow): AgentHandoffRow {
  return {
    id: row.id,
    projectId: row.project_id,
    threadId: row.thread_id,
    agentId: row.agent_id,
    turnId: row.turn_id,
    previousNativeSessionId: row.previous_native_session_id,
    previousEngine: row.previous_engine as EngineKind,
    previousEngineName: row.previous_engine_name,
    previousTransport: row.previous_transport as TransportKind | null,
    previousModelKnown: row.previous_model_known === 1,
    previousModelId: row.previous_model_id,
    previousModelLabel: row.previous_model_label,
    nextEngine: row.next_engine as EngineKind,
    nextEngineName: row.next_engine_name,
    nextModelId: row.next_model_id,
    nextModelLabel: row.next_model_label,
    nextNativeSessionId: row.next_native_session_id,
    noticeMessageId: row.notice_message_id,
    refToken: row.ref_token,
    status: row.status,
    historyInjected: row.history_injected === 1,
    historyTruncated: row.history_truncated === 1
  }
}

export function loadRawAgentSessionRecord(
  db: DatabaseSync,
  threadId: string,
  agentId: string
): AgentSessionRecord | undefined {
  const row = db
    .prepare(
      `SELECT engine, transport, native_session_id FROM thread_agent_sessions
       WHERE thread_id = ? AND agent_id = ?`
    )
    .get(threadId, agentId) as
    | { engine: string; transport: string; native_session_id: string }
    | undefined
  if (!row) return undefined
  return {
    engine: row.engine as EngineKind,
    transport: row.transport as TransportKind,
    nativeSessionId: row.native_session_id
  }
}

export function loadAgentRuntimeSnapshot(
  db: DatabaseSync,
  threadId: string,
  agentId: string
): RuntimeSnapshot | undefined {
  const row = db
    .prepare(
      `SELECT engine, engine_name, model_id, model_label FROM thread_agent_runtime_snapshots
       WHERE thread_id = ? AND agent_id = ?`
    )
    .get(threadId, agentId) as RuntimeSnapshotRow | undefined
  if (!row) return undefined
  return {
    engine: row.engine as EngineKind,
    engineName: row.engine_name,
    modelId: row.model_id,
    modelLabel: row.model_label
  }
}

export function upsertRuntimeSnapshot(
  db: DatabaseSync,
  input: {
    readonly threadId: string
    readonly agentId: string
    readonly engine: EngineKind
    readonly engineName?: string
    readonly model: SelectedModel
  }
): void {
  db.prepare(
    `INSERT INTO thread_agent_runtime_snapshots
      (thread_id, agent_id, engine, engine_name, model_id, model_label, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(thread_id, agent_id) DO UPDATE SET
       engine = excluded.engine,
       engine_name = excluded.engine_name,
       model_id = excluded.model_id,
       model_label = excluded.model_label,
       updated_at = excluded.updated_at`
  ).run(
    input.threadId,
    input.agentId,
    input.engine,
    input.engineName ?? engineDisplayName(input.engine),
    input.model.id,
    input.model.label,
    Date.now()
  )
}

export function loadAgentHandoffByRef(
  db: DatabaseSync,
  refToken: string
): AgentHandoffRow | undefined {
  const row = db
    .prepare(`SELECT ${HANDOFF_COLUMNS} FROM agent_session_handoffs WHERE ref_token = ?`)
    .get(refToken) as AgentHandoffDbRow | undefined
  return row ? mapHandoffRow(row) : undefined
}

export function loadAgentHandoffById(
  db: DatabaseSync,
  handoffId: string
): AgentHandoffRow | undefined {
  const row = db
    .prepare(`SELECT ${HANDOFF_COLUMNS} FROM agent_session_handoffs WHERE id = ?`)
    .get(handoffId) as AgentHandoffDbRow | undefined
  return row ? mapHandoffRow(row) : undefined
}

export function loadAgentHandoffsForThreadAgent(
  db: DatabaseSync,
  threadId: string,
  agentId: string,
  limit = 5
): AgentHandoffRow[] {
  const rows = db
    .prepare(
      `SELECT ${HANDOFF_COLUMNS} FROM agent_session_handoffs
       WHERE thread_id = ? AND agent_id = ? AND status IN ('pending', 'confirmed', 'completed')
       ORDER BY created_at DESC, rowid DESC LIMIT ?`
    )
    .all(threadId, agentId, limit) as unknown as AgentHandoffDbRow[]
  return rows.map(mapHandoffRow)
}

export function prepareEngineSwitchHandoff(
  db: DatabaseSync,
  input: {
    readonly projectId: string
    readonly threadId: string
    readonly agent: Agent
    readonly turnId: string
    readonly previous: AgentSessionRecord
    readonly selectedModel: SelectedModel
    readonly history: HandoffHistoryResult | null
  }
): AgentHandoffRow {
  const existing = db
    .prepare(
      `SELECT ${HANDOFF_COLUMNS} FROM agent_session_handoffs
       WHERE thread_id = ? AND agent_id = ? AND turn_id = ?`
    )
    .get(input.threadId, input.agent.id, input.turnId) as AgentHandoffDbRow | undefined
  if (existing) {
    if (
      existing.status === 'pending' ||
      existing.status === 'confirmed' ||
      existing.status === 'completed'
    ) {
      return mapHandoffRow(existing)
    }
  }

  const snapshot = loadAgentRuntimeSnapshot(db, input.threadId, input.agent.id)
  const now = Date.now()
  const id = randomUUID()
  const refToken = randomBytes(24).toString('base64url')
  db.prepare(
    `DELETE FROM agent_session_handoffs
     WHERE thread_id = ? AND agent_id = ? AND status = 'pending' AND turn_id <> ?`
  ).run(input.threadId, input.agent.id, input.turnId)
  db.prepare(
    `INSERT INTO agent_session_handoffs
      (id, project_id, thread_id, agent_id, turn_id, previous_native_session_id,
       previous_engine, previous_engine_name, previous_transport,
       previous_model_known, previous_model_id, previous_model_label,
       next_engine, next_engine_name, next_model_id, next_model_label,
       history_cutoff_message_id, history_injected, history_truncated,
       ref_token, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'pending', ?)`
  ).run(
    id,
    input.projectId,
    input.threadId,
    input.agent.id,
    input.turnId,
    input.previous.nativeSessionId,
    input.previous.engine,
    engineDisplayName(input.previous.engine),
    input.previous.transport,
    snapshot ? 1 : 0,
    snapshot?.modelId ?? null,
    snapshot?.modelLabel ?? null,
    input.agent.engine,
    engineDisplayName(input.agent.engine),
    input.selectedModel.id,
    input.selectedModel.label,
    input.history?.cutoffMessageId ?? null,
    input.history?.truncated ? 1 : 0,
    refToken,
    now
  )
  const row = db
    .prepare(`SELECT ${HANDOFF_COLUMNS} FROM agent_session_handoffs WHERE id = ?`)
    .get(id) as unknown as AgentHandoffDbRow
  return mapHandoffRow(row)
}

export function markHandoffHistoryInjected(db: DatabaseSync, handoffId: string): void {
  db.prepare(
    "UPDATE agent_session_handoffs SET history_injected = 1 WHERE id = ? AND status = 'pending'"
  ).run(handoffId)
}

export function discardPendingHandoff(db: DatabaseSync, handoffId: string): void {
  db.prepare("DELETE FROM agent_session_handoffs WHERE id = ? AND status = 'pending'").run(
    handoffId
  )
}

export function discardPendingHandoffsForThreadAgent(
  db: DatabaseSync,
  threadId: string,
  agentId: string
): void {
  db.prepare(
    "DELETE FROM agent_session_handoffs WHERE thread_id = ? AND agent_id = ? AND status = 'pending'"
  ).run(threadId, agentId)
}

export function completeHandoff(db: DatabaseSync, handoffId: string): void {
  db.prepare(
    `UPDATE agent_session_handoffs SET status = 'completed', completed_at = ?
     WHERE id = ? AND status = 'confirmed'`
  ).run(Date.now(), handoffId)
}
