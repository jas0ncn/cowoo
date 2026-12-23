import type { DatabaseSync } from 'node:sqlite'
import { formatThreadLink } from '@cowoo/shared'
import { wooDispatchForMessageSql } from './woo-work-goals.js'
import { WOO_STORAGE_PROJECT_ID } from './woo-identity.js'

export function getWooWorkUpperBound(db: DatabaseSync): number {
  const row = db
    .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'woo_work_changes'")
    .get() as { seq: number } | undefined
  return row?.seq ?? 0
}

interface ChangeRow {
  sequence: number
  kind: 'message' | 'direct_activity' | 'handoff'
  sourceId: string
  threadId: string
  projectId: string
  projectName: string
  title: string
  createdAt: number
  text: string | null
  senderType: string | null
  senderAgentId: string | null
  replyTo: string | null
  fromAgentId: string | null
  toAgentId: string | null
  handoffStatus: string | null
}

export function readWooWorkChanges(
  db: DatabaseSync,
  input: { after: number; through: number; limit: number; projectId?: string }
) {
  if (input.after > input.through || input.through > getWooWorkUpperBound(db)) {
    throw new Error('Invalid Woo work change range.')
  }
  const rows = db
    .prepare(`SELECT c.sequence, c.kind, c.source_id AS sourceId,
    t.id AS threadId, p.id AS projectId, p.name AS projectName, t.title,
    COALESCE(m.created_at, h.created_at) AS createdAt,
    CASE WHEN c.kind = 'message' THEN m.content END AS text,
    CASE WHEN c.kind = 'message' THEN m.sender_type END AS senderType,
    CASE WHEN c.kind = 'message' THEN m.sender_agent_id END AS senderAgentId,
    CASE WHEN c.kind = 'message' THEN m.reply_to_message_id END AS replyTo,
    h.from_agent_id AS fromAgentId, h.to_agent_id AS toAgentId, c.status AS handoffStatus
    FROM woo_work_changes c
    JOIN threads t ON t.id = c.thread_id JOIN projects p ON p.id = t.project_id
    LEFT JOIN messages m ON c.kind <> 'handoff' AND m.id = c.source_id
    LEFT JOIN handoff_events h ON c.kind = 'handoff' AND h.id = c.source_id
    WHERE c.sequence > $after AND c.sequence <= $through
      AND ($projectId IS NULL OR p.id = $projectId)
      AND p.id <> $storage AND t.hidden = 0
      AND p.archived_at IS NULL AND t.archived_at IS NULL AND t.status <> 'archived'
      AND NOT EXISTS (SELECT 1 FROM connector_native_sessions n WHERE n.thread_id = t.id)
      AND ((c.kind = 'direct_activity' AND t.direct_agent_id IS NOT NULL AND m.id IS NOT NULL)
        OR (c.kind = 'message' AND t.direct_agent_id IS NULL AND m.turn_anchor = 0 AND m.status = 'done')
        OR (c.kind = 'handoff' AND t.direct_agent_id IS NULL AND h.id IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM woo_work_operations redirect
        WHERE redirect.kind = 'supersede' AND redirect.request_id IN (${wooDispatchForMessageSql('m')}))
    ORDER BY c.sequence LIMIT $limit`)
    .all({
      after: input.after,
      through: input.through,
      projectId: input.projectId ?? null,
      storage: WOO_STORAGE_PROJECT_ID,
      limit: input.limit + 1
    }) as unknown as ChangeRow[]
  const page = rows.slice(0, input.limit)
  const done = rows.length <= input.limit
  return {
    changes: page.map((row) => {
      const base = {
        sequence: row.sequence,
        projectId: row.projectId,
        projectName: row.projectName,
        threadId: row.threadId,
        title: row.title,
        link: formatThreadLink(row.projectId, row.threadId),
        createdAt: row.createdAt
      }
      switch (row.kind) {
        case 'direct_activity':
          return { ...base, kind: row.kind }
        case 'handoff':
          return {
            ...base,
            kind: row.kind,
            handoffId: row.sourceId,
            status: row.handoffStatus,
            fromAgentId: row.fromAgentId,
            toAgentId: row.toAgentId
          }
        case 'message':
          return {
            ...base,
            kind: row.kind,
            messageId: row.sourceId,
            text: row.text,
            senderType: row.senderType,
            senderAgentId: row.senderAgentId,
            replyTo: row.replyTo
          }
      }
    }),
    nextAfter: done ? input.through : page.at(-1)!.sequence,
    done
  }
}
