import { randomUUID } from 'node:crypto'
import { chmod, copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { MessageAttachment, Thread } from '@cowoo/shared'
import { threadAttachmentsDir, type CowooPaths } from '../paths/cowoo-paths.js'
import { SAFE_ATTACHMENT_ID } from '../workspace/thread-attachments.js'
import { inheritPiConsent, recordPiBranchHistory } from './pi-history.js'
import { rowToThread, withTransaction, type ThreadRow } from './row-mappers.js'

interface BranchMessageRow {
  readonly id: string
  readonly sender_type: string
  readonly sender_agent_id: string | null
  readonly target_agent_id: string | null
  readonly recipient_agent_ids_json: string | null
  readonly content: string
  readonly attachments_json: string
  readonly steps_json: string
  readonly turn_model: string | null
  readonly turn_anchor: number
  readonly turn_id: string | null
  readonly activity_json: string | null
  readonly status: string
  readonly usage_json: string | null
  readonly created_at: number
  readonly completed_at: number | null
}

interface BranchHandoffRow {
  readonly dispatched_at: number | null
  readonly source_message_id: string
  readonly from_agent_id: string
  readonly to_agent_id: string
  readonly pair_key: string
  readonly title: string
  readonly content: string
  readonly refs_json: string
  readonly status: string
  readonly created_at: number
}

interface BranchSessionRow {
  readonly agent_id: string
  readonly transport: string
  readonly engine: string
  readonly native_session_id: string
  readonly updated_at: number
}

function buildBranchTitle(sourceTitle: string): string {
  const clean = sourceTitle.trim() || 'Thread'
  const suffix = ' (Branch)'
  if (clean.endsWith(suffix)) return clean.slice(0, 120)
  return `${clean.slice(0, 120 - suffix.length)}${suffix}`
}

function collectAttachmentIds(messages: readonly BranchMessageRow[]): string[] {
  const ids = new Set<string>()
  for (const msg of messages) {
    try {
      const parsed = JSON.parse(msg.attachments_json) as MessageAttachment[]
      for (const att of parsed) {
        if (typeof att?.id === 'string' && SAFE_ATTACHMENT_ID.test(att.id)) ids.add(att.id)
      }
    } catch {
      // Ignore malformed attachment metadata.
    }
  }
  return [...ids]
}

export async function branchThreadFromMessage(
  db: DatabaseSync,
  paths: CowooPaths,
  sourceThreadId: string,
  sourceMessageId: string
): Promise<Thread | null> {
  const source = db.prepare('SELECT * FROM threads WHERE id = ?').get(sourceThreadId) as
    | ThreadRow
    | undefined
  const anchor = db
    .prepare('SELECT rowid, created_at FROM messages WHERE id = ? AND thread_id = ?')
    .get(sourceMessageId, sourceThreadId) as { rowid: number; created_at: number } | undefined
  if (!source || !anchor) return null

  const newThreadId = randomUUID()
  const now = Date.now()
  const title = buildBranchTitle(source.title)
  const workspaceMode = source.workspace_mode === 'worktree' ? 'local' : source.workspace_mode
  const localWorkspaceSubpath =
    workspaceMode === 'local' ? (source.local_workspace_subpath ?? null) : null

  const copiedMessages = withTransaction(db, () => {
    db.prepare(
      `INSERT INTO threads (id, project_id, title, title_source, workspace_mode, local_workspace_subpath, worktrees_json, status, created_at, updated_at)
       VALUES (?, ?, ?, 'manual', ?, ?, '[]', 'idle', ?, ?)`
    ).run(newThreadId, source.project_id, title, workspaceMode, localWorkspaceSubpath, now, now)

    const messages = db
      .prepare(
        `SELECT id, sender_type, sender_agent_id, target_agent_id, recipient_agent_ids_json, content, attachments_json, steps_json, status, usage_json, created_at, completed_at, turn_anchor, turn_id, activity_json, turn_model
         FROM messages
         WHERE thread_id = ? AND (created_at < ? OR (created_at = ? AND rowid <= ?))
         ORDER BY created_at ASC, rowid ASC`
      )
      .all(
        sourceThreadId,
        anchor.created_at,
        anchor.created_at,
        anchor.rowid
      ) as unknown as BranchMessageRow[]

    const insertMessage = db.prepare(
      `INSERT INTO messages
        (id, thread_id, sender_type, sender_agent_id, target_agent_id, recipient_agent_ids_json, content, attachments_json, steps_json, status, usage_json, created_at, completed_at, turn_anchor, turn_id, activity_json, turn_model)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    const messageIdMap = new Map(messages.map(({ id }) => [id, randomUUID()]))
    for (const msg of messages) {
      const nextId = messageIdMap.get(msg.id)!
      insertMessage.run(
        nextId,
        newThreadId,
        msg.sender_type,
        msg.sender_agent_id,
        msg.target_agent_id,
        msg.recipient_agent_ids_json ?? '[]',
        msg.content,
        msg.attachments_json,
        msg.steps_json,
        msg.status,
        msg.usage_json,
        msg.created_at,
        msg.completed_at,
        msg.turn_anchor,
        msg.turn_id ? (messageIdMap.get(msg.turn_id) ?? null) : null,
        msg.activity_json,
        msg.turn_model
      )
    }

    const handoffs = db
      .prepare(
        `SELECT source_message_id, from_agent_id, to_agent_id, pair_key, title, content, refs_json, status, created_at, dispatched_at
         FROM handoff_events WHERE thread_id = ? ORDER BY created_at ASC, rowid ASC`
      )
      .all(sourceThreadId) as unknown as BranchHandoffRow[]
    const insertHandoff = db.prepare(
      `INSERT INTO handoff_events
        (id, thread_id, source_message_id, from_agent_id, to_agent_id, pair_key, title, content, refs_json, status, created_at, dispatched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    for (const h of handoffs) {
      const mappedSourceId = messageIdMap.get(h.source_message_id)
      if (!mappedSourceId) continue
      insertHandoff.run(
        randomUUID(),
        newThreadId,
        mappedSourceId,
        h.from_agent_id,
        h.to_agent_id,
        h.pair_key,
        h.title,
        h.content,
        h.refs_json,
        h.status === 'queued' || h.status === 'pending_confirm' ? 'cancelled' : h.status,
        h.created_at,
        h.dispatched_at
      )
    }

    const branchAnchor = messageIdMap.get(sourceMessageId)!
    recordPiBranchHistory(db, newThreadId, branchAnchor)
    inheritPiConsent(db, sourceThreadId, newThreadId)

    // Pi branches start independent sessions seeded from the copied transcript.
    const sessions = db
      .prepare(
        `SELECT agent_id, transport, engine, native_session_id, updated_at
         FROM thread_agent_sessions WHERE thread_id = ? AND engine <> 'pi'`
      )
      .all(sourceThreadId) as unknown as BranchSessionRow[]

    const insertSession = db.prepare(
      `INSERT INTO thread_agent_sessions (thread_id, agent_id, transport, engine, native_session_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )

    for (const session of sessions) {
      insertSession.run(
        newThreadId,
        session.agent_id,
        session.transport,
        session.engine,
        session.native_session_id,
        session.updated_at
      )
    }

    return messages
  })

  const attachmentIds = collectAttachmentIds(copiedMessages)
  if (attachmentIds.length > 0) {
    const srcDir = threadAttachmentsDir(paths, sourceThreadId)
    const dstDir = threadAttachmentsDir(paths, newThreadId)
    await mkdir(dstDir, { recursive: true })
    await Promise.all(
      attachmentIds.map(async (id) => {
        const dst = join(dstDir, id)
        try {
          await copyFile(join(srcDir, id), dst)
          await chmod(dst, 0o600)
        } catch {
          // Missing source snapshots are skipped; branch still succeeds.
        }
      })
    )
  }

  const created = db
    .prepare('SELECT * FROM threads WHERE id = ?')
    .get(newThreadId) as unknown as ThreadRow
  return rowToThread(created)
}
