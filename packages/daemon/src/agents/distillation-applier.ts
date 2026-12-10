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
import { TOPIC_SLUG_PATTERN, type AgentMemoryStore } from './agent-memory-store.js'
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
    await mkdir(cwd, { recursive: true })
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

interface DistillationAssetStores {
  readonly memoryStore: AgentMemoryStore
  readonly domainMapStore: ProjectDomainMapStore
  readonly skillStore: AgentSkillStore
}

export async function captureDistillationAssets(
  stores: DistillationAssetStores,
  project: Project,
  agent: Agent
) {
  const [domainMap, identity, memoryIndex, topicNames, skills] = await Promise.all([
    stores.domainMapStore.readSnapshot(project.id),
    stores.memoryStore.readIdentitySnapshot(agent),
    stores.memoryStore.readMemoryIndexSnapshot(agent),
    stores.memoryStore.listTopics(agent),
    stores.skillStore.listSkills(agent)
  ])
  const [topics, skillDocuments] = await Promise.all([
    Promise.all(
      topicNames
        .filter((topic) => TOPIC_SLUG_PATTERN.test(topic))
        .map(
          async (topic) => [topic, await stores.memoryStore.readTopicMemory(agent, topic)] as const
        )
    ),
    Promise.all(
      skills.map(
        async ({ slug }) =>
          [slug, (await stores.skillStore.readSkill(agent, slug))?.content ?? null] as const
      )
    )
  ])
  return {
    domainMap,
    identity,
    memoryIndex,
    topicNames,
    skills,
    scopeSummary: agent.scopeSummary,
    topics: new Map(topics),
    skillDocuments: new Map(skillDocuments)
  }
}

type DistillationAssetSnapshot = Awaited<ReturnType<typeof captureDistillationAssets>>

export interface ApplyDistillationDeps extends Pick<DistillationAssetStores, 'skillStore'> {
  readonly repository: Pick<ProjectRepository, 'getAgentById'>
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
  snapshot: DistillationAssetSnapshot,
  response: DistillationResponse
): Promise<AgentGrowthEvent | null> {
  if (response.noChange) return null

  const changes = new Map<string, RecordAssetRevisionInput>()
  function propose(
    kind: RecordAssetRevisionInput['assetKind'],
    key: string,
    before: string | null,
    after: string,
    scopeSummary?: string
  ): void {
    const asset = `${kind}:${key}`
    const previous = changes.get(asset)
    const afterScopeSummary = scopeSummary ?? previous?.afterScopeSummary
    changes.set(asset, {
      assetKind: kind,
      assetKey: key,
      operation: before === null ? 'create' : 'update',
      beforeContent: before,
      afterContent: after,
      ...(afterScopeSummary !== undefined && {
        beforeScopeSummary: snapshot.scopeSummary,
        afterScopeSummary
      })
    })
  }

  function proposeMemory(topic: string, content: string): void {
    const slug = topic.trim().toLowerCase()
    if (slug === 'index' || slug === 'memory') {
      propose('memory_index', 'MEMORY.md', snapshot.memoryIndex, content)
    } else {
      if (!TOPIC_SLUG_PATTERN.test(slug)) throw new Error(`Invalid memory topic name: ${topic}`)
      propose('memory_topic', slug, snapshot.topics.get(slug) ?? null, content)
    }
  }

  for (const op of response.operations) {
    switch (op.type) {
      case 'update_identity':
        propose('identity', 'IDENTITY.md', snapshot.identity, op.identityMd, op.scopeSummary)
        break
      case 'update_domain_map':
        propose('domain_map', 'DOMAIN_MAP.md', snapshot.domainMap, op.content)
        break
      case 'write_memory_topic':
        proposeMemory(op.topic, op.content)
        break
      case 'upsert_skill':
        propose(
          'skill',
          op.slug,
          snapshot.skillDocuments.get(op.slug) ?? null,
          deps.skillStore.prepareSkillContent(op.slug, op)
        )
        break
      case 'memory_gc':
        proposeMemory('index', op.memoryIndexMd)
        for (const topic of op.topicUpdates ?? []) {
          if (/^(index|memory)$/i.test(topic.topic.trim())) continue
          proposeMemory(topic.topic, topic.content)
        }
        break
    }
  }

  const revisions = [...changes.values()].filter(
    (change) =>
      change.beforeContent !== change.afterContent ||
      change.beforeScopeSummary !== change.afterScopeSummary
  )
  if (revisions.length === 0) return null
  const changedAssets = revisions.map(({ assetKind, assetKey }) => {
    if (assetKind === 'skill') return `skills/${assetKey}`
    if (assetKind === 'memory_topic') return `memory/${assetKey}.md`
    return assetKey
  })
  const isMemoryGc =
    context.triggerSource === 'memory_cap' ||
    response.operations.every((op) => op.type === 'memory_gc')
  const event = await deps.growthStore.applyAssetChanges({
    projectId: context.project.id,
    agentId: context.agent.id,
    threadId: context.thread.id,
    kind: isMemoryGc ? 'memory_gc' : 'distilled',
    triggerSource: context.triggerSource,
    title: isMemoryGc ? 'Memory GC consolidated notes' : 'Distilled reusable learnings',
    summary: response.summary || `@${context.agent.name} updated ${changedAssets.join(', ')}.`,
    metadata: { changedAssets },
    revisions
  })
  if (revisions.some((revision) => revision.assetKind === 'domain_map')) {
    deps.onDomainMapUpdated?.(context.project.id)
  }
  if (revisions.some((revision) => revision.afterScopeSummary != null)) {
    const agent = deps.repository.getAgentById(context.agent.id)
    if (agent) deps.broadcast({ kind: 'agent_updated', agent })
  }
  deps.broadcast({ kind: 'agent_growth_event_created', event })
  return event
}
