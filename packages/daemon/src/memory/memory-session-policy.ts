import type { SessionHandle } from '@cowoo/agent-engine'
import type { Agent } from '@cowoo/shared'
import type { MemoryProfileFingerprint } from './memory-profile-fingerprint.js'
import { evaluateMemorySessionPolicy } from './memory-session-policy-evaluate.js'
import type { MemorySessionDecision, MemoryTurnPolicyInput } from './memory-session-policy-types.js'
import { MAX_TRACKED_MEMORY_EXPOSURES, mergeExposureRecords } from './memory-session-rules.js'
import {
  readMemorySessionState,
  type MemoryExposureRecord,
  type MemorySessionRecord,
  type MemorySessionStateStore,
  type MemoryThreadSessionState
} from './memory-session-state-store.js'

export {
  FileMemorySessionStateStore,
  InMemoryMemorySessionStateStore,
  type MemoryExposureRecord,
  type MemorySessionRecord,
  type MemorySessionStateStore,
  type MemoryThreadSessionState
} from './memory-session-state-store.js'
export { MAX_TRACKED_MEMORY_EXPOSURES } from './memory-session-rules.js'
export type {
  MemorySessionDecision,
  MemorySessionInvalidationReason,
  MemoryTurnPolicyInput
} from './memory-session-policy-types.js'

interface PendingMemoryTurn {
  readonly store: MemorySessionStateStore
  readonly threadId: string
  readonly agentId: string
  readonly audienceKey: string
  readonly agent: Pick<Agent, 'engine' | 'transport'>
  readonly exposures: readonly MemoryExposureRecord[]
  readonly memoryEpoch: number
  readonly profileVersion: string | null
  readonly profileFingerprint?: MemoryProfileFingerprint
  readonly replayFloor: number | null
  readonly nowMs: number
  readonly commitSession: boolean
  committed: boolean
  committedSessionId?: string
}

const pendingTurns = new Map<string, PendingMemoryTurn>()

export async function resolveMemorySessionPolicy(
  input: MemoryTurnPolicyInput
): Promise<MemorySessionDecision> {
  const evaluation = await evaluateMemorySessionPolicy(input)
  if (input.turnKey) {
    pendingTurns.set(input.turnKey, {
      store: input.stateStore,
      threadId: input.threadId,
      agentId: input.agentId,
      audienceKey: evaluation.decision.audienceKey,
      agent: input.agent,
      exposures: evaluation.pendingExposures,
      memoryEpoch: input.memoryEpoch,
      profileVersion: input.profileVersion,
      ...(input.profileFingerprint ? { profileFingerprint: input.profileFingerprint } : {}),
      replayFloor: evaluation.decision.replayFloor,
      nowMs: evaluation.decision.nowMs,
      commitSession: evaluation.commitSession,
      committed: false
    })
  }

  return evaluation.decision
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
  let currentState: MemoryThreadSessionState | null = null
  try {
    const read = await readMemorySessionState(pending.store, pending.threadId, pending.agentId)
    if (read.kind === 'damaged' || read.kind === 'unreadable') {
      return false
    }

    currentState = read.kind === 'ok' ? read.state : null
  } catch {
    return false
  }

  const sessions = { ...currentState?.sessions }
  const currentRecord = sessions[pending.audienceKey]
  const existingExposures =
    currentRecord?.nativeSessionId === nativeSessionId ? currentRecord.exposures : []
  const exposures = mergeExposureRecords(existingExposures, pending.exposures)
  if (exposures.length > MAX_TRACKED_MEMORY_EXPOSURES) {
    delete sessions[pending.audienceKey]
    try {
      await pending.store.write(pending.threadId, pending.agentId, {
        replayFloor: Math.max(currentState?.replayFloor ?? 0, pending.replayFloor ?? 0),
        sessions
      })
    } catch {
      // Fail closed by leaving the old record for the next validation pass.
    }

    return false
  }

  const committedAt = Math.max(
    pending.nowMs,
    currentState?.replayFloor ?? 0,
    pending.replayFloor ?? 0
  )
  const record: MemorySessionRecord = {
    nativeSessionId,
    transport: pending.agent.transport,
    engine: pending.agent.engine,
    audienceKey: pending.audienceKey,
    memoryEpoch: pending.memoryEpoch,
    exposures,
    profileVersion: pending.profileVersion,
    ...(pending.profileFingerprint ? { profileFingerprint: pending.profileFingerprint } : {}),
    committedAt
  }
  try {
    await pending.store.write(pending.threadId, pending.agentId, {
      replayFloor: currentState?.replayFloor ?? pending.replayFloor,
      sessions: { ...sessions, [pending.audienceKey]: record }
    })
  } catch {
    return false
  }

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
