import { createHash } from 'node:crypto'
import { formatThreadLink, parseThreadLink } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { isProjectManager } from '../../mcp/cowoo-mcp-caller.js'
import type { CowooMcpToolDefinition } from '../../mcp/cowoo-mcp-tool-catalog.js'
import type {
  CowooMcpCallerContext,
  CowooMcpToolResult
} from '../../mcp/cowoo-mcp-tool-executor.js'
import { getWooWorkReplacement, getWooWorkReportRequest } from '../woo-work-goals.js'
import { WOO_STORAGE_PROJECT_ID } from '../woo-identity.js'
import type { FollowUpPatrol } from './follow-up-patrol.js'

export const REPORT_TO_WOO = 'report_to_woo'

const ReportInput = z.strictObject({
  threadLink: z.string().max(512),
  facts: z.string().trim().min(1).max(2_000),
  impact: z.string().trim().min(1).max(1_000)
})

export const REPORT_TO_WOO_TOOL: CowooMcpToolDefinition = {
  name: REPORT_TO_WOO,
  description:
    'As project coordinator, privately tell Woo about a key decision change, cross-project dependency, blocker, at-risk commitment, or delivery in this project. Include facts, impact and the source thread link. Ordinary progress needs no report.',
  inputSchema: z.toJSONSchema(ReportInput)
}

const text = (value: string, isError = false): CowooMcpToolResult => ({
  isError,
  content: [{ type: 'text', text: value }]
})

export function activeReportThread(db: DatabaseSync, projectId: string, threadLink: string) {
  const link = parseThreadLink(threadLink)
  return Boolean(
    link &&
    link.projectId === projectId &&
    db
      .prepare(`
    SELECT 1 FROM threads t JOIN projects p ON p.id=t.project_id
    WHERE t.id=? AND t.project_id=? AND t.hidden=0 AND t.direct_agent_id IS NULL
      AND p.archived_at IS NULL AND t.archived_at IS NULL AND t.status <> 'archived'
      AND NOT EXISTS (SELECT 1 FROM connector_native_sessions n WHERE n.thread_id=t.id)
  `)
      .get(link.threadId, projectId)
  )
}

/** Only the current project's manager, speaking from a visible thread of that project, may report. */
export async function handleWooReport(
  db: DatabaseSync,
  patrol: Pick<FollowUpPatrol, 'report'>,
  caller: CowooMcpCallerContext,
  args: unknown
): Promise<CowooMcpToolResult> {
  if (caller.projectId === WOO_STORAGE_PROJECT_ID) return text('Woo cannot report to itself.', true)
  if (
    !isProjectManager(db, caller) ||
    !activeReportThread(db, caller.projectId, formatThreadLink(caller.projectId, caller.threadId))
  )
    return text('Only the project coordinator may report to Woo.', true)
  const input = ReportInput.safeParse(args)
  if (!input.success) return text('Provide threadLink, facts and impact.', true)
  const link = parseThreadLink(input.data.threadLink)
  if (!link || !activeReportThread(db, caller.projectId, input.data.threadLink)) {
    return text('The link must point to a task thread in your own project.', true)
  }
  const wooRequestId = getWooWorkReportRequest(db, caller.sourceMessageId)
  if (wooRequestId && getWooWorkReplacement(db, wooRequestId))
    return text('The Woo request for this report was superseded.', true)
  // Same report from the same turn or a retry collapses to one id.
  const id = createHash('sha256')
    .update(
      JSON.stringify([
        caller.projectId,
        link.threadId,
        input.data.facts.replace(/\s+/gu, ' '),
        input.data.impact.replace(/\s+/gu, ' '),
        ...(wooRequestId ? [wooRequestId] : [])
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
    ...(wooRequestId && { wooRequestId })
  })
  if (outcome === 'limit')
    return text('Too many open reports from this project; Woo will review them first.', true)
  return text(JSON.stringify({ status: outcome }))
}
