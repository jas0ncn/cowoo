import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { formatThreadLink, parseSessionRefKey, parseThreadLink } from '@cowoo/shared'
import { wooGroupBindings } from './woo-group-route.js'
import { isTelegramGroupThread } from '../connectors/telegram/telegram-group-store.js'
import { WOO_STORAGE_PROJECT_ID } from './woo-identity.js'

interface WorkEvidenceRow {
  messageId: string
  text: string
  senderType: 'user' | 'agent'
  senderAgentId: string | null
  replyTo: string | null
  createdAt: number
  sequence: number
}

interface WorkThreadRow {
  id: string
  project_id: string
  project_name: string
  title: string
  status: string
  project_archived_at: number | null
  archived_at: number | null
  updated_at: number
  direct_agent_id: string | null
  manager_agent_id: string | null
  workspace_mode: 'local' | 'worktree'
  worktrees_json: string
  local_workspace_subpath: string | null
  repos_json: string
}

export const workThreads = `FROM threads t JOIN projects p ON p.id = t.project_id
  WHERE p.id <> $storage AND t.hidden = 0
  AND NOT EXISTS (SELECT 1 FROM connector_native_sessions n WHERE n.thread_id = t.id)`
const threadFields = `t.*, p.name AS project_name, p.archived_at AS project_archived_at,
  p.manager_agent_id, p.repos_json`
export const activeWork =
  "p.archived_at IS NULL AND t.archived_at IS NULL AND t.status <> 'archived'"
const visibleMessage = `m.turn_anchor = 0 AND m.status = 'done'
  AND (m.sender_type = 'user' OR (m.sender_type = 'agent' AND trim(m.content) <> ''))`

function getWorkThread(db: DatabaseSync, ref: { projectId: string; threadId: string }) {
  return db
    .prepare(`SELECT ${threadFields} ${workThreads}
    AND p.id = $projectId AND t.id = $threadId`)
    .get({ storage: WOO_STORAGE_PROJECT_ID, ...ref }) as WorkThreadRow | undefined
}

export function resolveWooWorkReference(db: DatabaseSync, value: string) {
  const link = parseThreadLink(value)
  if (link) return link
  const session = parseSessionRefKey(value)
  if (session?.source !== 'cowoo') throw new Error('Invalid Cowoo thread reference.')
  const row = db
    .prepare('SELECT project_id AS projectId FROM threads WHERE id = ?')
    .get(session.sessionId) as { projectId: string } | undefined
  if (!row) throw new Error('The referenced Cowoo thread is unavailable.')
  return { projectId: row.projectId, threadId: session.sessionId }
}

function describeThread(row: WorkThreadRow) {
  return {
    threadId: row.id,
    projectId: row.project_id,
    projectName: row.project_name,
    title: row.title,
    link: formatThreadLink(row.project_id, row.id),
    status: row.status,
    updatedAt: row.updated_at,
    archived:
      row.project_archived_at != null || row.archived_at != null || row.status === 'archived',
    visibility: row.direct_agent_id ? ('direct' as const) : ('task' as const)
  }
}

function threadAudience(db: DatabaseSync, row: WorkThreadRow) {
  if (isTelegramGroupThread(db, row.id)) return { kind: 'external' as const, groups: [] }
  const groups = wooGroupBindings(db, row.project_id, row.id)
  return { kind: groups.length ? ('unknown' as const) : ('local' as const), groups }
}

