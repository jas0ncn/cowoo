import type { DatabaseSync } from 'node:sqlite'
import type { Agent } from '@cowoo/shared'
import {
  appendRestoredAgentToCustomizedProjects,
  removeAgentFromProjectOrders
} from './project-agent-order-store.js'
import { rowToAgent, withTransaction, type AgentRow } from '../db/row-mappers.js'

export function listArchivedAgents(db: DatabaseSync): Agent[] {
  const rows = db
    .prepare('SELECT * FROM agents WHERE archived_at IS NOT NULL ORDER BY name COLLATE NOCASE, id')
    .all() as unknown as AgentRow[]
  return rows.map(rowToAgent)
}

export function setAgentArchived(
  db: DatabaseSync,
  getAgent: (id: string) => Agent | null,
  agentId: string,
  archived: boolean
): { agent: Agent } | { error: 'not_found' | 'builtin' | 'manager' | 'busy' } {
  return withTransaction(db, () => {
    const agent = getAgent(agentId)
    if (!agent) return { error: 'not_found' }
    if (archived && db.prepare('SELECT 1 FROM projects WHERE manager_agent_id = ?').get(agentId))
      return { error: 'manager' }
    if (agent.scope === 'builtin') return { error: 'builtin' }
    if ((agent.archivedAt != null) === archived) return { agent }

    if (archived) {
      const active = db
        .prepare(
          `SELECT 1 FROM messages m JOIN threads t ON t.id = m.thread_id
           WHERE m.sender_agent_id = ? AND m.status = 'streaming' AND t.hidden = 0 LIMIT 1`
        )
        .get(agentId)
      const handoff = db
        .prepare(
          "SELECT 1 FROM handoff_events WHERE (from_agent_id = ? OR to_agent_id = ?) AND status IN ('queued', 'pending_confirm') LIMIT 1"
        )
        .get(agentId, agentId)
      if (active || handoff) return { error: 'busy' }
    }

    const now = Date.now()
    const archivedAt = archived ? now : null
    db.prepare('UPDATE agents SET archived_at = ?, updated_at = ? WHERE id = ?').run(
      archivedAt,
      now,
      agentId
    )
    if (archived) {
      removeAgentFromProjectOrders(db, agentId)
    } else {
      appendRestoredAgentToCustomizedProjects(db, agent)
    }
    return { agent: { ...agent, archivedAt, updatedAt: now } }
  })
}
