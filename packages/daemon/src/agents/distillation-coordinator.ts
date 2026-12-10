import type { DatabaseSync } from 'node:sqlite'
import {
  createEngineAdapters,
  type AgentEngineAdapter,
  type EngineNodeExecutableResolver
} from '@cowoo/agent-engine'
import {
  maskMarkdownCode,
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
import {
  collectArchiveCandidateAgents,
  hasAttributedGitEdits,
  listCompletedAgentIdsInThread,
  loadThreadDistillationDelta
} from './distillation-prompt.js'
import type { ProjectDomainMapStore } from './project-domain-map-store.js'

const DEFAULT_SWEEP_INTERVAL_MS = 2 * 60_000
const RETENTION_PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000
const SUBSTANTIVE_ARCHIVE_TURN_THRESHOLD = 2

const EN_CORRECTION_PATTERNS = [
  /^(?:no|nope|actually)[,，!.\s]/i,
  /\b(?:wrong|incorrect|mistake|regression)\b/i,
  /\bnot right\b/i,
  /\bthat(?:'s| is) not\b/i,
  /\bshould(?:n't| not) be\b/i,
  /\bsupposed to be\b/i,
  /\b(?:didn't|doesn't|does not) work\b/i,
  /\bnot working\b/i,
  /\bstill (?:failing|broken|fails|erroring)\b/i,
  /\byou (?:missed|forgot|overlooked)\b/i,
  /\binstead of\b/i,
  /\b(?:don't|do not|stop) (?:do|use|add|change|edit|touch)\b/i,
  /\bplease (?:fix|revert|undo)\b/i
]

const ZH_CORRECTION_REGEX =
  /不对|错了|搞错了|弄错了|不是这样|不是这个|不是我想要|不是我要|漏了|忘了|别这么|不要这么|不要用|不应该|应该用|应该是|改一下|改成|重做|还是报错|还是失败|没生效|没修好|修错了|写错了/

export function detectChatCorrectionSignal(text: string): boolean {
  const masked = maskMarkdownCode(text).trim()
  if (!masked) return false
  if (/^\/(?:learn|distill)\b/i.test(masked)) return false
  if (ZH_CORRECTION_REGEX.test(masked)) return true
  return EN_CORRECTION_PATTERNS.some((pattern) => pattern.test(masked))
}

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
        waiter.resolve({ threadId: item.threadId, agentId: item.agentId, status: 'cancelled' })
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

    if ((input.diffRefs?.length ?? 0) > 0) {
      this.deps.growthStore.recordDistillationSignal({
        threadId: input.threadId,
        agentId: input.agentId,
        reason: 'diff_correction',
        activityAt
      })
    }
    if (
      input.userMessageText &&
      input.hasPriorAgentTurn !== false &&
      detectChatCorrectionSignal(input.userMessageText)
    ) {
      this.deps.growthStore.recordDistillationSignal({
        threadId: input.threadId,
        agentId: input.agentId,
        reason: 'chat_correction',
        activityAt
      })
    }
  }

  sweepDueIdleDistillations(now = this.now()): Promise<DistillationRunResult[]> {
    if (this.stopped) return Promise.resolve([])
    this.maybePruneRetention(now)
    const settings = this.deps.growthSettingsStore.get()
    if (!settings.autoDistillEnabled) return Promise.resolve([])

    const cutoff = now - settings.idleWindowMinutes * 60_000
    const dueStates = this.deps.growthStore.listDueDistillationStates(cutoff)
    const jobs: Promise<DistillationRunResult>[] = []
    for (const state of dueStates) {
      if (this.activeJob?.key === `${state.threadId}:${state.agentId}`) continue
      if (this.deps.hasActiveTurnsInThread?.(state.threadId)) continue
      jobs.push(
        this.enqueueJob({
          threadId: state.threadId,
          agentId: state.agentId,
          triggerSource: this.pickTriggerSource(state.pendingReasons)
        })
      )
    }
    return Promise.all(jobs)
  }

  onThreadArchived(threadId: string): Promise<DistillationRunResult[]> {
    if (this.stopped) return Promise.resolve([])
    const settings = this.deps.growthSettingsStore.get()
    if (!settings.autoDistillEnabled) return Promise.resolve([])

    const thread = this.deps.repository.getThreadById(threadId)
    if (!thread || thread.directAgentId) return Promise.resolve([])

    const states = this.deps.growthStore.listDistillationStatesForThread(threadId)
    const stateByAgent = new Map(states.map((s) => [s.agentId, s]))
    const candidateAgentIds = collectArchiveCandidateAgents(this.deps.db, threadId, states)
    const jobs: Promise<DistillationRunResult>[] = []

    for (const agentId of candidateAgentIds) {
      const state = stateByAgent.get(agentId)
      const delta = loadThreadDistillationDelta(
        this.deps.db,
        this.deps.repository,
        threadId,
        agentId,
        state?.lastDistilledMessageId ?? null
      )
      if (delta.completedTurnCount === 0) continue

      const hasPending = (state?.pendingSignalCount ?? 0) > 0
      const hasEnoughTurns = delta.completedTurnCount >= SUBSTANTIVE_ARCHIVE_TURN_THRESHOLD
      const hasGitEdits = hasAttributedGitEdits(
        this.deps.db,
        threadId,
        agentId,
        state?.lastDistilledMessageId ?? null
      )
      if (!hasPending && !hasEnoughTurns && !hasGitEdits) continue

      const triggerSource =
        state && state.pendingReasons.length > 0
          ? this.pickTriggerSource(state.pendingReasons)
          : 'thread_archive'
      jobs.push(this.enqueueJob({ threadId, agentId, triggerSource }))
    }

    return Promise.all(jobs)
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
        this.enqueueJob({ threadId, agentId, triggerSource: 'manual', focus: input.focus })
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

  private enqueueJob(job: DistillationJobInput): Promise<DistillationRunResult> {
    if (this.stopped) {
      return Promise.resolve({ threadId: job.threadId, agentId: job.agentId, status: 'cancelled' })
    }

    const key = `${job.threadId}:${job.agentId}`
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

    this.activeJob = { key: next.key, controller, promise }
  }
}
