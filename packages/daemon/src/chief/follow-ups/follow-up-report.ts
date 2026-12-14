import { createHash } from 'node:crypto'
import { parseThreadLink } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { isProjectManager } from '../../mcp/cowoo-mcp-caller.js'
import type { CowooMcpToolDefinition } from '../../mcp/cowoo-mcp-tool-catalog.js'
import type {
  CowooMcpCallerContext,
  CowooMcpToolResult
} from '../../mcp/cowoo-mcp-tool-executor.js'
import { getChiefWorkReplacement, getChiefWorkReportRequest } from '../chief-work-goals.js'
import { CHIEF_STORAGE_PROJECT_ID } from '../chief-identity.js'
import type { FollowUpPatrol } from './follow-up-patrol.js'

export const REPORT_TO_CHIEF = 'report_to_chief'

const ReportInput = z.strictObject({
  threadLink: z.string().max(512),
  facts: z.string().trim().min(1).max(2_000),
  impact: z.string().trim().min(1).max(1_000)
})

export const REPORT_TO_CHIEF_TOOL: CowooMcpToolDefinition = {
  name: REPORT_TO_CHIEF,
  description:
    'As project coordinator, privately tell Chief about a key decision change, cross-project dependency, blocker, at-risk commitment, or delivery in this project. Include facts, impact and the source thread link. Ordinary progress needs no report.',
  inputSchema: z.toJSONSchema(ReportInput)
}

const text = (value: string, isError = false): CowooMcpToolResult => ({
  isError,
  content: [{ type: 'text', text: value }]
})

/** Only the current project's manager, speaking from a visible thread of that project, may report. */
export async function handleChiefReport(
  db: DatabaseSync,
  patrol: Pick<FollowUpPatrol, 'report'>,
  caller: CowooMcpCallerContext,
  args: unknown
): Promise<CowooMcpToolResult> {
  if (caller.projectId === CHIEF_STORAGE_PROJECT_ID)
    return text('Chief cannot report to itself.', true)
  if (!isProjectManager(db, caller))
    return text('Only the project coordinator may report to Chief.', true)
  const input = ReportInput.safeParse(args)
  if (!input.success) return text('Provide threadLink, facts and impact.', true)
  const link = parseThreadLink(input.data.threadLink)
  const thread =
    link &&
    db
      .prepare(
        'SELECT 1 FROM threads WHERE id = ? AND project_id = ? AND hidden = 0 AND direct_agent_id IS NULL'
      )
      .get(link.threadId, caller.projectId)
  if (!link || link.projectId !== caller.projectId || !thread) {
    return text('The link must point to a task thread in your own project.', true)
  }
  const chiefRequestId = getChiefWorkReportRequest(db, caller.sourceMessageId)
  if (chiefRequestId && getChiefWorkReplacement(db, chiefRequestId))
    return text('The Chief request for this report was superseded.', true)
  // Same report from the same turn or a retry collapses to one id.
  const id = createHash('sha256')
    .update(
      JSON.stringify([
        caller.projectId,
        link.threadId,
        input.data.facts,
        input.data.impact,
        ...(chiefRequestId ? [chiefRequestId] : [])
      ])
    )
    .digest('hex')
    .slice(0, 32)
  const outcome = await patrol.report({
    id,
    projectId: caller.projectId,
    threadLink: input.data.threadLink,
    facts: input.data.facts,
    impact: input.data.impact,
    ...(chiefRequestId && { chiefRequestId })
  })
  if (outcome === 'limit')
    return text('Too many open reports from this project; Chief will review them first.', true)
  return text(JSON.stringify({ status: outcome }))
}
