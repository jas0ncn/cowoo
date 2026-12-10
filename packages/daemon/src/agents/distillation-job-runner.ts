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
  readonly threadId: string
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

export async function runDistillationJob(
  deps: DistillationJobRunnerDeps,
  job: DistillationJobInput,
  signal: AbortSignal
): Promise<DistillationRunResult> {
  const thread = deps.repository.getThreadById(job.threadId)
  const agent = deps.repository.getAgentById(job.agentId)
  const project = thread ? deps.repository.getProjectById(thread.projectId) : null
  if (!thread || !project || !agent) {
    return { threadId: job.threadId, agentId: job.agentId, status: 'skipped' }
  }

  const state = deps.growthStore.getDistillationState(thread.id, agent.id)
  const delta = loadThreadDistillationDelta(
    deps.db,
    deps.repository,
    thread.id,
    agent.id,
    state?.lastDistilledMessageId ?? null
  )
  if (delta.completedTurnCount === 0 || !delta.watermarkMessageId) {
    return { threadId: thread.id, agentId: agent.id, status: 'skipped' }
  }

  const snapshot = await captureDistillationAssets(deps, project, agent)

  const prompt = buildDistillationPrompt({
    project,
    thread,
    agent,
    triggerSource: job.triggerSource,
    domainMap: snapshot.domainMap ?? '',
    identityMd: snapshot.identity ?? '',
    memoryIndexMd: snapshot.memoryIndex ?? '',
    memoryTopics: snapshot.topicNames,
    skillSummaries: snapshot.skills,
    deltaMessages: delta.messages,
    focus: job.focus
  })
  const systemContext = buildDistillationSystemContext()

  const catalogs = await (deps.loadCatalogs ?? loadAllEngineModelCatalogs)().catch(
    () => ({}) as Partial<Record<EngineKind, EngineModelCatalog>>
  )
  const quotas = deps.getQuotas?.() ?? deps.engineQuotaService?.getSnapshots() ?? []
  const settings = deps.growthSettingsStore.get()
  const primaryTarget = resolveDistillationTarget({ agent, settings, catalogs, quotas })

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
    deps.log?.({
      event: 'distillation_failed',
      threadId: thread.id,
      agentId: agent.id,
      code: finalAttempt.error
    })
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
    deps.log?.({
      event: 'distillation_failed',
      threadId: thread.id,
      agentId: agent.id,
      code: errorMessage
    })
    return { threadId: thread.id, agentId: agent.id, status: 'error', session, errorMessage }
  }

  const updatedSession = event
    ? (deps.growthStore.updateSystemSession(finalAttempt.session.id, {
        growthEventId: event.id
      }) ?? finalAttempt.session)
    : finalAttempt.session

  deps.growthStore.markDistilled({
    threadId: thread.id,
    agentId: agent.id,
    lastDistilledMessageId: delta.watermarkMessageId,
    distilledAt: deps.now(),
    consumedState: state
  })

  return {
    threadId: thread.id,
    agentId: agent.id,
    status: event ? 'distilled' : 'no_change',
    session: updatedSession,
    event
  }
}
