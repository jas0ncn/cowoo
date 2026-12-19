import type { DatabaseSync } from 'node:sqlite'
import type { Agent } from '@cowoo/shared'
import type { SessionHandle } from '@cowoo/agent-engine'
import { memoryAudienceKey, type MemoryAudience } from './memory-audience.js'
import {
  validAgent,
  validProject,
  type MemoryReader,
  type MemoryReaderStore
} from './memory-reader.js'
import type { MemoryExposure } from './memory-context-types.js'
import type {
  MemoryExposureRecord,
  MemorySessionRecord,
  MemorySessionStateStore
} from './memory-session-state-store.js'

export {
  FileMemorySessionStateStore,
  InMemoryMemorySessionStateStore,
  type MemoryExposureRecord,
  type MemorySessionRecord,
  type MemorySessionStateStore,
  type MemoryThreadSessionState
} from './memory-session-state-store.js'

export type MemorySessionInvalidationReason =
  | 'memory_unavailable'
  | 'membership_changed'
  | 'engine_changed'
  | 'native_session_missing'

export interface MemorySessionDecision {
  readonly audienceKey: string
  readonly resumeHandle?: SessionHandle
  readonly forkAllowed: boolean
  readonly replayFloor: number | null
  readonly invalidated: boolean
  readonly invalidationReason: MemorySessionInvalidationReason | null
  readonly memoryEpoch: number
  readonly profileVersion: string | null
  readonly nowMs: number
}

export interface MemoryTurnPolicyInput {
  readonly turnKey?: string
  readonly db: DatabaseSync
  readonly stateStore: MemorySessionStateStore
  readonly reader: MemoryReaderStore
  readonly threadId: string
  readonly agentId: string
  readonly agent: Pick<Agent, 'engine' | 'transport'>
  readonly audience: MemoryAudience
  readonly actor: MemoryReader
  readonly exposures: readonly MemoryExposure[]
  readonly memoryEpoch: number
  readonly profileVersion: string | null
  readonly legacyResumeHandle?: SessionHandle
  readonly allowLegacyHandle: boolean
  readonly now: () => number
}

interface PendingMemoryTurn {
  readonly store: MemorySessionStateStore
  readonly threadId: string
  readonly agentId: string
  readonly audienceKey: string
  readonly agent: Pick<Agent, 'engine' | 'transport'>
  readonly exposures: readonly MemoryExposureRecord[]
  readonly memoryEpoch: number
  readonly profileVersion: string | null
  readonly replayFloor: number | null
  readonly nowMs: number
  readonly commitSession: boolean
  committed: boolean
  committedSessionId?: string
}

const pendingTurns = new Map<string, PendingMemoryTurn>()

function isAudienceStillValid(db: DatabaseSync, audience: MemoryAudience): boolean {
  switch (audience.kind) {
    case 'unknown-external':
      return false
    case 'project-agent':
    case 'private-inquiry':
    case 'external-collaborator':
      return (
        validProject(db, audience.projectId) && validAgent(db, audience.agentId, audience.projectId)
      )
    case 'woo-patrol':
    case 'woo-briefing':
    case 'woo-report':
      return !audience.projectId || validProject(db, audience.projectId)
    default:
      return true
  }
}

function replayFloorFor(
  db: DatabaseSync,
  threadId: string,
  previous: number | null,
  nowMs: number
): number {
  const row = db
    .prepare('SELECT max(created_at) AS maxAt FROM messages WHERE thread_id = ?')
    .get(threadId)
  const maxAt = typeof row?.maxAt === 'number' ? row.maxAt : 0
  return Math.max(previous ?? 0, maxAt, nowMs)
}

function exposureRecords(exposures: readonly MemoryExposure[]): MemoryExposureRecord[] {
  return exposures.map(({ id, revision, shared }) => ({
    id,
    revision,
    ...(shared ? { shared: true } : {})
  }))
}

