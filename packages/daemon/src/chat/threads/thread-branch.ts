import { randomUUID } from 'node:crypto'
import { chmod, copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { MessageAttachment, MessageQuote, Thread } from '@cowoo/shared'
import { threadAttachmentsDir, type CowooPaths } from '../../paths/cowoo-paths.js'
import { SAFE_ATTACHMENT_ID } from '../../workspace/thread-attachments.js'
import { inheritPiConsent, recordBranchHistory } from '../../db/pi-history.js'
import { rowToThread, withTransaction, type ThreadRow } from '../../db/row-mappers.js'
import {
  FileMemorySessionStateStore,
  copyBranchSessionState,
  type MemorySessionStateStore
} from '../../memory/memory-session-state-store.js'
import { replayFloorFor } from '../../memory/memory-session-rules.js'
import {
  copyFailedMemorySessionTracking,
  markMemorySessionTrackingFailed,
  threadHasMemorySessionTrackingFailed
} from '../../memory/memory-session-tracking.js'

interface BranchMessageRow {
  readonly id: string
  readonly sender_type: string
  readonly sender_agent_id: string | null
  readonly target_agent_id: string | null
  readonly recipient_agent_ids_json: string | null
  readonly content: string
  readonly reply_to_message_id: string | null
  readonly quote_json: string | null
  readonly attachments_json: string
  readonly steps_json: string
  readonly native_turn_id: string | null
  readonly checkpoint_sid: string | null
  readonly checkpoint_engine: string | null
  readonly turn_model: string | null
  readonly agent_switch_notice_json: string | null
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
        if (att?.kind === 'folder') continue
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
  sourceMessageId: string,
  memorySessionState?: MemorySessionStateStore
): Promise<Thread | null> {
  const source = db.prepare('SELECT * FROM threads WHERE id = ?').get(sourceThreadId) as
    | ThreadRow
    | undefined
  const anchor = db
    .prepare(`SELECT m.rowid, m.created_at, m.id FROM messages selected JOIN messages m
      ON m.thread_id = selected.thread_id AND (m.id = selected.id OR m.turn_id = selected.turn_id OR m.turn_id = selected.id)
      WHERE selected.id = ? AND selected.thread_id = ? AND selected.native_turn_id IS NOT NULL
        AND selected.status = 'done' AND selected.turn_pending = 0
      ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1`)
    .get(sourceMessageId, sourceThreadId) as
    | { rowid: number; created_at: number; id: string }
    | undefined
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
        `SELECT id, sender_type, sender_agent_id, target_agent_id, recipient_agent_ids_json, content, attachments_json, steps_json, status, usage_json, created_at, completed_at, turn_anchor, turn_id, activity_json, turn_model, native_turn_id, checkpoint_sid, checkpoint_engine, reply_to_message_id, quote_json, agent_switch_notice_json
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
        (id, thread_id, sender_type, sender_agent_id, target_agent_id, recipient_agent_ids_json, content, attachments_json, steps_json, status, usage_json, created_at, completed_at, turn_anchor, turn_id, activity_json, turn_model, native_turn_id, checkpoint_sid, checkpoint_engine, reply_to_message_id, quote_json, agent_switch_notice_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )

    // An overlapping turn may have more publications beyond this branch's timeline.
    const partialTurns = new Set(
      db
        .prepare(`SELECT DISTINCT turn_id FROM messages
      WHERE thread_id = ? AND turn_id IS NOT NULL AND (created_at, rowid) > (?, ?)`)
        .all(sourceThreadId, anchor.created_at, anchor.rowid)
        .map((row) => row.turn_id)
    )
    const messageIdMap = new Map(messages.map(({ id }) => [id, randomUUID()]))
    for (const msg of messages) {
      const quote = msg.quote_json ? (JSON.parse(msg.quote_json) as MessageQuote) : undefined
      if (quote && quote.source !== 'discussion') {
        quote.sourceMessageId = messageIdMap.get(quote.sourceMessageId) ?? quote.sourceMessageId
        for (const part of quote.parts) {
          part.messageId = messageIdMap.get(part.messageId) ?? part.messageId
        }
      }
      const nextId = messageIdMap.get(msg.id)!
      const completeTurn = !partialTurns.has(msg.turn_id ?? msg.id)
      const switchNotice = msg.agent_switch_notice_json
        ? (JSON.parse(msg.agent_switch_notice_json) as {
            turnId?: string
            [key: string]: unknown
          })
        : null
      if (switchNotice?.turnId) {
        switchNotice.turnId = messageIdMap.get(switchNotice.turnId) ?? switchNotice.turnId
      }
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
        msg.turn_model,
        completeTurn ? msg.native_turn_id : null,
        completeTurn ? msg.checkpoint_sid : null,
        completeTurn ? msg.checkpoint_engine : null,
        msg.reply_to_message_id ? (messageIdMap.get(msg.reply_to_message_id) ?? null) : null,
        quote ? JSON.stringify(quote) : null,
        switchNotice ? JSON.stringify(switchNotice) : null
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

    const branchAnchor = messageIdMap.get(anchor.id)!
    recordBranchHistory(db, newThreadId, branchAnchor)
    inheritPiConsent(db, sourceThreadId, newThreadId)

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

  const stateStore = memorySessionState ?? new FileMemorySessionStateStore(paths)
  let copyFailed = false
  try {
    await copyBranchSessionState(stateStore, sourceThreadId, newThreadId)
  } catch {
    copyFailed = true
  }
  if (threadHasMemorySessionTrackingFailed(sourceThreadId) || copyFailed) {
    copyFailedMemorySessionTracking(sourceThreadId, newThreadId)
    const floor = replayFloorFor(db, newThreadId, null, Date.now())
    const sessionAgents = db
      .prepare('SELECT agent_id FROM thread_agent_sessions WHERE thread_id = ?')
      .all(sourceThreadId) as Array<{ agent_id: string }>
    const agentIds = new Set([
      ...copiedMessages
        .map((message) => message.sender_agent_id)
        .filter((agentId): agentId is string => Boolean(agentId)),
      ...sessionAgents.map((row) => row.agent_id)
    ])
    for (const agentId of agentIds) {
      await stateStore
        .write(newThreadId, agentId, { replayFloor: floor, sessions: {} })
        .catch(() => {
          markMemorySessionTrackingFailed(newThreadId, agentId, '*')
        })
    }
  }

  const created = db
    .prepare('SELECT * FROM threads WHERE id = ?')
    .get(newThreadId) as unknown as ThreadRow
  return rowToThread(created)
}
