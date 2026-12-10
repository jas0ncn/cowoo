import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  agentEngine,
  splitCliArgs,
  type AgentEngineAdapter,
  type AgentTurnInput
} from '@cowoo/agent-engine'
import {
  configuredEngineExecutable,
  type Agent,
  type AgentGrowthEvent,
  type AgentGrowthTriggerSource,
  type DaemonWsEvent,
  type EngineKind,
  type Project,
  type SystemAgentSession,
  type Thread,
  type TokenUsage,
  type TransportKind
} from '@cowoo/shared'
import type { ProjectRepository } from '../db/project-repository.js'
import { threadNotesDir, type CowooPaths } from '../paths/cowoo-paths.js'
import type { EngineSettingsStore } from '../settings/engine-settings-store.js'
import type { AgentGrowthStore, RecordAssetRevisionInput } from './agent-growth-store.js'
import type { AgentMemoryStore } from './agent-memory-store.js'
import type { AgentSkillStore } from './agent-skill-store.js'
import type { DistillationTarget } from './distillation-model-selector.js'
import { parseDistillationResponse, type DistillationResponse } from './distillation-prompt.js'
import type { ProjectDomainMapStore } from './project-domain-map-store.js'

export interface EphemeralDistillationDeps {
  readonly paths: CowooPaths
  readonly growthStore: AgentGrowthStore
  readonly adapters: Record<TransportKind, AgentEngineAdapter>
  readonly engineSettingsStore?: EngineSettingsStore
  readonly acquireEngineUse?: (engine: EngineKind) => () => void
  readonly now: () => number
}

export async function runEphemeralDistillationTurn(
  deps: EphemeralDistillationDeps,
  input: {
    readonly project: Project
    readonly thread: Thread
    readonly agent: Agent
    readonly triggerSource: AgentGrowthTriggerSource
    readonly target: DistillationTarget
    readonly prompt: string
    readonly systemContext: string
    readonly signal: AbortSignal
  }
): Promise<{
  readonly session: SystemAgentSession
  readonly response?: DistillationResponse
  readonly error?: string
}> {
  const purpose = input.triggerSource === 'memory_cap' ? 'memory_gc' : 'distillation'
  const session = deps.growthStore.createSystemSession({
    purpose,
    triggerSource: input.triggerSource,
    projectId: input.project.id,
    agentId: input.agent.id,
    threadId: input.thread.id,
    engine: input.target.engine,
    model: input.target.model,
    startedAt: deps.now()
  })

  const transport = agentEngine(input.target.engine).transport
  const adapter = deps.adapters[transport]
  const engineCli = deps.engineSettingsStore?.get(input.target.engine)
  const cwd = join(threadNotesDir(deps.paths, input.thread.id), 'distill-cwd')
  await mkdir(cwd, { recursive: true })

  const piSessionDir =
    input.target.engine === 'pi'
      ? join(threadNotesDir(deps.paths, input.thread.id), 'distill-pi-sessions', randomUUID())
      : undefined
  let releaseEngine: (() => void) | undefined
  let rawText = ''
  let actualModel: string | null | undefined = input.target.model
  let nativeSessionId: string | null = null
  let usage: TokenUsage | null = null
  let fatalError: string | null = null

  try {
    releaseEngine = deps.acquireEngineUse?.(input.target.engine)
    const turnInput: AgentTurnInput = {
      turnKey: `distill:${session.id}`,
      engine: input.target.engine,
      cwd,
      prompt: input.prompt,
      systemContext: input.systemContext,
      model: input.target.model,
      effort: input.target.effort,
      ...(piSessionDir && { nativeSessionDirectory: piSessionDir }),
      executableOverride: configuredEngineExecutable(engineCli),
      extraArgs: engineCli?.extraArgs ? splitCliArgs(engineCli.extraArgs) : undefined,
      env: engineCli && Object.keys(engineCli.env).length > 0 ? engineCli.env : undefined,
      permissionMode: 'ask',
      signal: input.signal
    }

    for await (const event of adapter.runTurn(turnInput)) {
      if (input.signal.aborted) break
      if (event.type === 'session_init') {
        nativeSessionId = event.nativeSessionId
      } else if (event.type === 'turn_model') {
        actualModel = event.model
      } else if (event.type === 'message_delta') {
        rawText += event.text
      } else if (event.type === 'turn_complete') {
        usage = event.usage ?? null
      } else if (event.type === 'permission_request') {
        await adapter.respondInteraction(event.requestId, {
          kind: 'approval',
          decision: 'deny'
        })
      } else if (event.type === 'ask_user_request') {
        await adapter.respondInteraction(event.requestId, {
          kind: 'ask_user',
          cancelled: true,
          answers: {}
        })
      } else if (event.type === 'error' && !event.recoverable) {
        fatalError = event.message
        break
      }
    }

    if (input.signal.aborted) {
      const finished = deps.growthStore.updateSystemSession(session.id, {
        status: 'cancelled',
        model: actualModel ?? null,
        nativeSessionId,
        usage,
        completedAt: deps.now()
      })!
      return { session: finished, error: 'Cancelled' }
    }

    if (fatalError) {
      throw new Error(fatalError)
    }

    const parsed = parseDistillationResponse(rawText)
    const finished = deps.growthStore.updateSystemSession(session.id, {
      status: 'done',
      model: actualModel ?? null,
      nativeSessionId,
      usage,
      completedAt: deps.now()
    })!
    return { session: finished, response: parsed }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const finished = deps.growthStore.updateSystemSession(session.id, {
      status: input.signal.aborted ? 'cancelled' : 'error',
      model: actualModel ?? null,
      nativeSessionId,
      usage,
      completedAt: deps.now(),
      errorMessage: message
    })!
    return { session: finished, error: message }
  } finally {
    releaseEngine?.()
    if (piSessionDir) {
      await rm(piSessionDir, { recursive: true, force: true }).catch(() => {})
    }
  }
}

