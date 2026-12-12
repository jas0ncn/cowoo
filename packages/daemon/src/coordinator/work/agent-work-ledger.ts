import type { DatabaseSync } from 'node:sqlite'

const PREVIEW_LENGTH = 320
const FILE_SAMPLE_LIMIT = 5
// Handoff states that still represent outstanding work between two agents.
const OPEN_HANDOFF_STATUSES = "('queued', 'pending_confirm', 'dispatched')"

export interface WorkChangedFiles {
  readonly count: number
  readonly sample: string[]
}

export interface MyWorkThread {
  readonly thread_id: string
  readonly title: string
  readonly project: string
  readonly thread_status: string
  readonly direct: boolean
  readonly my_last_activity_at: number | null
  readonly my_completed_turns: number
  readonly my_latest_text: string | null
  readonly open_incoming_handoffs: number
  readonly open_outgoing_handoffs: number
  readonly my_changed_files: WorkChangedFiles
}

export interface MyWorkResult {
  readonly total_threads: number
  readonly returned_threads: number
  readonly threads: MyWorkThread[]
}

export interface ProjectWorkParticipant {
  readonly agent_id: string
  readonly agent_name: string
  readonly last_activity_at: number | null
  readonly completed_turns: number
  readonly latest_text: string | null
  readonly open_incoming_handoffs: number
  readonly open_outgoing_handoffs: number
  readonly changed_files: WorkChangedFiles
}

export interface ProjectWorkThread {
  readonly thread_id: string
  readonly title: string
  readonly thread_status: string
  readonly participants: ProjectWorkParticipant[]
}

export interface ProjectWorkResult {
  readonly total_threads: number
  readonly returned_threads: number
  readonly threads: ProjectWorkThread[]
}

interface WorkThreadRow {
  thread_id: string
  title: string
  thread_status: string
  direct_agent_id: string | null
  my_last_activity_at: number | null
  my_completed_turns: number
  my_latest_text: string | null
  open_incoming_handoffs: number
  open_outgoing_handoffs: number
  changed_files: number
}

interface ParticipantRow {
  agent_id: string
  agent_name: string
  last_activity_at: number | null
  completed_turns: number
  latest_text: string | null
  open_incoming_handoffs: number
  open_outgoing_handoffs: number
  changed_files: number
}

// Threads the agent has taken part in, from every participation signal.
const PARTICIPANT_THREAD_SET = `(
  SELECT thread_id FROM thread_agent_sessions WHERE agent_id = $agentId
  UNION
  SELECT thread_id FROM messages WHERE sender_agent_id = $agentId OR target_agent_id = $agentId
  UNION
  SELECT thread_id FROM handoff_events WHERE from_agent_id = $agentId OR to_agent_id = $agentId
)`

function truncate(text: string | null): string | null {
  if (text == null) return null
  const trimmed = text.trim()
  if (trimmed.length <= PREVIEW_LENGTH) return trimmed
  return `${trimmed.slice(0, PREVIEW_LENGTH)}…`
}

function projectName(db: DatabaseSync, projectId: string): string | null {
  const row = db
    .prepare('SELECT name FROM projects WHERE id = $projectId AND archived_at IS NULL')
    .get({ projectId }) as { name: string } | undefined
  return row?.name ?? null
}

function changedFileSample(db: DatabaseSync, threadId: string, agentId: string): string[] {
  const rows = db
    .prepare(
      `SELECT file_path FROM git_change_attributions
       WHERE thread_id = $threadId AND agent_id = $agentId
       GROUP BY file_path ORDER BY MAX(updated_at) DESC LIMIT $limit`
    )
    .all({ threadId, agentId, limit: FILE_SAMPLE_LIMIT }) as Array<{ file_path: string }>
  return rows.map((row) => row.file_path)
}

