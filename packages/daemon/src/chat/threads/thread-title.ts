import type { DatabaseSync } from 'node:sqlite'

export const DEFAULT_THREAD_TITLE = 'New Thread'

export function hasUserMessagesInThread(db: DatabaseSync, threadId: string): boolean {
  return Boolean(
    db
      .prepare(`SELECT 1 FROM messages WHERE thread_id = ? AND sender_type = 'user' LIMIT 1`)
      .get(threadId)
  )
}

function synthesizeAttachmentTitle(attachmentsJson: string | null | undefined): string | null {
  if (!attachmentsJson || attachmentsJson === '[]') return null
  try {
    const parsed = JSON.parse(attachmentsJson) as Array<{ kind?: unknown; name?: unknown }>
    if (!Array.isArray(parsed) || parsed.length === 0) return null
    const allFolders = parsed.every((item) => item?.kind === 'folder')
    const hasFolders = parsed.some((item) => item?.kind === 'folder')
    const names = parsed.map((item) =>
      typeof item?.name === 'string' && item.name.trim()
        ? item.name.trim()
        : item?.kind === 'folder'
          ? 'folder'
          : 'file'
    )
    const prefix = allFolders ? 'Attached folders' : hasFolders ? 'Attached' : 'Attached files'
    return `${prefix}: ${names.join(', ')}`
  } catch {
    return null
  }
}

export function openingRequestForTitle(db: DatabaseSync, threadId: string, agentId: string) {
  const row = db
    .prepare(`SELECT m.content, m.target_agent_id, m.attachments_json FROM threads t JOIN messages m ON m.thread_id = t.id
    WHERE t.id = ? AND t.direct_agent_id IS NULL AND t.title_source IN ('pending', 'prompt') AND m.sender_type = 'user'
    ORDER BY m.created_at, m.rowid LIMIT 1`)
    .get(threadId) as
    | { content: string; target_agent_id: string | null; attachments_json: string | null }
    | undefined
  if (!row || row.target_agent_id !== agentId || typeof row.content !== 'string') return null
  if (row.content.trim()) return row.content
  return synthesizeAttachmentTitle(row.attachments_json)
}
