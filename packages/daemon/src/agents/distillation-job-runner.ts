import type { DatabaseSync } from 'node:sqlite'
import {
  loadAllEngineModelCatalogs,
  type AgentEngineAdapter,
  type EngineNodeExecutableResolver
} from '@cowoo/agent-engine'
import type {
  AgentGrowthEvent,
  AgentGrowthTriggerSource,
  DaemonWsEvent,
  DistillationRunResult,
  EngineKind,
  EngineModelCatalog,
  EngineQuotaSnapshot,
  TransportKind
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
import {
  applyDistillationOperations,
  captureDistillationAssets,
  runEphemeralDistillationTurn
} from './distillation-applier.js'
import {
  resolveDistillationTarget,
  selectLowestActiveReasoning,
  type DistillationTarget
} from './distillation-model-selector.js'
import {
  buildDistillationPrompt,
  buildDistillationSystemContext,
  loadThreadDistillationDelta
} from './distillation-prompt.js'
import type { ProjectDomainMapStore } from './project-domain-map-store.js'

export interface DistillationJobInput {
  /** Threads (same project) whose deltas are coalesced into one distillation session. */
  readonly threadIds: readonly string[]
  readonly agentId: string
  readonly triggerSource: AgentGrowthTriggerSource
  readonly focus?: string
}

export interface DistillationJobRunnerDeps {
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
  readonly onDomainMapUpdated?: (projectId: string) => void
  readonly adapters: Record<TransportKind, AgentEngineAdapter>
  readonly loadCatalogs?: () => Promise<Partial<Record<EngineKind, EngineModelCatalog>>>
  readonly getQuotas?: () => readonly EngineQuotaSnapshot[]
  readonly now: () => number
  readonly log?: DaemonLogWriter
  readonly broadcast: (event: DaemonWsEvent) => void
}

/** Runs one distillation job and writes exactly one `growth_job_finished` log line for it. */
export async function runDistillationJob(
  deps: DistillationJobRunnerDeps,
  job: DistillationJobInput,
  signal: AbortSignal
): Promise<DistillationRunResult> {
  const startedAt = deps.now()
  const finish = (result: DistillationRunResult, code?: string): DistillationRunResult => {
    const changedAssets = result.event?.metadata.changedAssets
    deps.log?.({
      event: 'growth_job_finished',
      agentId: job.agentId,
      threadIds: job.threadIds,
      triggerSource: job.triggerSource,
      status: result.status,
      elapsedMs: deps.now() - startedAt,
      sessionId: result.session?.id,
      eventId: result.event?.id,
      changedAssets: Array.isArray(changedAssets) ? (changedAssets as string[]) : undefined,
      code: code ?? result.errorMessage
    })
    return result
  }
  try {
    return finish(await executeDistillationJob(deps, job, signal))
  } catch (error) {
    finish(
      { threadId: job.threadIds.at(-1) ?? '', agentId: job.agentId, status: 'error' },
      error instanceof Error ? error.message : String(error)
    )
    throw error
  }
}

async function executeDistillationJob(
  deps: DistillationJobRunnerDeps,
  job: DistillationJobInput,
  signal: AbortSignal
): Promise<DistillationRunResult> {
  const agent = deps.repository.getAgentById(job.agentId)
  const firstThread = job.threadIds[0] ? deps.repository.getThreadById(job.threadIds[0]) : null
  const project = firstThread ? deps.repository.getProjectById(firstThread.projectId) : null
  const skipped = {
    threadId: job.threadIds.at(-1) ?? '',
    agentId: job.agentId,
    status: 'skipped' as const
  }
  if (!firstThread || !project || !agent) return skipped

  const batches = job.threadIds.flatMap((threadId) => {
    const thread = deps.repository.getThreadById(threadId)
    if (!thread || thread.projectId !== project.id) return []
    const state = deps.growthStore.getDistillationState(thread.id, agent.id)
    const delta = loadThreadDistillationDelta(
      deps.db,
      deps.repository,
      thread.id,
      agent.id,
      state?.lastDistilledMessageId ?? null
    )
    if (delta.completedTurnCount === 0 || !delta.watermarkMessageId) return []
    return [{ thread, state, delta, watermark: delta.watermarkMessageId }]
  })
  if (batches.length === 0) return skipped
  // The most recent thread anchors the session workspace and the growth event.
  const thread = batches.at(-1)!.thread

  const snapshot = await captureDistillationAssets(deps, project, agent)

  const prompt = buildDistillationPrompt({
    project,
    threads: batches.map(({ thread: t, delta }) => ({ thread: t, messages: delta.messages })),
    agent,
    triggerSource: job.triggerSource,
    domainMap: snapshot.domainMap ?? '',
    identityMd: snapshot.identity ?? '',
    memoryIndexMd: snapshot.memoryIndex ?? '',
    memoryTopics: snapshot.topicNames,
    skillSummaries: snapshot.skills,
    focus: job.focus
  })
  const systemContext = buildDistillationSystemContext()

  const catalogs = await (deps.loadCatalogs ?? loadAllEngineModelCatalogs)().catch(
    () => ({}) as Partial<Record<EngineKind, EngineModelCatalog>>
  )
  const quotas = deps.getQuotas?.() ?? deps.engineQuotaService?.getSnapshots() ?? []
  const settings = deps.growthSettingsStore.get()
  const primaryTarget = resolveDistillationTarget({ agent, settings, catalogs, quotas })
  deps.log?.({
    event: 'growth_job_started',
    agentId: agent.id,
    threadIds: batches.map((batch) => batch.thread.id),
    triggerSource: job.triggerSource,
    engine: primaryTarget.engine,
    model: primaryTarget.model,
    targetSource: primaryTarget.source
  })

  const runnerDeps = {
    paths: deps.paths,
    growthStore: deps.growthStore,
    adapters: deps.adapters,
    engineSettingsStore: deps.engineSettingsStore,
    acquireEngineUse: deps.acquireEngineUse,
    now: deps.now
  }

  let finalAttempt = await runEphemeralDistillationTurn(runnerDeps, {
    project,
    thread,
    agent,
    triggerSource: job.triggerSource,
    target: primaryTarget,
    prompt,
    systemContext,
    signal
  })

  const canFallback =
    finalAttempt.error &&
    !signal.aborted &&
    (primaryTarget.engine !== agent.engine || primaryTarget.model !== agent.model)

  if (canFallback) {
    deps.log?.({
      event: 'growth_job_fallback',
      agentId: agent.id,
      fromModel: primaryTarget.model,
      code: finalAttempt.error
    })
    const ownCatalog: EngineModelCatalog | undefined = Array.isArray(catalogs)
      ? catalogs.find((c) => c.engine === agent.engine)
      : (catalogs as Partial<Record<EngineKind, EngineModelCatalog>>)[agent.engine]
    const ownOption = ownCatalog?.models.find(
      (opt) => opt.id === (agent.model ?? ownCatalog.defaultModel)
    )
    const fallbackTarget: DistillationTarget = {
      engine: agent.engine,
      model: agent.model,
      effort: selectLowestActiveReasoning(ownOption),
      source: 'fallback'
    }
    finalAttempt = await runEphemeralDistillationTurn(runnerDeps, {
      project,
      thread,
      agent,
      triggerSource: job.triggerSource,
      target: fallbackTarget,
      prompt,
      systemContext,
      signal
    })
  }

  if (signal.aborted) {
    return {
      threadId: thread.id,
      agentId: agent.id,
      status: 'cancelled',
      session: finalAttempt.session
    }
  }

  if (finalAttempt.error || !finalAttempt.response) {
    return {
      threadId: thread.id,
      agentId: agent.id,
      status: 'error',
      session: finalAttempt.session,
      errorMessage: finalAttempt.error
    }
  }

  let event: AgentGrowthEvent | null
  try {
    event = await applyDistillationOperations(
      deps,
      { project, thread, agent, triggerSource: job.triggerSource },
      snapshot,
      finalAttempt.response
    )
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    const session =
      deps.growthStore.updateSystemSession(finalAttempt.session.id, {
        status: 'error',
        errorMessage
      }) ?? finalAttempt.session
    return { threadId: thread.id, agentId: agent.id, status: 'error', session, errorMessage }
  }

  const updatedSession = event
    ? (deps.growthStore.updateSystemSession(finalAttempt.session.id, {
        growthEventId: event.id
      }) ?? finalAttempt.session)
    : finalAttempt.session

  for (const batch of batches) {
    deps.growthStore.markDistilled({
      threadId: batch.thread.id,
      agentId: agent.id,
      lastDistilledMessageId: batch.watermark,
      distilledAt: deps.now(),
      consumedState: batch.state
    })
  }

  return {
    threadId: thread.id,
    agentId: agent.id,
    status: event ? 'distilled' : 'no_change',
    session: updatedSession,
    event
  }
}