function threadResponsibility(db: DatabaseSync, row: WorkThreadRow, agentId?: string) {
  const activeAgents = db
    .prepare(`SELECT id, name FROM agents WHERE archived_at IS NULL AND
    (project_id = ? OR id IN (SELECT agent_id FROM project_global_agents WHERE project_id = ?))
    ORDER BY id`)
    .all(row.project_id, row.project_id) as { id: string; name: string }[]
  const latestAssignment = db
    .prepare(`SELECT agentId, recipients, kind, sourceId FROM (
    SELECT target_agent_id AS agentId, recipient_agent_ids_json AS recipients,
      'user_assignment' AS kind, id AS sourceId, created_at, rowid AS sequence, 0 AS relay
    FROM messages WHERE thread_id = $threadId AND sender_type = 'user'
      AND (target_agent_id IS NOT NULL OR json_array_length(recipient_agent_ids_json) > 0)
    UNION ALL
    SELECT to_agent_id, '[]', 'handoff', source_message_id, created_at, rowid, 1
    FROM handoff_events WHERE thread_id = $threadId AND status IN ('queued', 'dispatched', 'pending_confirm')
  ) ORDER BY created_at DESC, relay DESC, sequence DESC LIMIT 1`)
    .get({ threadId: row.id }) as
    | {
        agentId: string | null
        recipients: string
        kind: 'user_assignment' | 'handoff'
        sourceId: string
      }
    | undefined
  const findAgent = (id: string | null | undefined) => activeAgents.find((agent) => agent.id === id)
  const assignees = new Set(
    [
      ...(latestAssignment ? (JSON.parse(latestAssignment.recipients) as string[]) : []),
      latestAssignment?.agentId
    ].filter(Boolean)
  )
  const assigned = assignees.size === 1 ? findAgent([...assignees][0]) : undefined
  const manager = findAgent(row.manager_agent_id)
  const selected = agentId ? findAgent(agentId) : (assigned ?? manager)
  const running = db
    .prepare(`SELECT DISTINCT sender_agent_id AS agentId FROM messages
    WHERE thread_id = ? AND sender_type = 'agent' AND status = 'streaming'
    AND sender_agent_id IS NOT NULL ORDER BY sender_agent_id`)
    .all(row.id) as { agentId: string }[]
  return {
    roster: activeAgents,
    recipient: selected
      ? {
          ...selected,
          reason: agentId
            ? ('explicit' as const)
            : assigned && latestAssignment
              ? latestAssignment.kind
              : ('project_manager' as const),
          sourceMessageId: !agentId && assigned ? latestAssignment?.sourceId : undefined,
          hasSession: Boolean(
            db
              .prepare(`SELECT 1 FROM thread_agent_sessions WHERE thread_id = ?
        AND agent_id = ? AND native_session_id <> ''`)
              .get(row.id, selected.id)
          )
        }
      : null,
    assignmentAgentIds: [...assignees],
    manager: manager ?? null,
    running: running.map((turn) => turn.agentId)
  }
}

export function getWooDispatchTarget(
  db: DatabaseSync,
  ref: { projectId: string; threadId: string; agentId?: string }
) {
  const row = getWorkThread(db, { projectId: ref.projectId, threadId: ref.threadId })
  if (!row || row.direct_agent_id) return null
  const thread = describeThread(row)
  const audience = threadAudience(db, row)
  const responsibility = threadResponsibility(db, row, ref.agentId)
  const workspace = {
    mode: row.workspace_mode,
    localSubpath: row.local_workspace_subpath,
    worktrees: JSON.parse(row.worktrees_json) as unknown
  }
  const eligible = !thread.archived && audience.kind === 'local' && responsibility.recipient != null
  const revision = createHash('sha256')
    .update(
      JSON.stringify([
        thread.projectId,
        thread.threadId,
        thread.archived,
        audience,
        workspace,
        row.repos_json,
        responsibility.recipient?.id,
        responsibility.recipient?.name,
        responsibility.roster,
        responsibility.assignmentAgentIds,
        responsibility.recipient?.sourceMessageId
      ])
    )
    .digest('hex')
  return { ...thread, ...responsibility, audience, workspace, eligible, revision }
}

