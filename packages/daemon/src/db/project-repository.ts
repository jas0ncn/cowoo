import { insertAgent, listProjectAgents, updateStoredAgentConfig } from './project-agent-store.js'
import {
  getThreadRoutingMeta as queryThreadRoutingMeta,
  listDirectThreadSummaries as queryDirectThreadSummaries
} from './direct-thread-summary-store.js'
import { assertUniqueProject } from './project-conflict.js'
import { listArchivedAgents, setAgentArchived } from './agent-archive-store.js'
import {
  archiveTaskThreadRow,
  deleteTaskThreadRow,
  getThreadWithActivityById as queryThreadWithActivityById,
  unarchiveTaskThreadRow
} from './thread-archive-store.js'
import { randomInt, randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { openingRequestForTitle } from './thread-title.js'
import { branchThreadFromMessage } from './thread-branch.js'
import type { DatabaseSync } from 'node:sqlite'
import { AVATAR_COLOR_KEYS, PROJECT_MANAGER_NAME } from '@cowoo/shared'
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
import { insertMessageRow } from '../orchestrator/thread-message-store.js'
import { AgentMemoryStore } from '../memory/agent-memory-store.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import {
  managerWelcome,
  projectManagerIdentity,
  PROJECT_MANAGER_SCOPE
} from '../prompts/project-manager.js'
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

import { LATEST_COMPLETION_SQL, THREAD_WITH_ACTIVITY_SQL } from './thread-listing-sql.js'

export class ProjectRepository {
  constructor(
    private readonly db: DatabaseSync,
    private readonly paths: CowooPaths,
    private readonly memoryStore = new AgentMemoryStore(paths),
    private readonly engineSettingsStore?: EngineSettingsStore
  ) {}

  listProjects(archived = false): Project[] {
    const condition = archived ? 'IS NOT NULL' : 'IS NULL'
    const sql = `SELECT * FROM projects WHERE archived_at ${condition} ORDER BY updated_at DESC`
    const rows = this.db.prepare(sql).all() as unknown as ProjectRow[]
    return rows.map(rowToProject)
  }

  getProjectById(projectId: string): Project | null {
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
    engine: EngineKind = 'claude'
  ): CreateProjectResult {
    const now = Date.now()
    const id = randomUUID()
    const repos = inspectRepoPaths(input.repoPaths)
    assertWorkspaceModeRepos(input.defaultWorkspaceMode, repos)
    const hasContent = hasProjectContent(repos)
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
            avatar: { text: 'L', tone: randomInt(AVATAR_COLOR_KEYS.length) },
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
        return { project: { ...project, managerAgentId: manager.id }, manager, thread, hasContent }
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
    const sql = `${THREAD_WITH_ACTIVITY_SQL} WHERE project_id = ? ORDER BY pinned DESC, COALESCE(last_user_message_at, created_at) DESC, updated_at DESC`
    const rows = this.db.prepare(sql).all(projectId) as unknown as ThreadRow[]
    return rows.map(rowToThread)
  }

  touchThreadUserMessage(threadId: string, at: number = Date.now()): Thread | null {
    this.db.prepare('UPDATE threads SET last_user_message_at = ? WHERE id = ?').run(at, threadId)
    return this.getThreadById(threadId)
  }

  getThreadById(threadId: string): Thread | null {
    const row = this.db
      .prepare(`SELECT threads.*, ${LATEST_COMPLETION_SQL} FROM threads WHERE id = ?`)
      .get(threadId) as ThreadRow | undefined
    return row ? rowToThread(row) : null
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
      sourceMessageId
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
    const now = Date.now()
    const id = randomUUID()
    const project = this.getProjectById(input.projectId)
    const workspaceMode = input.workspaceMode ?? project?.defaultWorkspaceMode ?? 'local'
    const subpath = workspaceMode === 'local' ? input.localWorkspaceSubpath : undefined
    const title = input.title ?? 'New Thread'
    const source = input.title === undefined ? 'pending' : 'manual'
    const sql = `INSERT INTO threads (id, project_id, title, title_source, workspace_mode, local_workspace_subpath, worktrees_json, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, '[]', 'idle', ?, ?)`
    this.db
      .prepare(sql)
      .run(id, input.projectId, title, source, workspaceMode, subpath ?? null, now, now)
    return {
      id,
      projectId: input.projectId,
      title,
      workspaceMode,
      ...(subpath ? { localWorkspaceSubpath: subpath } : {}),
      worktrees: [],
      pinned: false,
      status: 'idle',
      archivedAt: null,
      createdAt: now,
      updatedAt: now
    }
  }
}