export function listMyWork(
  db: DatabaseSync,
  caller: { readonly projectId: string; readonly agentId: string },
  options: { readonly limit: number; readonly includeArchived: boolean }
): MyWorkResult {
  const name = projectName(db, caller.projectId)
  if (!name) return { total_threads: 0, returned_threads: 0, threads: [] }

  const baseParams = {
    agentId: caller.agentId,
    projectId: caller.projectId,
    includeArchived: options.includeArchived ? 1 : 0
  }
  const params = { ...baseParams, limit: options.limit }

  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM threads t
         WHERE t.hidden = 0 AND t.id IN ${PARTICIPANT_THREAD_SET}
           AND t.project_id = $projectId
           AND ($includeArchived = 1 OR t.status != 'archived')`
      )
      .get(baseParams) as { count: number }
  ).count

  const rows = db
    .prepare(
      `SELECT t.id AS thread_id, t.title AS title, t.status AS thread_status,
        t.direct_agent_id AS direct_agent_id,
        (SELECT MAX(COALESCE(m.completed_at, m.created_at)) FROM messages m
          WHERE m.thread_id = t.id AND m.sender_agent_id = $agentId) AS my_last_activity_at,
        (SELECT COUNT(*) FROM messages m
          WHERE m.thread_id = t.id AND m.sender_agent_id = $agentId
            AND m.sender_type = 'agent' AND m.status = 'done' AND m.turn_id IS NULL) AS my_completed_turns,
        (SELECT m.content FROM messages m
          WHERE m.thread_id = t.id AND m.sender_agent_id = $agentId AND m.turn_anchor = 0 AND m.status = 'done' AND trim(m.content) != ''
          ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS my_latest_text,
        (SELECT COUNT(*) FROM handoff_events h
          WHERE h.thread_id = t.id AND h.to_agent_id = $agentId
            AND h.status IN ${OPEN_HANDOFF_STATUSES}) AS open_incoming_handoffs,
        (SELECT COUNT(*) FROM handoff_events h
          WHERE h.thread_id = t.id AND h.from_agent_id = $agentId
            AND h.status IN ${OPEN_HANDOFF_STATUSES}) AS open_outgoing_handoffs,
        (SELECT COUNT(DISTINCT g.file_path) FROM git_change_attributions g
          WHERE g.thread_id = t.id AND g.agent_id = $agentId) AS changed_files
       FROM threads t
       WHERE t.hidden = 0 AND t.id IN ${PARTICIPANT_THREAD_SET}
         AND t.project_id = $projectId
         AND ($includeArchived = 1 OR t.status != 'archived')
       ORDER BY my_last_activity_at DESC, t.updated_at DESC
       LIMIT $limit`
    )
    .all(params) as unknown as WorkThreadRow[]

  return {
    total_threads: total,
    returned_threads: rows.length,
    threads: rows.map((row) => ({
      thread_id: row.thread_id,
      title: row.title,
      project: name,
      thread_status: row.thread_status,
      direct: row.direct_agent_id != null,
      my_last_activity_at: row.my_last_activity_at,
      my_completed_turns: row.my_completed_turns,
      my_latest_text: truncate(row.my_latest_text),
      open_incoming_handoffs: row.open_incoming_handoffs,
      open_outgoing_handoffs: row.open_outgoing_handoffs,
      my_changed_files: {
        count: row.changed_files,
        sample: changedFileSample(db, row.thread_id, caller.agentId)
      }
    }))
  }
}

export function listProjectWork(
  db: DatabaseSync,
  caller: { readonly projectId: string },
  options: {
    readonly limit: number
    readonly includeArchived: boolean
    readonly agentId?: string
  }
): ProjectWorkResult {
  const name = projectName(db, caller.projectId)
  if (!name) return { total_threads: 0, returned_threads: 0, threads: [] }

  const filterAgentId = options.agentId ?? null
  const baseParams = {
    projectId: caller.projectId,
    includeArchived: options.includeArchived ? 1 : 0,
    agentId: filterAgentId
  }
  const params = { ...baseParams, limit: options.limit }

  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS count FROM threads t
         WHERE t.hidden = 0 AND t.project_id = $projectId
           AND ($includeArchived = 1 OR t.status != 'archived')
           AND ($agentId IS NULL OR t.id IN ${PARTICIPANT_THREAD_SET})`
      )
      .get(baseParams) as { count: number }
  ).count

  const threadRows = db
    .prepare(
      `SELECT t.id AS thread_id, t.title AS title, t.status AS thread_status
       FROM threads t
       WHERE t.hidden = 0 AND t.project_id = $projectId
         AND ($includeArchived = 1 OR t.status != 'archived')
         AND ($agentId IS NULL OR t.id IN ${PARTICIPANT_THREAD_SET})
       ORDER BY (SELECT MAX(COALESCE(m.completed_at, m.created_at)) FROM messages m
         WHERE m.thread_id = t.id) DESC, t.updated_at DESC
       LIMIT $limit`
    )
    .all(params) as Array<{ thread_id: string; title: string; thread_status: string }>

  return {
    total_threads: total,
    returned_threads: threadRows.length,
    threads: threadRows.map((thread) => ({
      thread_id: thread.thread_id,
      title: thread.title,
      thread_status: thread.thread_status,
      participants: listThreadParticipants(db, thread.thread_id)
    }))
  }
}