export async function resolveMemorySessionPolicy(
  input: MemoryTurnPolicyInput
): Promise<MemorySessionDecision> {
  const nowMs = input.now()
  const audienceKey = memoryAudienceKey(input.audience)
  const existing = await input.stateStore.read(input.threadId, input.agentId)
  const sessions = { ...existing?.sessions }
  const record = sessions[audienceKey]
  let replayFloor = existing?.replayFloor ?? null
  let invalidated = false
  let invalidationReason: MemorySessionInvalidationReason | null = null
  let resumeHandle: SessionHandle | undefined
  let forkAllowed = input.allowLegacyHandle
  const legacyAllowed =
    input.allowLegacyHandle &&
    existing === null &&
    input.legacyResumeHandle !== undefined &&
    input.legacyResumeHandle.transport === input.agent.transport &&
    input.legacyResumeHandle.engine === input.agent.engine

  const audienceValid = isAudienceStillValid(input.db, input.audience)
  if (!audienceValid) {
    if (record || (input.allowLegacyHandle && input.legacyResumeHandle)) {
      invalidated = true
      invalidationReason = 'membership_changed'
    }

    forkAllowed = false
  } else if (record) {
    if (!input.legacyResumeHandle) {
      delete sessions[audienceKey]
      invalidationReason = 'native_session_missing'
    } else {
      for (const exposure of record.exposures) {
        if (!input.reader.stillVisible(input.actor, exposure)) {
          invalidated = true
          invalidationReason = 'memory_unavailable'
          break
        }
      }

      if (
        !invalidated &&
        (record.transport !== input.agent.transport || record.engine !== input.agent.engine)
      ) {
        invalidationReason = 'engine_changed'
        delete sessions[audienceKey]
      } else if (!invalidated) {
        if (replayFloor !== null && record.committedAt < replayFloor) {
          invalidated = true
          invalidationReason = 'memory_unavailable'
        } else {
          resumeHandle = {
            transport: record.transport,
            engine: record.engine,
            nativeSessionId: record.nativeSessionId
          }
        }
      }
    }
  } else if (legacyAllowed && input.legacyResumeHandle) {
    resumeHandle = input.legacyResumeHandle
  }

  if (invalidated) {
    replayFloor = replayFloorFor(input.db, input.threadId, replayFloor, nowMs)
    delete sessions[audienceKey]
    forkAllowed = false
    const invalidatedNativeId = record?.nativeSessionId ?? input.legacyResumeHandle?.nativeSessionId
    if (invalidatedNativeId) {
      input.db
        .prepare(
          'DELETE FROM thread_agent_sessions WHERE thread_id = ? AND agent_id = ? AND native_session_id = ?'
        )
        .run(input.threadId, input.agentId, invalidatedNativeId)
    }

    await input.stateStore.write(input.threadId, input.agentId, { replayFloor, sessions })
  } else if (
    invalidationReason === 'engine_changed' ||
    invalidationReason === 'native_session_missing'
  ) {
    await input.stateStore.write(input.threadId, input.agentId, { replayFloor, sessions })
  }

  const decisionReplayFloor =
    replayFloor ??
    (resumeHandle || input.allowLegacyHandle
      ? null
      : replayFloorFor(input.db, input.threadId, null, nowMs))
  if (input.turnKey) {
    pendingTurns.set(input.turnKey, {
      store: input.stateStore,
      threadId: input.threadId,
      agentId: input.agentId,
      audienceKey,
      agent: input.agent,
      exposures: exposureRecords(input.exposures),
      memoryEpoch: input.memoryEpoch,
      profileVersion: input.profileVersion,
      replayFloor: decisionReplayFloor,
      nowMs,
      commitSession: input.audience.kind !== 'unknown-external',
      committed: false
    })
  }

  if (invalidationReason === 'engine_changed' || invalidationReason === 'native_session_missing') {
    forkAllowed = false
  }

  return {
    audienceKey,
    ...(resumeHandle ? { resumeHandle } : {}),
    forkAllowed,
    replayFloor: decisionReplayFloor,
    invalidated,
    invalidationReason,
    memoryEpoch: input.memoryEpoch,
    profileVersion: input.profileVersion,
    nowMs
  }
}

export async function recordTurnNativeSession(
  turnKey: string | undefined,
  nativeSessionId: string
): Promise<boolean> {
  if (!turnKey) {
    return false
  }

  const pending = pendingTurns.get(turnKey)
  if (!pending || !pending.commitSession) {
    return false
  }

  if (pending.committed && pending.committedSessionId === nativeSessionId) {
    return false
  }

  pending.committed = true
  pending.committedSessionId = nativeSessionId
  const current = (await pending.store.read(pending.threadId, pending.agentId)) ?? {
    replayFloor: pending.replayFloor,
    sessions: {}
  }
  const committedAt = Math.max(pending.nowMs, current.replayFloor ?? 0, pending.replayFloor ?? 0)
  const record: MemorySessionRecord = {
    nativeSessionId,
    transport: pending.agent.transport,
    engine: pending.agent.engine,
    audienceKey: pending.audienceKey,
    memoryEpoch: pending.memoryEpoch,
    exposures: pending.exposures,
    profileVersion: pending.profileVersion,
    committedAt
  }
  await pending.store.write(pending.threadId, pending.agentId, {
    replayFloor: current.replayFloor,
    sessions: { ...current.sessions, [pending.audienceKey]: record }
  })
  return true
}

export async function recordResumedTurnSession(
  turnKey: string | undefined,
  resumeHandle: SessionHandle | undefined
): Promise<boolean> {
  if (!resumeHandle) {
    return false
  }

  return recordTurnNativeSession(turnKey, resumeHandle.nativeSessionId)
}

export function memoryTurnReplayFloor(turnKey: string | undefined): number | null {
  if (!turnKey) {
    return null
  }

  return pendingTurns.get(turnKey)?.replayFloor ?? null
}

export function releaseMemoryTurnPolicy(turnKey: string | undefined): void {
  if (turnKey) {
    pendingTurns.delete(turnKey)
  }
}
