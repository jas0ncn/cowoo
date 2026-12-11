/**
 * Structured daemon-log events for the compounding pipeline: signal -> sweep -> job -> apply.
 * Ids and counts only; never log memory content or user text.
 */
export type GrowthLogEvent =
  | {
      event: 'growth_signal_recorded'
      threadId: string
      agentId: string
      reason: string
      pendingSignalCount: number
    }
  | {
      event: 'growth_signal_ignored'
      threadId: string
      agentId: string
      reason: 'no_correction_cue' | 'first_turn' | 'archive_trivial' | 'archive_already_pending'
      hasDiffRefs?: boolean
    }
  | {
      event: 'growth_sweep'
      dueAgents: number
      dueThreads: number
      enqueuedJobs: number
      skippedBusy: number
    }
  | {
      event: 'growth_job_started'
      agentId: string
      threadIds: readonly string[]
      triggerSource: string
      engine: string
      model?: string | null
      targetSource: string
    }
  | {
      event: 'growth_job_finished'
      agentId: string
      threadIds: readonly string[]
      triggerSource: string
      status: 'distilled' | 'no_change' | 'skipped' | 'error' | 'cancelled'
      elapsedMs: number
      sessionId?: string
      eventId?: string
      changedAssets?: readonly string[]
      operations?: number
      code?: string
    }
  | { event: 'growth_job_fallback'; agentId: string; fromModel?: string | null; code?: string }
  | {
      event: 'growth_hot_path_write'
      agentId: string
      threadId: string
      turnId: string
      asset: string
      eventId: string
      merged: boolean
    }
