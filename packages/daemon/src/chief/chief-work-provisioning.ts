import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { access, lstat, mkdir, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import {
  formatThreadLink,
  type Agent,
  type CreateManagedAgentInput,
  type Project,
  type Thread
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { createManagedAgents } from '../agents/project-agent-store.js'
import type { AgentMemoryStore } from '../agents/agent-memory-store.js'
import type { ProjectRepository } from '../db/project-repository.js'
import { withTransaction } from '../db/row-mappers.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import { getChiefWorkReplacement } from './chief-work-goals.js'
import { blockChiefProjectCreation, updateChiefProjectFollowUp } from './chief-project-recovery.js'
import { chiefWorkOperation } from './chief-work-operation.js'

export interface ChiefWorkProvisioningDeps {
  readonly db: DatabaseSync
  readonly repository: ProjectRepository
  readonly paths: CowooPaths
  readonly memoryStore: AgentMemoryStore
  readonly getProjectDirectory: () => string
  readonly onProjectCreated: (project: Project) => void
  readonly onThreadCreated: (thread: Thread) => void
  readonly onAgentCreated: (agent: Agent) => void
}

function activeProject(deps: ChiefWorkProvisioningDeps, projectId: string) {
  const project = deps.repository.getProjectById(projectId)
  if (
    !project ||
    !deps.db.prepare('SELECT 1 FROM projects WHERE id = ? AND archived_at IS NULL').get(projectId)
  ) {
    throw new Error('Project is unavailable or archived.')
  }
  return project
}

export function createChiefWorkThread(
  deps: ChiefWorkProvisioningDeps,
  requestId: string,
  input: { projectId: string; title: string; operationKey: string }
) {
  const { operationKey, ...detail } = input
  const op = chiefWorkOperation<{ threadId: string }>(
    deps.db,
    requestId,
    'thread',
    operationKey,
    detail
  )
  activeProject(deps, input.projectId)
  const previous = op.find()?.result
  const thread = previous
    ? deps.repository.getThreadById(previous.threadId)
    : withTransaction(deps.db, () => {
        const created = deps.repository.createThread(detail)
        op.record({ threadId: created.id })
        return created
      })
  if (!thread) throw new Error('The thread created for this request was deleted.')
  if (!previous) deps.onThreadCreated(thread)
  return {
    threadId: thread.id,
    projectId: thread.projectId,
    title: thread.title,
    link: formatThreadLink(thread.projectId, thread.id),
    reused: Boolean(previous)
  }
}

export async function createChiefWorkProject(
  deps: ChiefWorkProvisioningDeps,
  context: { requestId: string; isActive: () => boolean },
  input: { name: string; operationKey: string; resumeRequestId?: string }
) {
  const { name, operationKey, resumeRequestId } = input
  const requestId = resumeRequestId ?? context.requestId
  const attempt = { requestId, operationKey, name }
  const requireActive = () => {
    if (!context.isActive() || getChiefWorkReplacement(deps.db, requestId))
      throw new Error('The project creation request is no longer active.')
  }
  requireActive()
  const op = chiefWorkOperation<{ projectId: string; managerId: string }>(
    deps.db,
    requestId,
    'project',
    operationKey,
    { name }
  )
  let operation = op.find()
  if (!operation && resumeRequestId)
    throw new Error('The project creation to resume was not found.')
  const wasReserved = operation !== null
  operation ??= op.reserveDirectory(null)

  const receipt = async (project: Project, directory: string, reused: boolean) => {
    const followUpCleared =
      !wasReserved || (await updateChiefProjectFollowUp(deps.paths, attempt, false))
    return {
      projectId: project.id,
      name: project.name,
      managerId: project.managerAgentId,
      directory,
      reused,
      followUpCleared
    }
  }
  if (operation.result) {
    return receipt(activeProject(deps, operation.result.projectId), operation.directory!, true)
  }

  const root = deps.getProjectDirectory()
  if (!isAbsolute(root)) throw new Error('The default project directory must be absolute.')
  let path = root
  let created
  try {
    await mkdir(root, { recursive: true })
    const parent = await realpath(root)
    requireActive()
    operation = op.find()!
    if (operation.result) {
      return receipt(activeProject(deps, operation.result.projectId), operation.directory!, true)
    }
    if (!operation.directory || dirname(operation.directory) !== parent) {
      const basename =
        name
          .replaceAll(/[^\p{L}\p{N}]+/gu, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 32) || 'project'
      operation = op.setDirectory(join(parent, `${basename}-${randomUUID()}`))
    }
    path = operation.directory!
    await mkdir(path, { recursive: true })
    if (!(await lstat(path)).isDirectory() || (await realpath(path)) !== path) {
      throw Object.assign(new Error('The reserved project directory is no longer available.'), {
        code: 'ENOTDIR'
      })
    }
    await access(path, constants.W_OK | constants.X_OK)
    requireActive()
    operation = op.find()!
    if (operation.result) {
      return receipt(activeProject(deps, operation.result.projectId), operation.directory!, true)
    }
    if (path !== operation.directory || root !== deps.getProjectDirectory())
      throw new Error(
        'The default project directory changed. Resume this operation using the new setting.'
      )
    created = deps.repository.createProjectWithManager(
      { name, repoPaths: [path], defaultWorkspaceMode: 'local' },
      undefined,
      undefined,
      ({ project, manager }) => op.record({ projectId: project.id, managerId: manager.id })
    )
  } catch (error) {
    const failedPath = (error as NodeJS.ErrnoException).path ?? path
    return blockChiefProjectCreation(deps.paths, attempt, failedPath, error)
  }
  deps.onProjectCreated(created.project)
  deps.onAgentCreated(created.manager)
  deps.onThreadCreated(created.thread)
  return receipt(created.project, path, false)
}

export function ensureChiefWorkTeam(
  deps: ChiefWorkProvisioningDeps,
  requestId: string,
  input: { projectId: string; roles: CreateManagedAgentInput[]; operationKey: string }
) {
  const { operationKey, projectId, roles } = input
  const op = chiefWorkOperation<{ agentId: string; created: boolean }[]>(
    deps.db,
    requestId,
    'team',
    operationKey,
    { projectId, roles }
  )
  const project = activeProject(deps, projectId)
  const roster = deps.repository.listProjectAgents(projectId)
  const previous = op.find()?.result
  if (previous) {
    return previous.map(({ agentId }) => {
      const agent = roster.find(({ id }) => id === agentId)
      if (!agent) throw new Error('A role selected for this request is no longer available.')
      return { agentId, name: agent.name, created: false }
    })
  }

  const byName = new Map(roster.map((agent) => [agent.name.toLowerCase(), agent]))
  const roleNames = roles.map(({ name }) => name.toLowerCase())
  if (new Set(roleNames).size !== roles.length) throw new Error('Role names must be distinct.')
  const missing = roles.filter(({ name }) => !byName.has(name.toLowerCase()))
  const manager = roster.find(({ id }) => id === project.managerAgentId)
  const record = (created: readonly Agent[]) => {
    for (const agent of created) byName.set(agent.name.toLowerCase(), agent)
    const createdIds = new Set(created.map(({ id }) => id))
    return op.record(
      roleNames.map((name) => {
        const { id } = byName.get(name)!
        return { agentId: id, created: createdIds.has(id) }
      })
    )
  }

  let created: Agent[] = []
  if (missing.length) {
    if (!manager) throw new Error('Assign an active project manager before creating roles.')
    created = createManagedAgents(
      deps.db,
      deps.paths,
      deps.memoryStore,
      projectId,
      manager,
      missing,
      record
    )
    for (const agent of created) deps.onAgentCreated(agent)
  } else {
    record([])
  }

  const createdIds = new Set(created.map(({ id }) => id))
  return roleNames.map((name) => {
    const agent = byName.get(name)!
    return { agentId: agent.id, name: agent.name, created: createdIds.has(agent.id) }
  })
}
