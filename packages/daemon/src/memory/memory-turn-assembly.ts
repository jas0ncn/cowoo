import type { DatabaseSync } from 'node:sqlite'
import type { Agent, AgentSkillSummary, MessageOrigin, Project, Thread } from '@cowoo/shared'
import type { SessionHandle } from '@cowoo/agent-engine'
import type { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { buildAgentSystemContext } from '../coordinator/turns/agent-system-context.js'
import { loadAgentSessionHandle } from '../coordinator/turns/agent-session-store.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { InheritedProjectInstruction } from '../workspace/thread-local-workspace.js'
import { localTimeReference, type WooDailyReviewState } from '../woo/woo-owner-prompt.js'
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
  readonly wooDailyReview?: WooDailyReviewState
  readonly privateInquiry: boolean
  readonly internalTask?: MemoryInternalTask
  readonly internalReport: boolean
  readonly prompt: string
  readonly turnKey: string
  readonly forkHandle?: SessionHandle
  readonly workspace: {
    readonly cwd: string
    readonly mounts: readonly { readonly name: string; readonly path: string }[]
    readonly mode: Thread['workspaceMode']
    readonly inheritedInstructions?: readonly InheritedProjectInstruction[]
  }
  readonly agentSkills?: readonly AgentSkillSummary[]
}

export interface TurnMemoryAssemblyResult {
  readonly timeReference?: string
  readonly systemContext: string
  readonly sessionDecision: MemorySessionDecision
  readonly forkCheckpoint?: ForkCheckpoint
}

export interface ForkCheckpoint {
  readonly tid: string
  readonly sid: string
  readonly engine: string
  readonly cutoffAt: number
}

function loadForkCheckpoint(
  db: DatabaseSync,
  threadId: string,
  agentId: string
): ForkCheckpoint | undefined {
  const row = db
    .prepare(`
      SELECT m.native_turn_id AS tid, m.checkpoint_sid AS sid,
        m.checkpoint_engine AS engine, m.created_at AS cutoff_at
      FROM session_history_anchors h
      JOIN messages cutoff ON cutoff.id = h.message_id
      JOIN messages m ON m.thread_id = h.thread_id AND m.status = 'done'
        AND (m.turn_anchor = 0 OR m.id = cutoff.id OR m.completed_at <= cutoff.created_at)
      WHERE h.thread_id = ? AND h.agent_id = ?
        AND ((m.sender_type = 'agent' AND m.sender_agent_id = h.agent_id)
          OR (m.sender_type = 'user' AND m.target_agent_id = h.agent_id))
        AND (m.created_at, m.rowid) <= (cutoff.created_at, cutoff.rowid)
      ORDER BY m.created_at DESC, m.rowid DESC LIMIT 1
    `)
    .get(threadId, agentId) as
    | { tid?: unknown; sid?: unknown; engine?: unknown; cutoff_at?: unknown }
    | undefined
  if (
    typeof row?.tid !== 'string' ||
    typeof row.sid !== 'string' ||
    typeof row.engine !== 'string'
  ) {
    return undefined
  }

  return {
    tid: row.tid,
    sid: row.sid,
    engine: row.engine,
    cutoffAt: typeof row.cutoff_at === 'number' ? row.cutoff_at : 0
  }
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
  const now = clock()
  const { userProfileSection, profileVersion, profileFingerprint, profileExposures } =
    await readTurnProfile(input.db, input.origin, input.woo, {
      audience,
      now,
      prompt: input.prompt
    })
  const memoryReader = input.memoryReader ?? new MemoryReaderStore(input.db, clock)
  const memoryResult = await buildMemoryContext({
    reader: memoryReader,
    db: input.db,
    audience,
    taskText: input.prompt,
    projectId: input.project.id,
    profileSection: userProfileSection,
    profileVersion,
    now,
    ...(input.onMemoryRecall ? { onMetrics: input.onMemoryRecall } : {})
  })

  let systemContext: string
  if (input.woo) {
    systemContext = combineSections([
      await buildWooSystemContext(input.memoryStore, audience.kind, input.wooDailyReview),
      memoryResult.section
    ])
  } else if (input.privateInquiry) {
    systemContext = await buildPrivateInquiryContext(
      input.memoryStore,
      input.agent,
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
        {
          agentSkills: input.agentSkills,
          userProfileSection: null,
          localLeadTurn: audience.kind === 'project-agent' && !input.origin
        }
      ),
      memoryResult.section
    ])
  }

  const legacyResumeHandle = loadAgentSessionHandle(input.db, input.thread.id, input.agent)
  const forkCheckpoint = input.origin?.nativeGroupBotId
    ? undefined
    : loadForkCheckpoint(input.db, input.thread.id, input.agent.id)
  const forkHandle =
    forkCheckpoint && forkCheckpoint.engine === input.agent.engine
      ? {
          engine: input.agent.engine,
          transport: input.agent.transport,
          nativeSessionId: forkCheckpoint.sid
        }
      : undefined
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
    exposures: memoryResult.metrics.layers.profile.count
      ? [...profileExposures, ...memoryResult.exposures]
      : memoryResult.exposures,
    memoryEpoch: memoryResult.memoryEpoch,
    profileVersion,
    ...(profileFingerprint ? { profileFingerprint } : {}),
    ...(legacyResumeHandle ? { legacyResumeHandle } : {}),
    ...((input.forkHandle ?? forkHandle) ? { forkHandle: input.forkHandle ?? forkHandle } : {}),
    allowLegacyHandle: memoryAudienceAllowsLegacyResume(audience),
    now: clock
  })

  return {
    systemContext,
    ...(input.woo && audience.kind === 'woo-owner'
      ? { timeReference: localTimeReference(now) }
      : {}),
    sessionDecision,
    ...(forkCheckpoint ? { forkCheckpoint } : {})
  }
}
