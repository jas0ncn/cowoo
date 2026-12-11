import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import type { DaemonLogWriter } from '../server/daemon-log.js'
import type { AgentGrowthStore } from './agent-growth-store.js'
import {
  collectArchiveCandidateAgents,
  hasAttributedGitEdits,
  loadThreadDistillationDelta
} from './distillation-prompt.js'

const SUBSTANTIVE_ARCHIVE_TURN_THRESHOLD = 2

interface ArchiveSignalDeps {
  readonly db: DatabaseSync
  readonly repository: ProjectRepository
  readonly growthStore: AgentGrowthStore
  readonly log?: DaemonLogWriter
}

/**
 * Records a `thread_archive` signal for each agent that did substantive, not-yet-distilled work in
 * an archived thread (>= 2 completed turns or attributed Git edits).
 */
export function recordArchiveSignals(
  deps: ArchiveSignalDeps,
  threadId: string,
  record: (input: { threadId: string; agentId: string }) => void
): void {
  const thread = deps.repository.getThreadById(threadId)
  if (!thread || thread.directAgentId) return

  const states = deps.growthStore.listDistillationStatesForThread(threadId)
  const stateByAgent = new Map(states.map((s) => [s.agentId, s]))
  const ignore = (agentId: string, reason: 'archive_trivial' | 'archive_already_pending') =>
    deps.log?.({ event: 'growth_signal_ignored', threadId, agentId, reason })

  for (const agentId of collectArchiveCandidateAgents(deps.db, threadId, states)) {
    const state = stateByAgent.get(agentId)
    if ((state?.pendingSignalCount ?? 0) > 0) {
      ignore(agentId, 'archive_already_pending')
      continue
    }
    const watermark = state?.lastDistilledMessageId ?? null
    const delta = loadThreadDistillationDelta(
      deps.db,
      deps.repository,
      threadId,
      agentId,
      watermark
    )
    if (delta.completedTurnCount === 0) continue
    const substantive =
      delta.completedTurnCount >= SUBSTANTIVE_ARCHIVE_TURN_THRESHOLD ||
      hasAttributedGitEdits(deps.db, threadId, agentId, watermark)
    if (!substantive) {
      ignore(agentId, 'archive_trivial')
      continue
    }
    record({ threadId, agentId })
  }
}
