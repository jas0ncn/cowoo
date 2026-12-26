import {
  formatThreadLink,
  WOO_AGENT_ID,
  type WooWorkOverview,
  type WooAgentMatch
} from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { WOO_STORAGE_PROJECT_ID } from './woo-identity.js'
import { activeWork, workThreads } from './woo-work.js'

export function overviewWooWork(
  db: DatabaseSync,
  input: WooWorkOverview,
  threadId: string | null = null
) {
  const { projectId, status, since, limit, offset } = input
  const params = {
    storage: WOO_STORAGE_PROJECT_ID,
    projectId: projectId ?? null,
    threadId,
    status: status ?? null,
    since: since ?? 0
  }
  const filter = `${workThreads} AND ${activeWork} AND t.direct_agent_id IS NULL
    AND ($projectId IS NULL OR p.id = $projectId) AND ($status IS NULL OR t.status = $status)
    AND ($threadId IS NULL OR t.id = $threadId) AND t.updated_at >= $since`
  const totals = db
    .prepare(`SELECT count(*) AS threads, count(DISTINCT p.id) AS projects,
    count(*) FILTER (WHERE t.status='running') AS running,
    count(*) FILTER (WHERE t.status='paused_guard') AS pausedGuard,
    count(*) FILTER (WHERE t.status='idle') AS idle ${filter}`)
    .get(params)
  const rows = db
    .prepare(`SELECT p.id AS projectId, p.name AS projectName, t.id AS threadId,
    t.title, t.status, t.updated_at AS updatedAt, p.manager_agent_id AS managerAgentId
    ${filter} ORDER BY t.updated_at DESC, t.id LIMIT $limit OFFSET $offset`)
    .all({ ...params, limit: limit + 1, offset })
  const threads = rows.slice(0, limit).map((row) => ({
    ...row,
    projectId: String(row.projectId),
    threadId: String(row.threadId),
    link: formatThreadLink(String(row.projectId), String(row.threadId))
  }))
  return { totals, threads, nextOffset: rows.length > limit ? offset + limit : null }
}

export function matchWooAgents(db: DatabaseSync, input: WooAgentMatch) {
  const { projectId, query, limit, offset } = input
  const terms = [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))]
  const rows = db
    .prepare(`WITH membership AS (
    SELECT project_id, id AS agent_id FROM agents WHERE project_id IS NOT NULL
    UNION SELECT project_id, agent_id FROM project_global_agents
  ), candidates AS (
    SELECT p.id AS projectId, p.name AS projectName, a.id AS agentId, a.name, a.scope_summary AS scopeSummary,
      a.engine, a.id IS p.manager_agent_id AS manager,
      (SELECT json_group_array(value) FROM json_each($terms)
        WHERE instr(lower(a.name),value)>0 OR instr(lower(a.scope_summary),value)>0) AS matches
    FROM membership m JOIN projects p ON p.id=m.project_id JOIN agents a ON a.id=m.agent_id
    WHERE p.id<>$storage AND a.id<>$woo AND p.archived_at IS NULL AND a.archived_at IS NULL
      AND ($projectId IS NULL OR p.id=$projectId)
  )
  SELECT * FROM candidates WHERE $terms='[]' OR json_array_length(matches)>0
    ORDER BY lower(name)=lower($query) DESC, json_array_length(matches) DESC,
      projectName, projectId, name, agentId LIMIT $limit OFFSET $offset`)
    .all({
      storage: WOO_STORAGE_PROJECT_ID,
      woo: WOO_AGENT_ID,
      terms: JSON.stringify(terms),
      projectId: projectId ?? null,
      query,
      limit: limit + 1,
      offset
    })
  const agents = rows.slice(0, limit).map(({ matches, manager, ...row }) => ({
    ...row,
    manager: Boolean(manager),
    matchedTerms: JSON.parse(String(matches)) as string[]
  }))
  return { agents, nextOffset: rows.length > limit ? offset + limit : null }
}
