import { parseThreadLink } from '@cowoo/shared'
import type { DatabaseSync } from 'node:sqlite'
import { readWooThreadEvidence } from '../woo-work.js'
import { currentWorkEvidence } from '../woo-work-goals.js'
import { MAX_REPORTS_PER_REVIEW, type FollowUpReport } from './follow-up-state.js'

// A report may arrive after its task messages have passed the journal checkpoint.
export function reportEvidence(db: DatabaseSync, reports: readonly FollowUpReport[]) {
  const seen = new Set<string>()
  const sources = []
  for (const report of reports) {
    const ref = parseThreadLink(report.threadLink)
    if (!ref || ref.projectId !== report.projectId || seen.has(ref.threadId)) continue
    seen.add(ref.threadId)
    const thread = readWooThreadEvidence(db, {
      projectId: ref.projectId,
      threadId: ref.threadId,
      limit: 2
    })
    if (!thread || thread.archived) continue
    sources.push({
      projectId: thread.projectId,
      threadId: thread.threadId,
      link: thread.link,
      project: thread.projectName,
      status: thread.status,
      messages: thread.messages
        .filter((m) => currentWorkEvidence(db, m))
        .map((m) => ({
          ref: m.messageId,
          at: m.createdAt,
          sender: m.senderType,
          agentId: m.senderAgentId,
          truncated: m.text.length > 400,
          text: m.text.slice(0, 400)
        }))
    })
    if (sources.length === MAX_REPORTS_PER_REVIEW) break
  }
  return sources
}
