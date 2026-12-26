import type { DatabaseSync } from 'node:sqlite'
import { MemoryError } from './memory-reader.js'
import type { SessionHandle } from '@cowoo/agent-engine'
import type { Agent } from '@cowoo/shared'
import type { MemoryProfileFingerprint } from './memory-profile-fingerprint.js'
import { evaluateMemorySessionPolicy } from './memory-session-policy-evaluate.js'
import type { MemorySessionDecision, MemoryTurnPolicyInput } from './memory-session-policy-types.js'
import {
  MAX_TRACKED_MEMORY_EXPOSURES,
  mergeExposureRecords,
  replayFloorFor
} from './memory-session-rules.js'
import {
  clearMemorySessionTrackingFailed,
  markMemorySessionTrackingFailed,
  type MemorySessionTrackingOutcome
} from './memory-session-tracking.js'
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
export type { MemorySessionTrackingOutcome } from './memory-session-tracking.js'

interface PendingMemoryTurn {
  readonly db: DatabaseSync
  readonly store: MemorySessionStateStore
  readonly threadId: string
  readonly agentId: string
  readonly audienceKey: string
  readonly agent: Pick<Agent, 'engine' | 'transport'>
  exposures: readonly MemoryExposureRecord[]
  queue: Promise<void>
  readonly memoryEpoch: number
  readonly profileVersion: string | null
  readonly profileFingerprint?: MemoryProfileFingerprint
  readonly replayFloor: number | null
  readonly persistedReplayFloor: number | null
  readonly nowMs: number
  readonly commitSession: boolean
  readonly rejectedSessionIds: readonly string[]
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
      db: input.db,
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
      persistedReplayFloor: evaluation.persistedReplayFloor,
      nowMs: evaluation.decision.nowMs,
      commitSession: evaluation.commitSession,
      rejectedSessionIds: evaluation.rejectedSessionIds,
      queue: Promise.resolve(),
      committed: false
    })
  }

  return evaluation.decision
}

function trackingFailed(pending: PendingMemoryTurn): MemorySessionTrackingOutcome {
  markMemorySessionTrackingFailed(pending.threadId, pending.agentId, pending.audienceKey)
  return 'failed'
}

export function memoryTurnCommitsSession(turnKey: string | undefined): boolean {
  if (!turnKey) return true
  return pendingTurns.get(turnKey)?.commitSession ?? true
}

export async function recordTurnNativeSessionOutcome(
  turnKey: string | undefined,
  nativeSessionId: string
): Promise<MemorySessionTrackingOutcome> {
  if (!turnKey) {
    return 'skipped'
  }

  const pending = pendingTurns.get(turnKey)
  if (!pending || !pending.commitSession) {
    return 'skipped'
  }

  return serializeTracking(pending, () => persistNativeSession(pending, nativeSessionId))
}