export interface ApplyDistillationDeps {
  readonly repository: Pick<ProjectRepository, 'updateAgentScopeSummary' | 'getAgentById'>
  readonly memoryStore: AgentMemoryStore
  readonly domainMapStore: ProjectDomainMapStore
  readonly skillStore: AgentSkillStore
  readonly growthStore: AgentGrowthStore
  readonly broadcast: (event: DaemonWsEvent) => void
  readonly onDomainMapUpdated?: (projectId: string) => void
}

export async function applyDistillationOperations(
  deps: ApplyDistillationDeps,
  context: {
    readonly project: Project
    readonly thread: Thread
    readonly agent: Agent
    readonly triggerSource: AgentGrowthTriggerSource
  },
  response: DistillationResponse
): Promise<{ readonly event: AgentGrowthEvent | null; readonly changedAssets: string[] }> {
  if (response.noChange || response.operations.length === 0) {
    return { event: null, changedAssets: [] }
  }

  const revisions: RecordAssetRevisionInput[] = []
  const changedAssets: string[] = []
  let domainMapUpdated = false

  for (const op of response.operations) {
    if (op.type === 'update_identity') {
      const before = await deps.memoryStore.readIdentitySnapshot(context.agent)
      await deps.memoryStore.writeIdentity(context.agent, op.identityMd)
      if (op.scopeSummary) {
        deps.repository.updateAgentScopeSummary(context.agent.id, op.scopeSummary)
        const updatedAgent = deps.repository.getAgentById(context.agent.id)
        if (updatedAgent) deps.broadcast({ kind: 'agent_updated', agent: updatedAgent })
      }
      revisions.push({
        projectId: context.project.id,
        agentId: context.agent.id,
        assetKind: 'identity',
        assetKey: 'IDENTITY.md',
        operation: before === null ? 'create' : 'update',
        beforeContent: before,
        afterContent: op.identityMd
      })
      changedAssets.push('IDENTITY.md')
    } else if (op.type === 'update_domain_map') {
      const before = await deps.domainMapStore.readWithMetadata(context.project.id)
      const beforeContent = before.updatedAt === null ? null : before.content
      await deps.domainMapStore.write(context.project.id, op.content)
      revisions.push({
        projectId: context.project.id,
        agentId: context.agent.id,
        assetKind: 'domain_map',
        assetKey: 'DOMAIN_MAP.md',
        operation: beforeContent === null ? 'create' : 'update',
        beforeContent,
        afterContent: op.content
      })
      changedAssets.push('DOMAIN_MAP.md')
      domainMapUpdated = true
    } else if (op.type === 'write_memory_topic') {
      const topic = op.topic.trim().toLowerCase()
      const isIndex = topic === 'index' || topic === 'memory'
      const before = isIndex
        ? await deps.memoryStore.readMemoryIndexSnapshot(context.agent)
        : await deps.memoryStore.readTopicMemory(context.agent, topic)
      if (isIndex) {
        await deps.memoryStore.writeMemoryIndex(context.agent, op.content)
      } else {
        await deps.memoryStore.writeTopicMemory(context.agent, topic, op.content)
      }
      revisions.push({
        projectId: context.project.id,
        agentId: context.agent.id,
        assetKind: isIndex ? 'memory_index' : 'memory_topic',
        assetKey: isIndex ? 'MEMORY.md' : topic,
        operation: before === null ? 'create' : 'update',
        beforeContent: before,
        afterContent: op.content
      })
      changedAssets.push(isIndex ? 'MEMORY.md' : `memory/${topic}.md`)
    } else if (op.type === 'upsert_skill') {
      const before = await deps.skillStore.readSkill(context.agent, op.slug)
      const saved = await deps.skillStore.writeSkill(context.agent, op.slug, {
        name: op.name,
        description: op.description,
        triggers: op.triggers,
        content: op.content
      })
      revisions.push({
        projectId: context.project.id,
        agentId: context.agent.id,
        assetKind: 'skill',
        assetKey: saved.slug,
        operation: before ? 'update' : 'create',
        beforeContent: before ? before.content : null,
        afterContent: saved.content
      })
      changedAssets.push(`skills/${saved.slug}`)
    } else if (op.type === 'memory_gc') {
      const beforeIndex = await deps.memoryStore.readMemoryIndexSnapshot(context.agent)
      await deps.memoryStore.writeMemoryIndex(context.agent, op.memoryIndexMd)
      revisions.push({
        projectId: context.project.id,
        agentId: context.agent.id,
        assetKind: 'memory_index',
        assetKey: 'MEMORY.md',
        operation: beforeIndex === null ? 'create' : 'update',
        beforeContent: beforeIndex,
        afterContent: op.memoryIndexMd
      })
      changedAssets.push('MEMORY.md')
      for (const topicUpdate of op.topicUpdates ?? []) {
        const topic = topicUpdate.topic.trim().toLowerCase()
        if (topic === 'index' || topic === 'memory') continue
        const beforeTopic = await deps.memoryStore.readTopicMemory(context.agent, topic)
        await deps.memoryStore.writeTopicMemory(context.agent, topic, topicUpdate.content)
        revisions.push({
          projectId: context.project.id,
          agentId: context.agent.id,
          assetKind: 'memory_topic',
          assetKey: topic,
          operation: beforeTopic === null ? 'create' : 'update',
          beforeContent: beforeTopic,
          afterContent: topicUpdate.content
        })
        changedAssets.push(`memory/${topic}.md`)
      }
    }
  }

  if (domainMapUpdated) deps.onDomainMapUpdated?.(context.project.id)

  const isMemoryGc =
    context.triggerSource === 'memory_cap' ||
    response.operations.every((op) => op.type === 'memory_gc')
  const uniqueAssets = [...new Set(changedAssets)]
  const summary = response.summary || `@${context.agent.name} updated ${uniqueAssets.join(', ')}.`

  const event = deps.growthStore.recordGrowthEvent({
    projectId: context.project.id,
    agentId: context.agent.id,
    threadId: context.thread.id,
    kind: isMemoryGc ? 'memory_gc' : 'distilled',
    triggerSource: context.triggerSource,
    title: isMemoryGc ? 'Memory GC consolidated notes' : 'Distilled reusable learnings',
    summary,
    metadata: { changedAssets: uniqueAssets },
    revisions
  })
  deps.broadcast({ kind: 'agent_growth_event_created', event })
  return { event, changedAssets: uniqueAssets }
}
