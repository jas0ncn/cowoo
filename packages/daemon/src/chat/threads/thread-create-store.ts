import { DEFAULT_THREAD_TITLE } from './thread-title.js'
import type { CreateThreadInput, Thread } from '@cowoo/shared'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export function insertThreadRow(
  db: DatabaseSync,
  input: CreateThreadInput & { readonly localWorkspaceSubpath?: string },
  workspaceMode: Thread['workspaceMode']
): Thread {
  const now = Date.now()
  const id = randomUUID()
  const subpath = workspaceMode === 'local' ? input.localWorkspaceSubpath : undefined
  const title = input.title ?? DEFAULT_THREAD_TITLE
  const source = input.title === undefined ? 'pending' : 'manual'
  db.prepare(`INSERT INTO threads (
    id, project_id, title, title_source, workspace_mode, local_workspace_subpath,
    agent_overrides_json, worktrees_json, status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 'idle', ?, ?)`).run(
    id,
    input.projectId,
    title,
    source,
    workspaceMode,
    subpath ?? null,
    input.agentOverrides ? JSON.stringify(input.agentOverrides) : null,
    now,
    now
  )
  return {
    id,
    projectId: input.projectId,
    title,
    workspaceMode,
    ...(subpath ? { localWorkspaceSubpath: subpath } : {}),
    ...(input.agentOverrides ? { agentOverrides: input.agentOverrides } : {}),
    worktrees: [],
    pinned: false,
    status: 'idle',
    archivedAt: null,
    createdAt: now,
    updatedAt: now
  }
}