// A tool read can overlap another read or the engine's session_init.
function serializeTracking<T>(pending: PendingMemoryTurn, task: () => Promise<T>) {
  const result = pending.queue.then(task)
  pending.queue = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

export function assertCanTrackMemoryRead(
  turnKey: string,
  records: readonly MemoryExposureRecord[],
  pendingNewExposures = 0
): void {
  if (!records.length && pendingNewExposures <= 0) return
  const pending = pendingTurns.get(turnKey)
  if (!pending?.commitSession) throw new MemoryError('forbidden')
  const merged = mergeExposureRecords(pending.exposures, records)
  if (merged.length + pendingNewExposures > MAX_TRACKED_MEMORY_EXPOSURES) {
    throw new MemoryError('conflict')
  }
}

export async function trackMemoryRead(turnKey: string, records: readonly MemoryExposureRecord[]) {
  if (!records.length) return
  const pending = pendingTurns.get(turnKey)
  if (!pending?.commitSession) throw new MemoryError('forbidden')
  await serializeTracking(pending, async () => {
    const merged = mergeExposureRecords(pending.exposures, records)
    if (merged.length > MAX_TRACKED_MEMORY_EXPOSURES) throw new MemoryError('conflict')
    if (merged.length === pending.exposures.length && pending.committed) return
    pending.exposures = merged
    if (!pending.committedSessionId) return
    pending.committed = false
    if ((await persistNativeSession(pending, pending.committedSessionId)) !== 'recorded')
      throw new MemoryError('conflict')
  })
}

async function persistNativeSession(
  pending: PendingMemoryTurn,
  nativeSessionId: string
): Promise<MemorySessionTrackingOutcome> {
  if (pending.committed && pending.committedSessionId === nativeSessionId) {
    return 'unchanged'
  }

  if (pending.rejectedSessionIds.includes(nativeSessionId)) {
    return trackingFailed(pending)
  }

  let currentState: MemoryThreadSessionState | null = null
  try {
    const read = await readMemorySessionState(pending.store, pending.threadId, pending.agentId)
    if (read.kind === 'damaged' || read.kind === 'unreadable') {
      return trackingFailed(pending)
    }

    currentState = read.kind === 'ok' ? read.state : null
  } catch {
    return trackingFailed(pending)
  }

  const sessions = { ...currentState?.sessions }
  const currentRecord = sessions[pending.audienceKey]
  const existingExposures =
    currentRecord?.nativeSessionId === nativeSessionId ? currentRecord.exposures : []
  const exposures = mergeExposureRecords(existingExposures, pending.exposures)
  if (exposures.length > MAX_TRACKED_MEMORY_EXPOSURES) {
    delete sessions[pending.audienceKey]
    const baseFloor =
      currentState?.replayFloor != null || pending.replayFloor != null
        ? Math.max(currentState?.replayFloor ?? 0, pending.replayFloor ?? 0)
        : null
    try {
      await pending.store.write(pending.threadId, pending.agentId, {
        replayFloor: replayFloorFor(pending.db, pending.threadId, baseFloor, pending.nowMs),
        sessions
      })
    } catch {
      markMemorySessionTrackingFailed(pending.threadId, pending.agentId, pending.audienceKey)
    }

    return 'failed'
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
      replayFloor: currentState?.replayFloor ?? pending.persistedReplayFloor,
      sessions: { ...sessions, [pending.audienceKey]: record }
    })
  } catch {
    return trackingFailed(pending)
  }

  pending.committed = true
  pending.committedSessionId = nativeSessionId
  clearMemorySessionTrackingFailed(pending.threadId, pending.agentId, pending.audienceKey)
  return 'recorded'
}

export async function recordTurnNativeSession(
  turnKey: string | undefined,
  nativeSessionId: string
): Promise<boolean> {
  return (await recordTurnNativeSessionOutcome(turnKey, nativeSessionId)) === 'recorded'
}

export async function recordResumedTurnSessionOutcome(
  turnKey: string | undefined,
  resumeHandle: SessionHandle | undefined
): Promise<MemorySessionTrackingOutcome> {
  if (!resumeHandle) {
    return 'skipped'
  }

  return recordTurnNativeSessionOutcome(turnKey, resumeHandle.nativeSessionId)
}

export async function recordResumedTurnSession(
  turnKey: string | undefined,
  resumeHandle: SessionHandle | undefined
): Promise<boolean> {
  return (await recordResumedTurnSessionOutcome(turnKey, resumeHandle)) === 'recorded'
}

export async function trackResumedSessionBeforeEngine(
  turnKey: string | undefined,
  resumeHandle: SessionHandle | undefined
): Promise<void> {
  const outcome = await recordResumedTurnSessionOutcome(turnKey, resumeHandle)
  if (outcome === 'failed') {
    throw new Error('Failed to track memory exposures before resuming the native session.')
  }
}

export async function trackNativeSession(
  turnKey: string | undefined,
  nativeSessionId: string
): Promise<void> {
  const outcome = await recordTurnNativeSessionOutcome(turnKey, nativeSessionId)
  if (outcome === 'failed') {
    throw new Error('Failed to track memory exposures for the native session.')
  }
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
