import type { DatabaseSync } from 'node:sqlite'
import type { Agent, AgentSkillSummary, MessageOrigin, Project, Thread } from '@cowoo/shared'
import type { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { buildAgentSystemContext } from '../coordinator/turns/agent-system-context.js'
import { loadAgentSessionHandle } from '../coordinator/turns/agent-session-store.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { InheritedProjectInstruction } from '../workspace/thread-local-workspace.js'
import { readTurnProfile } from '../woo/user-profile-injection.js'
import { buildPrivateInquiryContext, buildWooSystemContext } from '../woo/woo-file-context.js'
import {
  deriveTurnAudience,
  memoryAudienceAllowsLegacyResume,
  memoryPolicyForAudience,
  type MemoryInternalTask
} from './memory-audience.js'
import { buildMemoryContext } from './memory-context-builder.js'
import type { MemoryContextMetrics } from './memory-context-types.js'
import { MemoryReaderStore } from './memory-reader.js'
import {
  FileMemorySessionStateStore,
  resolveMemorySessionPolicy,
  type MemorySessionDecision,
  type MemorySessionStateStore
} from './memory-session-policy.js'

export interface TurnMemoryAssemblyInput {
  readonly db: DatabaseSync
  readonly paths: CowooPaths
  readonly memoryStore: AgentMemoryStore
  readonly memoryReader?: MemoryReaderStore
  readonly memorySessionState?: MemorySessionStateStore
  readonly memoryClock?: () => number
  readonly onMemoryRecall?: (metrics: MemoryContextMetrics) => void
  readonly project: Project
  readonly thread: Thread
  readonly agent: Agent
  readonly teammates: readonly Agent[]
  readonly origin?: MessageOrigin
  readonly woo: boolean
  readonly privateInquiry: boolean
  readonly internalTask?: MemoryInternalTask
  readonly internalReport: boolean
  readonly prompt: string
  readonly turnKey: string
  readonly workspace: {
    readonly cwd: string
    readonly mounts: readonly { readonly name: string; readonly path: string }[]
    readonly mode: Thread['workspaceMode']
    readonly inheritedInstructions?: readonly InheritedProjectInstruction[]
  }
  readonly agentSkills?: readonly AgentSkillSummary[]
}

export interface TurnMemoryAssemblyResult {
  readonly systemContext: string
  readonly sessionDecision: MemorySessionDecision
}

function activeProjectIds(db: DatabaseSync): string[] {
  return (
    db
      .prepare('SELECT id FROM projects WHERE archived_at IS NULL ORDER BY id LIMIT 100')
      .all() as Array<{ id: string }>
  ).map((row) => row.id)
}

function combineSections(sections: readonly (string | null | undefined)[]): string {
  return sections.filter(Boolean).join('\n\n')
}

export async function assembleTurnMemoryContext(
  input: TurnMemoryAssemblyInput
): Promise<TurnMemoryAssemblyResult> {
  const clock = input.memoryClock ?? Date.now
  const audience = deriveTurnAudience({
    threadId: input.thread.id,
    projectId: input.project.id,
    agentId: input.agent.id,
    ...(input.origin ? { origin: input.origin } : {}),
    privateInquiry: input.privateInquiry,
    ...(input.internalTask ? { internalTask: input.internalTask } : {}),
    internalReport: input.internalReport
  })
  const { ownerSession, userProfileSection, profileVersion } = await readTurnProfile(
    input.db,
    input.origin,
    input.woo,
    { audience }
  )
  const memoryReader = input.memoryReader ?? new MemoryReaderStore(input.db, clock)
  const projectIds = audience.kind === 'woo-owner' ? activeProjectIds(input.db) : undefined
  const memoryResult = await buildMemoryContext({
    reader: memoryReader,
    audience,
    taskText: input.prompt,
    projectId: input.project.id,
    profileSection: userProfileSection,
    profileVersion,
    ...(projectIds ? { projectIds } : {}),
    now: clock(),
    ...(input.onMemoryRecall ? { onMetrics: input.onMemoryRecall } : {})
  })

  let systemContext: string
  if (input.woo) {
    systemContext = combineSections([
      await buildWooSystemContext(input.memoryStore, {
        ownerSession,
        internalReport: input.internalReport,
        userProfileSection: null
      }),
      memoryResult.section
    ])
  } else if (input.privateInquiry) {
    systemContext = await buildPrivateInquiryContext(
      input.memoryStore,
      input.agent,
      null,
      memoryResult.section
    )
  } else {
    systemContext = combineSections([
      await buildAgentSystemContext(
        input.memoryStore,
        input.project,
        input.agent,
        input.teammates,
        input.workspace,
        input.thread,
        { agentSkills: input.agentSkills, userProfileSection: null }
      ),
      memoryResult.section
    ])
  }

  const legacyResumeHandle = loadAgentSessionHandle(input.db, input.thread.id, input.agent)
  const policy = memoryPolicyForAudience(audience)
  const sessionDecision = await resolveMemorySessionPolicy({
    turnKey: input.turnKey,
    db: input.db,
    stateStore: input.memorySessionState ?? new FileMemorySessionStateStore(input.paths),
    reader: memoryReader,
    threadId: input.thread.id,
    agentId: input.agent.id,
    agent: input.agent,
    audience,
    actor: policy.actor,
    exposures: memoryResult.exposures,
    memoryEpoch: memoryResult.memoryEpoch,
    profileVersion,
    ...(legacyResumeHandle ? { legacyResumeHandle } : {}),
    allowLegacyHandle: memoryAudienceAllowsLegacyResume(audience),
    now: clock
  })

  return { systemContext, sessionDecision }
}
