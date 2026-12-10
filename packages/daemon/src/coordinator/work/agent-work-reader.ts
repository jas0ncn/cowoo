import type { DatabaseSync } from 'node:sqlite'

export interface WorkReaderScope {
  readonly projectId: string
  readonly threadId: string
  readonly agentId: string
}

interface WorkMessageRow {
  sender_type: 'user' | 'agent' | 'system'
  sender_agent_id: string | null
  target_agent_id: string | null
  content: string
  status: string
  created_at: number
}

export function getThreadInProject(
  db: DatabaseSync,
  threadId: string,
  projectId: string
): { id: string; title: string; status: string } | null {
  const row = db
    .prepare(
      'SELECT id, title, status FROM threads WHERE id = $threadId AND project_id = $projectId'
    )
    .get({ threadId, projectId }) as { id: string; title: string; status: string } | undefined
  return row ?? null
}

export function participatesInThread(db: DatabaseSync, threadId: string, agentId: string): boolean {
  const row = db
    .prepare(
      `SELECT 1 AS ok WHERE
        EXISTS (SELECT 1 FROM thread_agent_sessions WHERE thread_id = $threadId AND agent_id = $agentId)
        OR EXISTS (SELECT 1 FROM messages WHERE thread_id = $threadId AND (sender_agent_id = $agentId OR target_agent_id = $agentId))
        OR EXISTS (SELECT 1 FROM handoff_events WHERE thread_id = $threadId AND (from_agent_id = $agentId OR to_agent_id = $agentId))
        LIMIT 1`
    )
    .get({ threadId, agentId }) as { ok: number } | undefined
  return Boolean(row)
}

function formatDialogue(message: WorkMessageRow): string {
  const speaker = message.sender_type === 'user' ? 'User' : 'Assistant'
  const body = message.content.trim() || '(no text)'
  return `[${speaker}]\n${body}`
}

function formatOutline(message: WorkMessageRow, index: number): string {
  const preview = message.content.trim().replace(/\s+/g, ' ').slice(0, 140) || '(no text)'
  return `- Message ${index + 1} (${message.sender_type}, ${message.status}): ${preview}`
}

function readWorkMessages(db: DatabaseSync, threadId: string, agentId: string): WorkMessageRow[] {
  return db
    .prepare(
      `SELECT sender_type, sender_agent_id, target_agent_id, content, status, created_at
       FROM messages
       WHERE thread_id = $threadId AND turn_anchor = 0 AND status = 'done'
         AND (sender_agent_id = $agentId OR target_agent_id = $agentId)
         AND sender_type IN ('agent', 'user')
       ORDER BY created_at ASC, rowid ASC`
    )
    .all({ threadId, agentId }) as unknown as WorkMessageRow[]
}

export function readMyThreadWork(
  db: DatabaseSync,
  caller: WorkReaderScope,
  input: {
    readonly threadId: string
    readonly mode: 'outline' | 'recent' | 'range'
    readonly startMessage?: number
    readonly limit: number
  }
): { ok: true; text: string } | { ok: false; text: string } {
  const thread = getThreadInProject(db, input.threadId, caller.projectId)
  if (!thread) return { ok: false, text: 'Thread not found in this project.' }
  if (!participatesInThread(db, input.threadId, caller.agentId)) {
    return { ok: false, text: 'Thread is not part of your work history.' }
  }
  const messages = readWorkMessages(db, input.threadId, caller.agentId)
  return {
    ok: true,
    text: formatWorkSlice(
      messages,
      `Thread "${thread.title}" — your work (${messages.length} messages)`,
      input
    )
  }
}

function formatWorkSlice(
  messages: readonly WorkMessageRow[],
  header: string,
  input: {
    readonly mode: 'outline' | 'recent' | 'range'
    readonly startMessage?: number
    readonly limit: number
  }
): string {
  const limit = Math.max(1, Math.min(input.limit, 40))
  if (messages.length === 0) return `${header}:\n(no messages yet)`

  if (input.mode === 'outline') {
    const outline = messages
      .map((message, index) => formatOutline(message, index))
      .slice(0, 200)
      .join('\n')
    return `${header}:\n${outline}`
  }

  let selected: readonly WorkMessageRow[]
  if (input.mode === 'range') {
    const start = Math.max(0, (input.startMessage ?? 1) - 1)
    selected = messages.slice(start, start + limit)
  } else {
    selected = messages.slice(-limit)
  }
  return `${header} (showing ${selected.length}/${messages.length} messages):\n\n${selected
    .map((message) => formatDialogue(message))
    .join('\n\n')}`
}