function listThreadParticipants(db: DatabaseSync, threadId: string): ProjectWorkParticipant[] {
  const rows = db
    .prepare(
      `SELECT p.agent_id AS agent_id, a.name AS agent_name,
        (SELECT MAX(COALESCE(m.completed_at, m.created_at)) FROM messages m
          WHERE m.thread_id = $threadId AND m.sender_agent_id = p.agent_id) AS last_activity_at,
        (SELECT COUNT(*) FROM messages m
          WHERE m.thread_id = $threadId AND m.sender_agent_id = p.agent_id
            AND m.sender_type = 'agent' AND m.status = 'done' AND m.turn_id IS NULL) AS completed_turns,
        (SELECT m.content FROM messages m
          WHERE m.thread_id = $threadId AND m.sender_agent_id = p.agent_id AND m.turn_anchor = 0 AND m.status = 'done' AND trim(m.content) != ''
          ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS latest_text,
        (SELECT COUNT(*) FROM handoff_events h
          WHERE h.thread_id = $threadId AND h.to_agent_id = p.agent_id
            AND h.status IN ${OPEN_HANDOFF_STATUSES}) AS open_incoming_handoffs,
        (SELECT COUNT(*) FROM handoff_events h
          WHERE h.thread_id = $threadId AND h.from_agent_id = p.agent_id
            AND h.status IN ${OPEN_HANDOFF_STATUSES}) AS open_outgoing_handoffs,
        (SELECT COUNT(DISTINCT g.file_path) FROM git_change_attributions g
          WHERE g.thread_id = $threadId AND g.agent_id = p.agent_id) AS changed_files
       FROM (
         SELECT sender_agent_id AS agent_id FROM messages
           WHERE thread_id = $threadId AND sender_agent_id IS NOT NULL
         UNION SELECT target_agent_id FROM messages
           WHERE thread_id = $threadId AND target_agent_id IS NOT NULL
         UNION SELECT from_agent_id FROM handoff_events WHERE thread_id = $threadId
         UNION SELECT to_agent_id FROM handoff_events WHERE thread_id = $threadId
         UNION SELECT agent_id FROM thread_agent_sessions WHERE thread_id = $threadId
       ) p
       JOIN agents a ON a.id = p.agent_id AND a.archived_at IS NULL
       ORDER BY last_activity_at DESC`
    )
    .all({ threadId }) as unknown as ParticipantRow[]

  return rows.map((row) => ({
    agent_id: row.agent_id,
    agent_name: row.agent_name,
    last_activity_at: row.last_activity_at,
    completed_turns: row.completed_turns,
    latest_text: truncate(row.latest_text),
    open_incoming_handoffs: row.open_incoming_handoffs,
    open_outgoing_handoffs: row.open_outgoing_handoffs,
    changed_files: {
      count: row.changed_files,
      sample: changedFileSample(db, threadId, row.agent_id)
    }
  }))
}
