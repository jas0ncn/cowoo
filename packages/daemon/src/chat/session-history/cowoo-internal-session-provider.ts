import type { DatabaseSync } from 'node:sqlite'
import {
  formatSessionRefKey,
  type Message,
  type SessionSummary,
  type SessionTranscriptPage,
  type SessionTurn
} from '@cowoo/shared'
import { rowToMessage, type MessageRow } from '../../db/row-mappers.js'
import { deriveSessionTitle, sanitizeSessionText } from './safe-jsonl-reader.js'
import {
  paginateTurns,
  searchTurnsInMemory,
  type ReadTranscriptOptions,
  type SessionSearchHit
} from './session-provider-contract.js'

interface ThreadMetaRow {
  id: string
  project_id: string
  title: string
  direct_agent_id: string | null
  status: string
  archived_at: number | null
  created_at: number
  updated_at: number
  message_count: number
  first_user_content: string | null
  last_content: string | null
}

function messageToTurn(message: Message, index: number): SessionTurn | null {
  const { text, truncated } = sanitizeSessionText(message.content)
  if (!text) return null

  return {
    index,
    role: message.senderType === 'user' ? 'user' : 'assistant',
    content: text,
    timestamp: message.createdAt,
    steps: [],
    truncated
  }
}

export class CowooInternalSessionProvider {
  constructor(private readonly db: DatabaseSync) {}

  listSummaries(): SessionSummary[] {
    const rows = this.db
      .prepare(
        `SELECT
           t.id,
           t.project_id,
           t.title,
           t.direct_agent_id,
           t.status,
           t.archived_at,
           t.created_at,
           t.updated_at,
           (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id AND m.turn_anchor = 0 AND m.status = 'done'
            AND m.sender_type IN ('user', 'agent')) AS message_count,
           (SELECT m.content FROM messages m WHERE m.thread_id = t.id AND m.sender_type = 'user'
            ORDER BY m.created_at ASC LIMIT 1) AS first_user_content,
           (SELECT m.content FROM messages m WHERE m.thread_id = t.id AND m.turn_anchor = 0
            AND m.status = 'done' AND m.sender_type IN ('user', 'agent')
            ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1) AS last_content
         FROM threads t
         WHERE t.hidden = 0
         ORDER BY t.updated_at DESC`
      )
      .all() as unknown as ThreadMetaRow[]

    const results: SessionSummary[] = []
    for (const row of rows) {
      if (row.message_count <= 0) continue
      const title = deriveSessionTitle(row.title, row.first_user_content, row.updated_at)
      const preview = row.last_content
        ? sanitizeSessionText(row.last_content).text.replace(/\s+/g, ' ').slice(0, 180)
        : ''
      results.push({
        source: 'cowoo',
        group: 'cowoo',
        sessionId: row.id,
        sessionKey: formatSessionRefKey({ source: 'cowoo', sessionId: row.id }),
        title,
        preview,
        cwd: null,
        projectId: row.project_id,
        updatedAt: row.updated_at,
        createdAt: row.created_at,
        turnCount: row.message_count,
        hasArtifacts: false,
        available: true,
        archived: row.status === 'archived' || row.archived_at != null
      })
    }
    return results
  }

  readTranscript(threadId: string, options?: ReadTranscriptOptions): SessionTranscriptPage | null {
    const threadRow = this.db
      .prepare(
        'SELECT id, project_id, title, status, archived_at, created_at, updated_at FROM threads WHERE id = ? AND hidden = 0'
      )
      .get(threadId) as
      | {
          id: string
          project_id: string
          title: string
          status: string
          archived_at: number | null
          created_at: number
          updated_at: number
        }
      | undefined
    if (!threadRow) return null

    const messageRows = this.db
      .prepare(`SELECT * FROM messages WHERE thread_id = ? AND turn_anchor = 0 AND status = 'done'
        AND sender_type IN ('user', 'agent') ORDER BY created_at, rowid`)
      .all(threadId) as unknown as MessageRow[]
    const turns: SessionTurn[] = []
    let firstUserText: string | null = null
    for (const row of messageRows) {
      const msg = rowToMessage(row)
      if (!firstUserText && msg.senderType === 'user') firstUserText = msg.content
      const turn = messageToTurn(msg, turns.length)
      if (turn) turns.push(turn)
    }
    const page = paginateTurns(turns, options)
    const lastTimestamp =
      messageRows.at(-1)?.completed_at ?? messageRows.at(-1)?.created_at ?? threadRow.updated_at
    const title = deriveSessionTitle(threadRow.title, firstUserText, threadRow.updated_at)
    return {
      summary: {
        source: 'cowoo',
        group: 'cowoo',
        sessionId: threadRow.id,
        sessionKey: formatSessionRefKey({ source: 'cowoo', sessionId: threadRow.id }),
        title,
        preview: turns.at(-1)?.content.slice(0, 180) ?? '',
        cwd: null,
        projectId: threadRow.project_id,
        updatedAt: Math.max(threadRow.updated_at, lastTimestamp),
        createdAt: threadRow.created_at,
        turnCount: turns.length,
        hasArtifacts: false,
        available: true,
        archived: threadRow.status === 'archived' || threadRow.archived_at != null
      },
      turns: page.slice,
      totalTurns: page.totalTurns,
      hasMoreOlder: page.hasMoreOlder,
      oldestTurnIndex: page.oldestTurnIndex,
      artifacts: [],
      revision: `${threadRow.updated_at}:${messageRows.length}`
    }
  }

  searchTranscript(threadId: string, query: string, limit = 10): SessionSearchHit[] {
    const page = this.readTranscript(threadId, { limit: 200 })
    if (!page) return []
    return searchTurnsInMemory(page.turns, query, limit)
  }
}
