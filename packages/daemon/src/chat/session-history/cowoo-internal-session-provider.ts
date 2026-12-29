import type { DatabaseSync } from 'node:sqlite'
import {
  formatSessionRefKey,
  type SessionSummary,
  type SessionTranscriptPage,
  type SessionTurn
} from '@cowoo/shared'
import { TranscriptWindow } from './transcript-window.js'
import { deriveSessionTitle, sanitizeSessionText } from './safe-jsonl-reader.js'
import {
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

interface TranscriptRow {
  content: string
  sender_type: string
  created_at: number
  completed_at: number | null
}

function messageToTurn(message: TranscriptRow, index: number): SessionTurn | null {
  const { text, truncated } = sanitizeSessionText(message.content)
  if (!text) return null

  return {
    index,
    role: message.sender_type === 'user' ? 'user' : 'assistant',
    content: text,
    timestamp: message.created_at,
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
      .iterate() as unknown as Iterable<ThreadMetaRow>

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

    const turns = new TranscriptWindow(options)
    let firstUserText: string | null = null
    let lastTimestamp = threadRow.updated_at
    let rowCount = 0
    for (const row of this.messageRows(threadId)) {
      rowCount++
      lastTimestamp = row.completed_at ?? row.created_at
      if (!firstUserText && row.sender_type === 'user') firstUserText = row.content
      const turn = messageToTurn(row, turns.length)
      if (turn) turns.push(turn)
    }
    const page = turns.page()
    const title = deriveSessionTitle(threadRow.title, firstUserText, threadRow.updated_at)
    return {
      summary: {
        source: 'cowoo',
        group: 'cowoo',
        sessionId: threadRow.id,
        sessionKey: formatSessionRefKey({ source: 'cowoo', sessionId: threadRow.id }),
        title,
        preview: turns.last?.content.slice(0, 180) ?? '',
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
      revision: `${threadRow.updated_at}:${rowCount}`
    }
  }

  private messageRows(threadId: string) {
    return this.db
      .prepare(`SELECT content, sender_type, created_at, completed_at FROM messages WHERE thread_id = ? AND turn_anchor = 0 AND status = 'done'
        AND sender_type IN ('user', 'agent') ORDER BY created_at, rowid`)
      .iterate(threadId) as unknown as Iterable<TranscriptRow>
  }

  searchTranscript(threadId: string, query: string, limit = 10): SessionSearchHit[] {
    if (!this.db.prepare('SELECT 1 FROM threads WHERE id = ? AND hidden = 0').get(threadId))
      return []
    const needle = query.trim().toLowerCase()
    if (!needle || limit <= 0) return []
    const matches: SessionTurn[] = []
    let index = 0
    for (const row of this.messageRows(threadId)) {
      const turn = messageToTurn(row, index)
      if (!turn) continue
      index++
      if (!turn.content.toLowerCase().includes(needle)) continue
      matches.push(turn)
      if (matches.length > limit) matches.shift()
    }
    return searchTurnsInMemory(matches, query, limit)
  }
}
