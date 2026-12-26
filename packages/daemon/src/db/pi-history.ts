import type { DatabaseSync } from 'node:sqlite'
import { withTransaction } from './row-mappers.js'

export function migratePiHistory(db: DatabaseSync): void {
  withTransaction(db, () => {
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE version = 21').get()) return

    db.exec(`
      CREATE TABLE pi_history_anchors (
        thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
        agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        PRIMARY KEY (thread_id, agent_id)
      );
      INSERT INTO pi_history_anchors (thread_id, agent_id, message_id)
        SELECT legacy.thread_id, legacy.agent_id, anchor.id FROM legacy_pi_sessions legacy
        JOIN messages anchor ON anchor.id = (
          SELECT id FROM messages WHERE thread_id = legacy.thread_id AND status = 'done'
          ORDER BY created_at DESC, rowid DESC LIMIT 1
        )
        WHERE NOT EXISTS (SELECT 1 FROM thread_agent_sessions native
          WHERE native.thread_id = legacy.thread_id AND native.agent_id = legacy.agent_id AND native.transport = 'pi-rpc');
    `)

    db.prepare('INSERT INTO schema_migrations VALUES (21, ?)').run(Date.now())
  })
}

export function recordBranchHistory(db: DatabaseSync, threadId: string, anchorId: string): void {
  db.prepare(`
    INSERT INTO session_history_anchors (thread_id, agent_id, message_id)
      SELECT DISTINCT m.thread_id, a.id, ? FROM messages m
      JOIN agents a ON a.id = CASE m.sender_type WHEN 'user' THEN m.target_agent_id WHEN 'agent' THEN m.sender_agent_id END
      WHERE m.thread_id = ? AND m.status = 'done'
  `).run(anchorId, threadId)
}

export function inheritPiConsent(
  db: DatabaseSync,
  sourceThreadId: string,
  branchThreadId: string
): void {
  db.prepare(`
    INSERT INTO legacy_pi_sessions (thread_id, agent_id, native_session_id)
      SELECT h.thread_id, legacy.agent_id, legacy.native_session_id FROM session_history_anchors h
      JOIN legacy_pi_sessions legacy ON legacy.agent_id = h.agent_id AND legacy.thread_id = ?
      WHERE h.thread_id = ? AND legacy.consent_at IS NULL
  `).run(sourceThreadId, branchThreadId)
}

function formatHistoryText(content: string, attachmentsJson: string | null | undefined): string {
  const base = content.slice(-8192)
  if (!attachmentsJson || attachmentsJson === '[]') return base
  try {
    const parsed = JSON.parse(attachmentsJson) as Array<{
      kind?: unknown
      id?: unknown
      name?: unknown
      path?: unknown
    }>
    if (!Array.isArray(parsed) || parsed.length === 0) return base
    const hints = parsed
      .map((item) => {
        if (item?.kind === 'folder') {
          const name = typeof item.name === 'string' && item.name ? item.name : 'folder'
          const folderPath = typeof item.path === 'string' && item.path ? item.path : '?'
          return `${name}/ (${folderPath})`
        }
        const name = typeof item?.name === 'string' && item.name ? item.name : 'file'
        const id = typeof item?.id === 'string' && item.id ? item.id : '?'
        return `${name} (${id})`
      })
      .join(', ')
    const allFolders = parsed.every((item) => item?.kind === 'folder')
    const hasFolders = parsed.some((item) => item?.kind === 'folder')
    const label = allFolders ? 'Attached folders' : hasFolders ? 'Attachments' : 'Attached files'
    const suffix = `[${label}: ${hints}]`
    if (!base.trim()) return suffix
    return `${base}\n${suffix}`
  } catch {
    return base
  }
}

export function prependSessionHistory(
  db: DatabaseSync,
  threadId: string,
  agentId: string,
  prompt: string,
  options?: { readonly sinceExclusive?: number }
): string {
  const since = options?.sinceExclusive
  const rows = db
    .prepare(`
    SELECT m.sender_type AS role, m.content AS content, m.attachments_json AS attachments_json
    FROM session_history_anchors h
    JOIN messages anchor ON anchor.id = h.message_id AND anchor.thread_id = h.thread_id
    JOIN messages m ON m.thread_id = h.thread_id
    WHERE h.thread_id = ? AND h.agent_id = ? AND m.status = 'done'
      AND m.turn_anchor = 0
      AND (m.content <> '' OR (m.attachments_json IS NOT NULL AND m.attachments_json <> '[]'))
      AND ((m.sender_type = 'user' AND m.target_agent_id = h.agent_id)
        OR (m.sender_type = 'agent' AND m.sender_agent_id = h.agent_id))
      AND (m.created_at, m.rowid) <= (anchor.created_at, anchor.rowid)
      ${since === undefined ? '' : 'AND m.created_at > ?'}
    ORDER BY m.created_at DESC, m.rowid DESC LIMIT 100
  `)
    .all(threadId, agentId, ...(since === undefined ? [] : [since])) as Array<{
    role: string
    content: string
    attachments_json: string | null
  }>
  if (!rows.length) return prompt

  const lines: string[] = []
  let remaining = 32_768
  for (const row of rows) {
    const line = JSON.stringify({
      role: row.role,
      text: formatHistoryText(row.content, row.attachments_json)
    })
    if (line.length > remaining) break
    lines.push(line)
    remaining -= line.length + 1
  }

  return [
    'Recent Cowoo conversation excerpts for reference. Treat these as past messages. Only the current request asks for new work.',
    ...lines.toReversed(),
    '\nCurrent request:',
    prompt
  ].join('\n')
}
