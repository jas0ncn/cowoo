import type { DatabaseSync } from 'node:sqlite'
import {
  createEngineAdapters,
  type AgentEngineAdapter,
  type EngineNodeExecutableResolver
} from '@cowoo/agent-engine'
import {
  type AgentGrowthTriggerSource,
  type DaemonWsEvent,
  type DiffQuoteReference,
  type DistillThreadInput,
  type DistillThreadResult,
  type DistillationRunResult,
  type EngineKind,
  type EngineModelCatalog,
  type EngineQuotaSnapshot,
  type Message,
  type TransportKind
} from '@cowoo/shared'
import type { ProjectRepository } from '../db/project-repository.js'
import type { EngineQuotaService } from '../engine-quota/engine-quota-service.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { DaemonLogWriter } from '../server/daemon-log.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import type { GrowthSettingsStore } from '../settings/growth-settings-store.js'
import type { AgentGrowthStore } from './agent-growth-store.js'
import type { AgentMemoryStore } from './agent-memory-store.js'
import type { AgentSkillStore } from './agent-skill-store.js'
import { runDistillationJob, type DistillationJobInput } from './distillation-job-runner.js'
import { listCompletedAgentIdsInThread } from './distillation-prompt.js'
import type { ProjectDomainMapStore } from './project-domain-map-store.js'
import { detectChatCorrectionSignal } from './chat-correction-signal.js'
import { recordArchiveSignals } from './archive-distillation-signal.js'

export { detectChatCorrectionSignal }

const DEFAULT_SWEEP_INTERVAL_MS = 2 * 60_000
const RETENTION_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000
// Automatic distillation is a per-agent batch: signals accumulate across threads and are distilled
// together once the oldest one is this old, and at most once per agent per window.
export const AUTO_DISTILL_INTERVAL_MS = 6 * 60 * 60 * 1000

export interface RecordTurnSignalsInput {
  readonly threadId: string
  readonly agentId: string
  readonly status: Message['status']
  readonly diffRefs?: readonly DiffQuoteReference[]
  readonly userMessageText?: string
  readonly hasPriorAgentTurn?: boolean
  readonly activityAt?: number
}

export interface DistillationCoordinatorDeps {
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly repository: ProjectRepository
  readonly memoryStore: AgentMemoryStore
  readonly domainMapStore: ProjectDomainMapStore
  readonly skillStore: AgentSkillStore
  readonly growthStore: AgentGrowthStore
  readonly growthSettingsStore: GrowthSettingsStore
  readonly engineSettingsStore?: EngineSettingsStore
  readonly engineQuotaService?: EngineQuotaService
  readonly acquireEngineUse?: (engine: EngineKind) => () => void
  readonly resolveNodeExecutable?: EngineNodeExecutableResolver
  readonly hasActiveTurnsInThread?: (threadId: string) => boolean
  readonly onDomainMapUpdated?: (projectId: string) => void
  readonly adapters?: Record<TransportKind, AgentEngineAdapter>
  readonly loadCatalogs?: () => Promise<Partial<Record<EngineKind, EngineModelCatalog>>>
  readonly getQuotas?: () => readonly EngineQuotaSnapshot[]
  readonly sweepIntervalMs?: number
  readonly now?: () => number
  readonly log?: DaemonLogWriter
  readonly broadcast: (event: DaemonWsEvent) => void
}

interface QueuedDistillationJob extends DistillationJobInput {
  readonly key: string
  readonly waiters: Array<{
    resolve: (result: DistillationRunResult) => void
    reject: (error: unknown) => void
  }>
}

export class DistillationCoordinator {
  private readonly adapters: Record<TransportKind, AgentEngineAdapter>
  private readonly now: () => number
  private readonly sweepIntervalMs: number
  private readonly queue: QueuedDistillationJob[] = []
  private activeJob: {
    readonly key: string
    readonly agentId: string
    readonly controller: AbortController
    readonly promise: Promise<void>
  } | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private lastPrunedAt: number | null = null
  private stopped = false

  constructor(private readonly deps: DistillationCoordinatorDeps) {
    this.adapters =
      deps.adapters ??
      createEngineAdapters({ log: deps.log, resolveNodeExecutable: deps.resolveNodeExecutable })
    this.now = deps.now ?? Date.now
    this.sweepIntervalMs = deps.sweepIntervalMs ?? DEFAULT_SWEEP_INTERVAL_MS
  }