export function searchWooWork(
  db: DatabaseSync,
  input: {
    query: string
    limit: number
    projectId?: string
    includeArchived?: boolean
    includeDirect?: boolean
  }
) {
  const params = {
    storage: WOO_STORAGE_PROJECT_ID,
    query: input.query.trim(),
    projectId: input.projectId ?? null,
    includeArchived: input.includeArchived ? 1 : 0,
    limit: input.limit
  }
  const { storage, query, projectId, includeArchived, limit } = params
  const projects = db
    .prepare(`SELECT id AS projectId, name, manager_agent_id AS managerAgentId,
    archived_at AS archivedAt FROM projects WHERE id <> $storage AND
    ($projectId IS NULL OR id = $projectId) AND ($includeArchived = 1 OR archived_at IS NULL)
    AND instr(lower(name), lower($query)) > 0
    ORDER BY lower(name) = lower($query) DESC, archived_at IS NULL DESC, name, id LIMIT $limit`)
    .all({ storage, query, projectId, includeArchived, limit })
  const threads = db
    .prepare(`SELECT ${threadFields}, (
    SELECT substr(trim(m.content), 1, 320) FROM messages m WHERE m.thread_id = t.id
      AND t.direct_agent_id IS NULL AND ${visibleMessage} AND trim(m.content) <> '' ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1
    ) AS preview
    ${workThreads} AND ($includeDirect = 1 OR t.direct_agent_id IS NULL)
    AND ($projectId IS NULL OR p.id = $projectId) AND ($includeArchived = 1 OR (${activeWork}))
    AND (instr(lower(t.title), lower($query)) > 0 OR instr(lower(p.name), lower($query)) > 0
      OR (t.direct_agent_id IS NULL AND EXISTS (SELECT 1 FROM messages m WHERE m.thread_id = t.id
        AND ${visibleMessage} AND instr(lower(m.content), lower($query)) > 0)))
    ORDER BY lower(t.title) = lower($query) DESC, (${activeWork}) DESC,
      t.updated_at DESC, t.id LIMIT $limit`)
    .all({ ...params, includeDirect: input.includeDirect ? 1 : 0 }) as unknown as (WorkThreadRow & {
    preview: string | null
  })[]
  return {
    projects,
    threads: threads.map((row) =>
      row.direct_agent_id
        ? describeThread(row)
        : {
            ...describeThread(row),
            preview: row.preview,
            ...threadResponsibility(db, row),
            audience: threadAudience(db, row)
          }
    )
  }
}

export function readWooThreadEvidence(
  db: DatabaseSync,
  input: {
    projectId: string
    threadId: string
    senderAgentId?: string | null
    replyTo?: string | null
    messageId?: string
    before?: string
    includeDirect?: boolean
    limit: number
  }
) {
  const row = getWorkThread(db, { projectId: input.projectId, threadId: input.threadId })
  if (!row || (row.direct_agent_id && !input.includeDirect)) return null
  const scope = createHash('sha256').update(row.id).digest('base64url').slice(0, 16)
  const cursor = input.before?.match(/^([\w-]{16}):(\d+):(\d+)$/)
  if (input.before !== undefined && cursor?.[1] !== scope)
    throw new Error('Invalid evidence cursor.')
  const messages = db
    .prepare(`SELECT m.id AS messageId, m.content AS text,
    m.sender_type AS senderType, m.sender_agent_id AS senderAgentId,
    m.reply_to_message_id AS replyTo, m.created_at AS createdAt, m.rowid AS sequence
    FROM messages m WHERE m.thread_id = $threadId AND ${visibleMessage}
    AND ($sender IS NULL OR m.sender_agent_id = $sender)
    AND ($reply IS NULL OR m.reply_to_message_id = $reply)
    AND ($messageId IS NULL OR m.id = $messageId)
    AND (m.created_at, m.rowid) < ($beforeTime, $beforeSequence)
    ORDER BY m.created_at DESC, m.rowid DESC LIMIT $limit`)
    .all({
      threadId: row.id,
      sender: input.senderAgentId ?? null,
      reply: input.replyTo ?? null,
      messageId: input.messageId ?? null,
      beforeTime: cursor ? Number(cursor[2]) : Number.MAX_SAFE_INTEGER,
      beforeSequence: cursor ? Number(cursor[3]) : Number.MAX_SAFE_INTEGER,
      limit: input.limit + 1
    }) as unknown as WorkEvidenceRow[]
  if (input.messageId && messages.length === 0) return null
  const page = messages.slice(0, input.limit)
  const oldest = page.at(-1)
  return {
    ...describeThread(row),
    messages: page.toReversed().map(({ sequence: _sequence, ...message }) => message),
    nextBefore:
      messages.length > input.limit && oldest
        ? `${scope}:${oldest.createdAt}:${oldest.sequence}`
        : null
  }
}
