import {
  normalizeAgentNameKey,
  agentPermissionModes,
  WOO_AGENT_ID,
  type Agent,
  type CreateManagedAgentInput,
  type UpdateAgentInput,
  type CreateAgentInput
} from '@cowoo/shared'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { agentEngine, validateTurnReasoning } from '@cowoo/agent-engine'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import type { AgentMemoryStore } from './agent-memory-store.js'
import { projectAgentsDir, type CowooPaths } from '../paths/cowoo-paths.js'
import {
  appendProjectAgentOrderIfCustomized,
  selectProjectAgents
} from './project-agent-order-store.js'
import { withTransaction, rowToAgent, type AgentRow } from '../db/row-mappers.js'

export function listAllAgents(db: DatabaseSync, includeArchived: boolean): Agent[] {
  const filter = includeArchived ? '' : 'AND archived_at IS NULL'
  const rows = db
    .prepare(`SELECT * FROM agents WHERE id != ? ${filter}
        ORDER BY CASE WHEN scope = 'global' THEN 0 ELSE 1 END, created_at, id`)
    .all(WOO_AGENT_ID) as unknown as AgentRow[]
  return rows.map(rowToAgent)
}

export function listProjectAgents(
  db: DatabaseSync,
  projectId: string,
  includeArchived = false
): Agent[] {
  return selectProjectAgents(db, projectId, includeArchived)
}

export function createManagedAgents(
  db: DatabaseSync,
  paths: CowooPaths,
  memoryStore: AgentMemoryStore,
  projectId: string,
  manager: Agent,
  definitions: readonly CreateManagedAgentInput[],
  onCreated?: (agents: readonly Agent[]) => void
): Agent[] {
  const agents: Agent[] = []
  try {
    return withTransaction(db, () => {
      for (const definition of definitions) {
        requireUniqueName(db, projectId, definition.name)
        const agent = insertAgent(
          db,
          {
            scope: 'project',
            projectId,
            name: definition.name,
            engine: definition.engine ?? manager.engine,
            model: definition.model,
            config: {}
          },
          definition.scope_summary
        )
        agents.push(agent)
        memoryStore.initializeIdentity(agent, definition.identity_md)
      }
      onCreated?.(agents)
      return agents
    })
  } catch (error) {
    for (const agent of agents)
      rmSync(join(projectAgentsDir(paths, projectId), agent.id), { recursive: true, force: true })
    throw error
  }
}

export class AgentNameConflictError extends Error {}
export function requireUniqueName(
  db: DatabaseSync,
  projectId: string,
  name: string,
  exceptId?: string
) {
  const key = normalizeAgentNameKey(name)
  if (
    listProjectAgents(db, projectId, true).some(
      (agent) => agent.id !== exceptId && normalizeAgentNameKey(agent.name) === key
    )
  ) {
    throw new AgentNameConflictError(`An agent named "${name}" already exists in this project.`)
  }
}

export function insertAgent(
  db: DatabaseSync,
  input: Omit<CreateAgentInput, 'scope'> & { scope: Agent['scope'] },
  scopeSummary = '',
  engineSettingsStore?: EngineSettingsStore
): Agent {
  if (input.reasoning) {
    validateTurnReasoning(
      input.engine,
      input.model ?? engineSettingsStore?.get(input.engine).defaultModel ?? null,
      input.reasoning
    )
  }
  const now = Date.now()
  const id = randomUUID()
  const config = { ...input.config, ...(input.avatar ? { avatar: input.avatar } : {}) }
  const transport = agentEngine(input.engine).transport
  const projectId = input.scope === 'global' ? null : input.projectId
  if (input.scope !== 'global' && !projectId) {
    throw new Error('Project-scoped agent requires projectId')
  }

  db.prepare(
    `INSERT INTO agents (id, scope, project_id, name, scope_summary, engine, transport, model, reasoning_json, config_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.scope,
    projectId,
    input.name,
    scopeSummary,
    input.engine,
    transport,
    input.model,
    input.reasoning ? JSON.stringify(input.reasoning) : null,
    JSON.stringify(config),
    now,
    now
  )

  if (projectId && input.scope !== 'global') {
    appendProjectAgentOrderIfCustomized(db, projectId, [id])
  }

  return {
    id,
    scope: input.scope,
    projectId,
    name: input.name,
    scopeSummary,
    engine: input.engine,
    transport,
    model: input.model,
    reasoning: input.reasoning ?? null,
    config,
    createdAt: now,
    updatedAt: now,
    archivedAt: null
  }
}

export function updateStoredAgentConfig(
  db: DatabaseSync,
  existing: Agent,
  patch: UpdateAgentInput,
  engineSettingsStore?: EngineSettingsStore
): void {
  if (existing.projectId && patch.name && patch.name !== existing.name)
    requireUniqueName(db, existing.projectId, patch.name, existing.id)
  const nextEngine = patch.engine ?? existing.engine
  const mode =
    patch.permissionMode === undefined
      ? nextEngine === existing.engine
        ? existing.permissionMode
        : null
      : patch.permissionMode
  if (mode && !agentPermissionModes(nextEngine).includes(mode))
    throw new Error(`Unsupported permission mode for ${nextEngine}: ${mode}`)
  const nextTransport = agentEngine(nextEngine).transport
  const nextModel = patch.model === undefined ? existing.model : patch.model
  const nextReasoning =
    patch.reasoning === undefined && nextEngine === existing.engine && nextModel === existing.model
      ? existing.reasoning
      : patch.reasoning
  if (patch.reasoning) {
    validateTurnReasoning(
      nextEngine,
      nextModel ?? engineSettingsStore?.get(nextEngine).defaultModel ?? null,
      patch.reasoning
    )
  }
  const nextConfig =
    patch.avatar === undefined ? existing.config : { ...existing.config, avatar: patch.avatar }
  db.prepare(
    'UPDATE agents SET name = ?, config_json = ?, permission_mode = ?, engine = ?, transport = ?, model = ?, reasoning_json = ?, updated_at = ? WHERE id = ?'
  ).run(
    patch.name ?? existing.name,
    JSON.stringify(nextConfig),
    mode ?? null,
    nextEngine,
    nextTransport,
    nextModel,
    nextReasoning ? JSON.stringify(nextReasoning) : null,
    Date.now(),
    existing.id
  )
}