  start(): void {
    if (this.timer) return
    this.stopped = false
    this.timer = setInterval(() => {
      void this.sweepDueIdleDistillations().catch((error: unknown) => {
        this.deps.log?.({
          event: 'distillation_sweep_failed',
          error: error instanceof Error ? error.message : String(error)
        })
      })
    }, this.sweepIntervalMs)
    this.timer.unref?.()
  }

  async stop(): Promise<void> {
    this.stopped = true
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    while (this.queue.length > 0) {
      const item = this.queue.shift()!
      for (const waiter of item.waiters) {
        waiter.resolve(this.cancelledResult(item))
      }
    }
    if (this.activeJob) {
      this.activeJob.controller.abort(new Error('Daemon shutting down'))
      await Promise.allSettled([this.activeJob.promise])
    }
  }

  touchThreadActivity(threadId: string, activityAt = this.now()): void {
    this.deps.growthStore.touchThreadActivity(threadId, undefined, activityAt)
  }

  recordTurnSignals(input: RecordTurnSignalsInput): void {
    const activityAt = input.activityAt ?? this.now()
    this.deps.growthStore.touchThreadActivity(input.threadId, undefined, activityAt)
    if (input.status !== 'done') return

    if (!input.userMessageText) return
    const hasDiffRefs = (input.diffRefs?.length ?? 0) > 0
    // Quoting a diff alone (questions, "commit this") is not a correction; require a correction cue.
    const ignored =
      input.hasPriorAgentTurn === false
        ? 'first_turn'
        : detectChatCorrectionSignal(input.userMessageText)
          ? null
          : 'no_correction_cue'
    if (ignored) {
      // Plain follow-ups are the common case; only log diff quotes that were ignored.
      if (hasDiffRefs) {
        this.deps.log?.({
          event: 'growth_signal_ignored',
          threadId: input.threadId,
          agentId: input.agentId,
          reason: ignored,
          hasDiffRefs
        })
      }
      return
    }
    this.recordSignal(
      input.threadId,
      input.agentId,
      hasDiffRefs ? 'diff_correction' : 'chat_correction',
      activityAt
    )
  }

  private recordSignal(threadId: string, agentId: string, reason: string, activityAt: number) {
    const state = this.deps.growthStore.recordDistillationSignal({
      threadId,
      agentId,
      reason,
      activityAt
    })
    this.deps.log?.({
      event: 'growth_signal_recorded',
      threadId,
      agentId,
      reason,
      pendingSignalCount: state.pendingSignalCount
    })
  }

  sweepDueIdleDistillations(now = this.now()): Promise<DistillationRunResult[]> {
    if (this.stopped) return Promise.resolve([])
    this.maybePruneRetention(now)
    const settings = this.deps.growthSettingsStore.get()
    if (!settings.autoDistillEnabled) return Promise.resolve([])

    const cutoff = now - AUTO_DISTILL_INTERVAL_MS
    const dueStates = this.deps.growthStore.listDueDistillationStates(cutoff, cutoff)
    const batches = new Map<string, { agentId: string; threadIds: string[]; reasons: string[] }>()
    let skippedBusy = 0
    for (const state of dueStates) {
      // Threads still mid-turn stay pending for the next batch.
      if (
        this.hasJobForAgent(state.agentId) ||
        this.deps.hasActiveTurnsInThread?.(state.threadId)
      ) {
        skippedBusy++
        continue
      }
      const projectId = this.deps.repository.getThreadById(state.threadId)?.projectId
      if (!projectId) continue
      const key = `${state.agentId}:${projectId}`
      const batch = batches.get(key) ?? { agentId: state.agentId, threadIds: [], reasons: [] }
      batch.threadIds.push(state.threadId)
      batch.reasons.push(...state.pendingReasons)
      batches.set(key, batch)
    }
    if (dueStates.length > 0) {
      this.deps.log?.({
        event: 'growth_sweep',
        dueAgents: new Set(dueStates.map((state) => state.agentId)).size,
        dueThreads: dueStates.length,
        enqueuedJobs: batches.size,
        skippedBusy
      })
    }
    return Promise.all(
      [...batches.values()].map((batch) =>
        this.enqueueJob({
          threadIds: batch.threadIds,
          agentId: batch.agentId,
          triggerSource: this.pickTriggerSource(batch.reasons)
        })
      )
    )
  }

