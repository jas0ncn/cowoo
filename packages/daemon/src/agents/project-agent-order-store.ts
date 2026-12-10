import type { Agent } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { rowToAgent, withTransaction, type AgentRow } from '../db/row-mappers.js'

export type ReorderProjectAgentsResult =
  | { readonly agents: Agent[]; readonly agentIds: string[] }
  | { readonly error: 'not_found' | 'invalid_agent' }

export function selectProjectAgents(
  db: DatabaseSync,
  projectId: string,
  includeArchived = false
): Agent[] {
  const rows = db
    .prepare(
      `SELECT a.* FROM agents a
       LEFT JOIN project_agent_orders o
         ON o.project_id = ? AND o.agent_id = a.id
       WHERE (a.project_id = ? OR a.id IN (SELECT agent_id FROM project_global_agents WHERE project_id = ?))
         AND (? OR a.archived_at IS NULL)
       ORDER BY
         CASE WHEN a.archived_at IS NULL THEN 0 ELSE 1 END,
         CASE WHEN o.position IS NULL THEN 1 ELSE 0 END,
         o.position ASC,
         CASE a.scope WHEN 'builtin' THEN 0 WHEN 'project' THEN 1 ELSE 2 END,
         a.name ASC,
         a.id ASC`
    )
    .all(projectId, projectId, projectId, Number(includeArchived)) as unknown as AgentRow[]
  return rows.map(rowToAgent)
}

export function appendProjectAgentOrderIfCustomized(
  db: DatabaseSync,
  projectId: string,
  agentIds: readonly string[]
): void {
  if (agentIds.length === 0) return
  const row = db
    .prepare('SELECT MAX(position) AS max_pos FROM project_agent_orders WHERE project_id = ?')
    .get(projectId) as { max_pos: number | null } | undefined
  if (row?.max_pos == null) return

  let nextPos = Number(row.max_pos) + 1
  const now = Date.now()
  const upsert = db.prepare(
    `INSERT INTO project_agent_orders (project_id, agent_id, position, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(project_id, agent_id) DO UPDATE SET
       position = excluded.position,
       updated_at = excluded.updated_at`
  )
  for (const agentId of agentIds) {
    upsert.run(projectId, agentId, nextPos, now)
    nextPos += 1
  }
}

export function removeAgentFromProjectOrders(db: DatabaseSync, agentId: string): void {
  db.prepare('DELETE FROM project_agent_orders WHERE agent_id = ?').run(agentId)
}

export function listAffectedProjectIdsForAgent(
  db: DatabaseSync,
  agent: Pick<Agent, 'id' | 'projectId' | 'scope'>
): string[] {
  if (agent.scope !== 'global' && agent.projectId) return [agent.projectId]
  const rows = db
    .prepare(
      'SELECT project_id FROM project_global_agents WHERE agent_id = ? ORDER BY project_id ASC'
    )
    .all(agent.id) as Array<{ project_id: string }>
  return rows.map((row) => row.project_id)
}

export function appendRestoredAgentToCustomizedProjects(
  db: DatabaseSync,
  agent: Pick<Agent, 'id' | 'projectId' | 'scope'>
): void {
  for (const projectId of listAffectedProjectIdsForAgent(db, agent)) {
    appendProjectAgentOrderIfCustomized(db, projectId, [agent.id])
  }
}

export function reorderProjectAgents(
  db: DatabaseSync,
  projectId: string,
  requestedAgentIds: readonly string[]
): ReorderProjectAgentsResult {
  return withTransaction(db, () => {
    if (!db.prepare('SELECT 1 FROM projects WHERE id = ?').get(projectId)) {
      return { error: 'not_found' }
    }
    const allMembers = selectProjectAgents(db, projectId, true)
    const allMemberIds = new Set(allMembers.map((agent) => agent.id))
    for (const id of requestedAgentIds) {
      if (!allMemberIds.has(id)) return { error: 'invalid_agent' }
    }

    const activeMembers = allMembers.filter((agent) => agent.archivedAt == null)
    const activeMemberIds = new Set(activeMembers.map((agent) => agent.id))
    const normalizedIds: string[] = []
    const seen = new Set<string>()
    for (const id of requestedAgentIds) {
      if (activeMemberIds.has(id) && !seen.has(id)) {
        seen.add(id)
        normalizedIds.push(id)
      }
    }
    for (const agent of activeMembers) {
      if (!seen.has(agent.id)) {
        seen.add(agent.id)
        normalizedIds.push(agent.id)
      }
    }

    db.prepare('DELETE FROM project_agent_orders WHERE project_id = ?').run(projectId)
    const now = Date.now()
    const insert = db.prepare(
      'INSERT INTO project_agent_orders (project_id, agent_id, position, updated_at) VALUES (?, ?, ?, ?)'
    )
    for (let position = 0; position < normalizedIds.length; position += 1) {
      insert.run(projectId, normalizedIds[position]!, position, now)
    }

    return {
      agents: selectProjectAgents(db, projectId, true),
      agentIds: normalizedIds
    }
  })
}
