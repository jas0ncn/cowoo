import { WOO_STORAGE_PROJECT_ID } from '../woo/woo-identity.js'
import {
  insertAgent,
  listAllAgents,
  listProjectAgents,
  updateStoredAgentConfig
} from '../agents/project-agent-store.js'
import {
  getThreadRoutingMeta as queryThreadRoutingMeta,
  listDirectThreadSummaries as queryDirectThreadSummaries
} from '../chat/threads/direct-thread-summary-store.js'
import { listThreadStatusSummaries as queryThreadStatusSummaries } from '../chat/threads/thread-status-summary-store.js'
import { assertUniqueProject } from './project-conflict.js'
import { listArchivedAgents, setAgentArchived } from '../agents/agent-archive-store.js'
import {
  archiveTaskThreadRow,
  deleteTaskThreadRow,
  getThreadWithActivityById as queryThreadWithActivityById,
  unarchiveTaskThreadRow
} from '../chat/threads/thread-archive-store.js'
import { randomInt, randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { openingRequestForTitle } from '../chat/threads/thread-title.js'
import { insertThreadRow } from '../chat/threads/thread-create-store.js'
import { branchThreadFromMessage } from '../chat/threads/thread-branch.js'
import type { DatabaseSync } from 'node:sqlite'
import { AVATAR_COLOR_KEYS, WOO_AGENT_ID, PROJECT_MANAGER_NAME } from '@cowoo/shared'
import type {
  Agent,
  CreateAgentInput,
  CreateProjectInput,
  CreateProjectResult,
  EngineKind,
  CreateThreadInput,
  Project,
  Thread,
  ThreadStatus,
  UpdateAgentInput,
  UpdateProjectInput,
  UpdateThreadInput,
  WorktreeRef
} from '@cowoo/shared'
import { insertMessageRow } from '../chat/messages/thread-message-store.js'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import {
  managerWelcome,
  projectManagerIdentity,
  PROJECT_MANAGER_SCOPE
} from '../agents/project-manager.js'
import {
  assertWorkspaceModeRepos,
  hasProjectContent,
  inspectRepoPaths,
  provisionProjectWorkspace
} from '../workspace/workspace-provisioner.js'
import {
  rowToAgent,
  rowToProject,
  rowToThread,
  withTransaction,
  type AgentRow,
  type ProjectRow,
  type ThreadRow
} from './row-mappers.js'

import { getThreadById, listProjectThreads } from '../chat/threads/thread-listing-sql.js'

export class ProjectRepository {
  constructor(
    private readonly db: DatabaseSync,
    private readonly paths: CowooPaths,
    private readonly memoryStore = new AgentMemoryStore(paths, { db }),
    private readonly engineSettingsStore?: EngineSettingsStore,
    private readonly memorySessionState?: Parameters<typeof branchThreadFromMessage>[4]
  ) {}

  listProjects(archived = false): Project[] {
    const sql = `SELECT * FROM projects WHERE id != ? AND archived_at ${archived ? 'IS NOT NULL' : 'IS NULL'} ORDER BY updated_at DESC`
    const rows = this.db.prepare(sql).all(WOO_STORAGE_PROJECT_ID) as unknown as ProjectRow[]
    return rows.map(rowToProject)
  }

  getProjectById(projectId: string): Project | null {
    if (projectId === WOO_STORAGE_PROJECT_ID) return null
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as
      | ProjectRow
      | undefined
    return row ? rowToProject(row) : null
  }

  createProject(input: CreateProjectInput): Project {
    return this.createProjectWithManager(input).project
  }

  createProjectWithManager(
    input: CreateProjectInput,
    engine: EngineKind = 'claude',
    contentHint?: boolean,
    onCreated?: (result: CreateProjectResult) => void
  ): CreateProjectResult {
    const now = Date.now()
    const id = randomUUID()
    const repos = inspectRepoPaths(input.repoPaths)
    assertWorkspaceModeRepos(input.defaultWorkspaceMode, repos)
    const hasContent = contentHint ?? hasProjectContent(repos)
    const project: Project = {
      id,
      name: input.name,
      repos,
      defaultWorkspaceMode: input.defaultWorkspaceMode,
      createdAt: now,
      updatedAt: now
    }
    try {
      return withTransaction(this.db, () => {
        assertUniqueProject(this.db, project)
        this.db
          .prepare(
            `INSERT INTO projects (id, name, repos_json, default_workspace_mode, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(id, input.name, JSON.stringify(repos), input.defaultWorkspaceMode, now, now)

        provisionProjectWorkspace(this.paths, id, repos)
        const manager = insertAgent(
          this.db,
          {
            scope: 'builtin',
            projectId: id,
            name: PROJECT_MANAGER_NAME,
            engine,
            model: null,
            avatar: { shape: 'dome', tone: randomInt(AVATAR_COLOR_KEYS.length) },
            config: {}
          },
          PROJECT_MANAGER_SCOPE
        )
        const thread = this.createDirectThread(
          id,
          manager,
          managerWelcome(hasContent, input.onboarding)
        )
        this.memoryStore.initializeIdentity(manager, projectManagerIdentity(project.name))
        this.db.prepare('UPDATE projects SET manager_agent_id = ? WHERE id = ?').run(manager.id, id)
        const result = {
          project: { ...project, managerAgentId: manager.id },
          manager,
          thread,
          hasContent
        }
        onCreated?.(result)
        return result
      })
    } catch (error) {
      rmSync(join(this.paths.projectsDir, id), { recursive: true, force: true })
      throw error
    }
  }

  updateProject(projectId: string, input: UpdateProjectInput): Project | null {
    const existing = this.getProjectById(projectId)
    if (!existing) return null
    const managerId = input.managerAgentId
    if (managerId && !this.listProjectAgents(projectId).some((agent) => agent.id === managerId))
      throw new Error('Select an active agent from this project as manager.')
    const nextName = input.name ?? existing.name
    const nextMode = input.defaultWorkspaceMode ?? existing.defaultWorkspaceMode
    const nextRepos = input.repoPaths ? inspectRepoPaths(input.repoPaths) : existing.repos
    assertWorkspaceModeRepos(nextMode, nextRepos)
    const now = Date.now()

    this.db
      .prepare(
        `UPDATE projects
         SET manager_agent_id = COALESCE(?, manager_agent_id), name = ?, repos_json = ?, default_workspace_mode = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(managerId ?? null, nextName, JSON.stringify(nextRepos), nextMode, now, projectId)

    if (input.repoPaths) {
      provisionProjectWorkspace(this.paths, projectId, nextRepos)
    }

    return this.getProjectById(projectId)
  }

  listAllAgents(includeArchived = true): Agent[] {
    return listAllAgents(this.db, includeArchived)
  }

  listProjectAgents(projectId: string, includeArchived = false): Agent[] {
    return listProjectAgents(this.db, projectId, includeArchived)
  }

  listArchivedAgents(): Agent[] {
    return listArchivedAgents(this.db)
  }

  setAgentArchived(agentId: string, archived: boolean) {
    return setAgentArchived(this.db, (id) => this.getAgentById(id), agentId, archived)
  }

  getAgentById(agentId: string): Agent | null {
    if (agentId === WOO_AGENT_ID) return null
    const row = this.db.prepare('SELECT * FROM agents WHERE id = ?').get(agentId) as
      | AgentRow
      | undefined
    return row ? rowToAgent(row) : null
  }

  updateAgentScopeSummary(agentId: string, scopeSummary: string): void {
    this.db
      .prepare('UPDATE agents SET scope_summary = ?, updated_at = ? WHERE id = ?')
      .run(scopeSummary, Date.now(), agentId)
  }

  updateAgentConfig(agentId: string, patch: UpdateAgentInput): Agent | null {
    const existing = this.getAgentById(agentId)
    if (!existing) {
      return null
    }
    updateStoredAgentConfig(this.db, existing, patch, this.engineSettingsStore)
    return this.getAgentById(agentId)
  }

  createAgent(input: CreateAgentInput): Agent {
    return insertAgent(this.db, input, '', this.engineSettingsStore)
  }

  createAgentWithWelcome(
    projectId: string,
    input: CreateAgentInput,
    welcomeMessage: string
  ): { agent: Agent; thread: Thread } {
    return withTransaction(this.db, () => {
      const agent = this.createAgent(input)
      const thread = this.createDirectThread(projectId, agent, welcomeMessage)
      return { agent, thread }
    })
  }

  private createDirectThread(projectId: string, agent: Agent, welcomeMessage?: string): Thread {
    // Direct chats start in local mode so users can message agents immediately; worktrees remain opt-in.
    const thread = this.createThread({ projectId, title: agent.name, workspaceMode: 'local' })
    this.db.prepare('UPDATE threads SET direct_agent_id = ? WHERE id = ?').run(agent.id, thread.id)
    if (welcomeMessage) {
      insertMessageRow(this.db, {
        id: randomUUID(),
        threadId: thread.id,
        senderType: 'agent',
        senderAgentId: agent.id,
        targetAgentId: null,
        content: welcomeMessage,
        steps: [],
        status: 'done',
        usage: null,
        createdAt: thread.createdAt,
        completedAt: null
      })
    }
    return { ...thread, directAgentId: agent.id }
  }

  getOrCreateDirectThread(projectId: string, agentId: string): Thread | null {
    return withTransaction(this.db, () => {
      const agent = this.listProjectAgents(projectId).find((item) => item.id === agentId)
      if (!agent) return null
      const row = this.db
        .prepare('SELECT * FROM threads WHERE project_id = ? AND direct_agent_id = ?')
        .get(projectId, agentId) as ThreadRow | undefined
      if (row) return rowToThread(row)
      return this.createDirectThread(projectId, agent)
    })
  }

  listProjectThreads(projectId: string): Thread[] {
    return listProjectThreads(this.db, projectId)
  }

  touchThreadUserMessage(threadId: string, at: number = Date.now()): Thread | null {
    this.db.prepare('UPDATE threads SET last_user_message_at = ? WHERE id = ?').run(at, threadId)
    return this.getThreadById(threadId)
  }

  getThreadById(threadId: string): Thread | null {
    return getThreadById(this.db, threadId)
  }

  getThreadWithActivityById(threadId: string): Thread | null {
    return queryThreadWithActivityById(this.db, threadId)
  }

  archiveTaskThread(threadId: string, now = Date.now()) {
    return archiveTaskThreadRow(this.db, this.getThreadById(threadId), threadId, now)
  }

  unarchiveTaskThread(threadId: string, restorePinned = false) {
    return unarchiveTaskThreadRow(this.db, this.getThreadById(threadId), threadId, restorePinned)
  }

  getThreadRoutingMeta(threadId: string) {
    return queryThreadRoutingMeta(this.db, threadId)
  }

  listDirectThreadSummaries(since = 0) {
    return queryDirectThreadSummaries(this.db, since)
  }

  listThreadStatusSummaries(since = 0) {
    return queryThreadStatusSummaries(this.db, since)
  }

  updateThread(threadId: string, patch: UpdateThreadInput): Thread | null {
    const existing = this.getThreadById(threadId)
    if (!existing) {
      return null
    }
    const nextTitle = patch.title ?? existing.title
    this.db
      .prepare(`UPDATE threads SET title = ?, title_source = CASE WHEN ? THEN 'manual' ELSE title_source END,
        pinned = ?, updated_at = ? WHERE id = ?`)
      .run(
        nextTitle,
        patch.title !== undefined ? 1 : 0,
        (patch.pinned ?? existing.pinned) ? 1 : 0,
        Date.now(),
        threadId
      )
    return this.getThreadById(threadId)
  }

  deleteTaskThread(threadId: string): boolean {
    return deleteTaskThreadRow(this.db, threadId)
  }

  applyThreadTitle(threadId: string, candidate: string, agentId: string): Thread | null {
    const opening = openingRequestForTitle(this.db, threadId, agentId)
    const title = Array.from(candidate.trim().replace(/\s+/gu, ' ')).slice(0, 120).join('')
    if (!opening || !title || title === opening.trim().replace(/\s+/gu, ' ')) return null
    const result = this.db
      .prepare(`UPDATE threads SET title = ?, title_source = 'native', updated_at = ?
      WHERE id = ? AND direct_agent_id IS NULL AND title_source IN ('pending','prompt')`)
      .run(title, Date.now(), threadId)
    return result.changes ? this.getThreadById(threadId) : null
  }

  async branchThread(sourceThreadId: string, sourceMessageId: string): Promise<Thread | null> {
    const thread = await branchThreadFromMessage(
      this.db,
      this.paths,
      sourceThreadId,
      sourceMessageId,
      this.memorySessionState
    )
    return thread ? this.getThreadWithActivityById(thread.id) : null
  }

  updateThreadStatus(threadId: string, status: ThreadStatus): void {
    this.db
      .prepare('UPDATE threads SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, Date.now(), threadId)
  }

  updateThreadWorktrees(
    threadId: string,
    workspaceMode: Thread['workspaceMode'],
    worktrees: readonly WorktreeRef[]
  ): Thread | null {
    this.db
      .prepare(
        'UPDATE threads SET workspace_mode = ?, worktrees_json = ?, updated_at = ? WHERE id = ?'
      )
      .run(workspaceMode, JSON.stringify(worktrees), Date.now(), threadId)
    // Reset cached engine sessions so subsequent turns bind to the updated workspace cwd.
    this.db.prepare('DELETE FROM thread_agent_sessions WHERE thread_id = ?').run(threadId)
    return this.getThreadById(threadId)
  }

  createThread(input: CreateThreadInput & { readonly localWorkspaceSubpath?: string }): Thread {
    const project = this.getProjectById(input.projectId)
    return insertThreadRow(
      this.db,
      input,
      input.workspaceMode ?? project?.defaultWorkspaceMode ?? 'local'
    )
  }
}
