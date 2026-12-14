import type { DatabaseSync } from 'node:sqlite'
import { CHIEF_THREAD_ID } from '@cowoo/shared'

export function registerChiefReportSource(
  db: DatabaseSync,
  requestMessageId: string,
  threadId: string,
  agentId: string
): boolean {
  return Boolean(
    db
      .prepare(`INSERT OR IGNORE INTO chief_report_sources
    SELECT request.id, target.id, agent.id
    FROM messages request, threads target, projects project, agents agent
    WHERE request.id = ? AND request.thread_id = ? AND request.sender_type = 'user'
    AND target.id = ? AND target.hidden = 0 AND target.direct_agent_id IS NULL
    AND target.archived_at IS NULL
    AND project.id = target.project_id AND project.archived_at IS NULL
    AND agent.id = ? AND agent.archived_at IS NULL
    AND (agent.project_id = target.project_id OR EXISTS (
      SELECT 1 FROM project_global_agents membership
      WHERE membership.project_id = target.project_id AND membership.agent_id = agent.id
    ))
  `)
      .run(requestMessageId, CHIEF_THREAD_ID, threadId, agentId).changes
  )
}

export function revokeChiefReportSource(
  db: DatabaseSync,
  requestMessageId: string,
  threadId: string,
  agentId: string
): void {
  db.prepare(`DELETE FROM chief_report_sources
    WHERE request_message_id = ? AND source_thread_id = ? AND agent_id = ?`).run(
    requestMessageId,
    threadId,
    agentId
  )
}