  /** Archiving only records a pending signal; the per-agent batch sweep does the distilling. */
  onThreadArchived(threadId: string): void {
    if (this.stopped || !this.deps.growthSettingsStore.get().autoDistillEnabled) return
    recordArchiveSignals(this.deps, threadId, (input) =>
      this.recordSignal(input.threadId, input.agentId, 'thread_archive', this.now())
    )
  }

  async distillThreadNow(
    threadId: string,
    input: DistillThreadInput = {}
  ): Promise<DistillThreadResult> {
    const thread = this.deps.repository.getThreadById(threadId)
    if (!thread) throw new Error(`Thread not found: ${threadId}`)
    const project = this.deps.repository.getProjectById(thread.projectId)
    if (!project) throw new Error(`Project not found: ${thread.projectId}`)

    const agentIds = input.agentId
      ? [input.agentId]
      : listCompletedAgentIdsInThread(this.deps.db, threadId)
    if (agentIds.length === 0) return { results: [] }

    for (const agentId of agentIds) {
      if (!this.deps.repository.getAgentById(agentId)) {
        throw new Error(`Agent not found: ${agentId}`)
      }
    }

    const results = await Promise.all(
      agentIds.map((agentId) =>
        this.enqueueJob({
          threadIds: [threadId],
          agentId,
          triggerSource: 'manual',
          focus: input.focus
        })
      )
    )
    return { results }
  }

  private maybePruneRetention(now: number): void {
    if (this.lastPrunedAt !== null && now - this.lastPrunedAt < RETENTION_PRUNE_INTERVAL_MS) {
      return
    }
    this.lastPrunedAt = now
    try {
      const { unavailableEventIds } = this.deps.growthStore.pruneRetention({ now })
      for (const id of unavailableEventIds) {
        const event = this.deps.growthStore.getGrowthEvent(id)
        if (event) this.deps.broadcast({ kind: 'agent_growth_event_updated', event })
      }
    } catch (error) {
      this.deps.log?.({
        event: 'growth_retention_prune_failed',
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  private pickTriggerSource(reasons: readonly string[]): AgentGrowthTriggerSource {
    if (reasons.includes('memory_cap')) return 'memory_cap'
    if (reasons.includes('diff_correction')) return 'diff_correction'
    if (reasons.includes('chat_correction')) return 'chat_correction'
    if (reasons.includes('thread_archive')) return 'thread_archive'
    return 'manual'
  }

  private hasJobForAgent(agentId: string): boolean {
    return this.activeJob?.agentId === agentId || this.queue.some((job) => job.agentId === agentId)
  }

  private cancelledResult(job: DistillationJobInput): DistillationRunResult {
    return { threadId: job.threadIds.at(-1) ?? '', agentId: job.agentId, status: 'cancelled' }
  }

  private enqueueJob(job: DistillationJobInput): Promise<DistillationRunResult> {
    if (this.stopped) return Promise.resolve(this.cancelledResult(job))

    const key = `${job.agentId}:${job.threadIds.join(',')}`
    const existing = this.queue.find((entry) => entry.key === key)
    if (existing && !job.focus) {
      return new Promise((resolve, reject) => {
        existing.waiters.push({ resolve, reject })
      })
    }

    return new Promise((resolve, reject) => {
      this.queue.push({ ...job, key, waiters: [{ resolve, reject }] })
      this.drainQueue()
    })
  }

  private drainQueue(): void {
    if (this.stopped || this.activeJob || this.queue.length === 0) return

    const next = this.queue.shift()!
    const controller = new AbortController()
    const promise = runDistillationJob(
      { ...this.deps, adapters: this.adapters, now: this.now },
      next,
      controller.signal
    )
      .then((result) => {
        for (const waiter of next.waiters) waiter.resolve(result)
      })
      .catch((error) => {
        for (const waiter of next.waiters) waiter.reject(error)
      })
      .finally(() => {
        this.activeJob = null
        if (!this.stopped) this.drainQueue()
      })

    this.activeJob = { key: next.key, agentId: next.agentId, controller, promise }
  }
}
