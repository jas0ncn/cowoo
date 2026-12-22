import { memoryAudienceKey } from './memory-audience.js'
import { profileRemoved } from './memory-session-rules.js'
import type {
  MemorySessionDecision,
  MemorySessionInvalidationReason,
  MemoryTurnPolicyInput
} from './memory-session-policy-types.js'
import {
  MAX_TRACKED_MEMORY_EXPOSURES,
  dbHandleMatchesTrackedSession,
  exposureRecords,
  exposureStillVisible,
  isAudienceStillValid,
  legacySessionVerified,
  mergeExposureRecords,
  recordHasPrivateProfileContent,
  replayFloorFor
} from './memory-session-rules.js'
import {
  clearMemorySessionTrackingFailed,
  hasMemorySessionTrackingFailed
} from './memory-session-tracking.js'
import {
  readMemorySessionState,
  validMemorySessionRecord,
  type MemoryExposureRecord,
  type MemorySessionRecord
} from './memory-session-state-store.js'

interface PolicyContext {
  readonly input: MemoryTurnPolicyInput
  readonly nowMs: number
  readonly audienceKey: string
  sessions: Record<string, MemorySessionRecord>
  replayFloor: number | null
  invalidated: boolean
  invalidationReason: MemorySessionInvalidationReason | null
  resumeHandle?: MemorySessionDecision['resumeHandle']
  forkAllowed: boolean
  lineageExposures: MemoryExposureRecord[]
  persistFailed: boolean
  rejectedSessionIds: Set<string>
}

export interface MemoryPolicyEvaluation {
  readonly decision: MemorySessionDecision
  readonly persistedReplayFloor: number | null
  readonly pendingExposures: readonly MemoryExposureRecord[]
  readonly commitSession: boolean
  readonly rejectedSessionIds: readonly string[]
}

function failClosed(
  context: PolicyContext,
  reason: MemorySessionInvalidationReason,
  options: { readonly floor: boolean; readonly clearRecord: boolean }
): void {
  context.invalidated = true
  context.invalidationReason = reason
  context.resumeHandle = undefined
  context.forkAllowed = false
  context.lineageExposures = []
  if (context.input.legacyResumeHandle) {
    context.rejectedSessionIds.add(context.input.legacyResumeHandle.nativeSessionId)
  }

  if (options.clearRecord) {
    const tracked = context.sessions[context.audienceKey]
    if (tracked) context.rejectedSessionIds.add(tracked.nativeSessionId)
    if (context.input.forkHandle)
      context.rejectedSessionIds.add(context.input.forkHandle.nativeSessionId)
    delete context.sessions[context.audienceKey]
  }

  if (options.floor) {
    context.replayFloor = replayFloorFor(
      context.input.db,
      context.input.threadId,
      context.replayFloor,
      context.nowMs
    )
  }
}

async function persistPolicyState(context: PolicyContext): Promise<boolean> {
  try {
    await context.input.stateStore.write(context.input.threadId, context.input.agentId, {
      replayFloor: context.replayFloor,
      sessions: context.sessions
    })
    context.persistFailed = false
    return true
  } catch {
    context.persistFailed = true
    return false
  }
}

function validateLineage(
  context: PolicyContext,
  record: MemorySessionRecord
): MemoryExposureRecord[] | null {
  for (const exposure of record.exposures) {
    if (!exposureStillVisible(context.input.reader, context.input.actor, exposure)) {
      failClosed(context, 'memory_unavailable', { floor: true, clearRecord: true })
      return null
    }
  }

  if (profileRemoved(record, context.input.profileFingerprint)) {
    failClosed(context, 'profile_removed', { floor: true, clearRecord: true })
    return null
  }

  if (context.replayFloor !== null && record.committedAt < context.replayFloor) {
    failClosed(context, 'memory_unavailable', { floor: true, clearRecord: true })
    return null
  }

  const merged = mergeExposureRecords(record.exposures, exposureRecords(context.input.exposures))
  if (merged.length > MAX_TRACKED_MEMORY_EXPOSURES) {
    failClosed(context, 'exposure_limit', { floor: true, clearRecord: true })
    return null
  }

  return merged
}

async function resolveTrackedRecord(
  context: PolicyContext,
  record: MemorySessionRecord
): Promise<void> {
  const { input } = context
  if (!validMemorySessionRecord(record)) {
    context.persistFailed = true
    failClosed(context, 'session_state_unavailable', { floor: true, clearRecord: true })
    return
  }

  const forkLineage =
    input.forkHandle &&
    !input.legacyResumeHandle &&
    input.forkHandle.nativeSessionId === record.nativeSessionId &&
    input.forkHandle.transport === input.agent.transport &&
    input.forkHandle.engine === input.agent.engine
  if (!forkLineage) {
    if (!input.legacyResumeHandle) {
      const hasContent = record.exposures.length > 0 || recordHasPrivateProfileContent(record)
      failClosed(context, 'native_session_missing', {
        floor: hasContent,
        clearRecord: true
      })
      await persistPolicyState(context)
      return
    }

    const handleMatchesRecord = record.nativeSessionId === input.legacyResumeHandle.nativeSessionId
    const handleMatchesOtherSession =
      !handleMatchesRecord &&
      dbHandleMatchesTrackedSession(context.sessions, input.legacyResumeHandle, input.agent)
    if (!handleMatchesRecord && !handleMatchesOtherSession) {
      failClosed(context, 'native_session_mismatch', { floor: true, clearRecord: true })
      await persistPolicyState(context)
      return
    }
  }

  if (record.transport !== input.agent.transport || record.engine !== input.agent.engine) {
    failClosed(context, 'engine_changed', {
      floor: record.exposures.length > 0 || recordHasPrivateProfileContent(record),
      clearRecord: true
    })
    await persistPolicyState(context)
    return
  }

  const merged = validateLineage(context, record)
  if (!merged) {
    await persistPolicyState(context)
    return
  }

  context.lineageExposures = merged
  if (forkLineage) {
    context.forkAllowed = true
    context.resumeHandle = undefined
  } else {
    context.resumeHandle = {
      transport: record.transport,
      engine: record.engine,
      nativeSessionId: record.nativeSessionId
    }
    context.forkAllowed = input.allowLegacyHandle
  }
}

async function resolveStateMissing(context: PolicyContext): Promise<void> {
  const { input } = context
  if (input.forkHandle) {
    failClosed(context, 'fork_lineage_unavailable', { floor: true, clearRecord: true })
    await persistPolicyState(context)
    return
  }

  if (!input.legacyResumeHandle) {
    context.lineageExposures = exposureRecords(input.exposures)
    return
  }

  if (legacyHandleVerifiedForInput(context)) {
    context.resumeHandle = input.legacyResumeHandle
    context.lineageExposures = exposureRecords(input.exposures)
    return
  }

  failClosed(context, 'session_state_unavailable', { floor: true, clearRecord: true })
  await persistPolicyState(context)
}

function legacyHandleVerifiedForInput(context: PolicyContext): boolean {
  const { input } = context
  return Boolean(
    context.replayFloor === null &&
    input.legacyResumeHandle &&
    input.allowLegacyHandle &&
    input.legacyResumeHandle.transport === input.agent.transport &&
    input.legacyResumeHandle.engine === input.agent.engine &&
    legacySessionVerified(
      input.db,
      input.threadId,
      input.agentId,
      input.legacyResumeHandle.nativeSessionId
    )
  )
}

async function resolveNoRecord(context: PolicyContext): Promise<void> {
  const { input } = context
  if (input.forkHandle) {
    failClosed(context, 'fork_lineage_unavailable', { floor: true, clearRecord: true })
    await persistPolicyState(context)
    return
  }

  if (input.legacyResumeHandle) {
    if (legacyHandleVerifiedForInput(context)) {
      context.resumeHandle = input.legacyResumeHandle
      context.lineageExposures = exposureRecords(input.exposures)
      return
    }

    if (!dbHandleMatchesTrackedSession(context.sessions, input.legacyResumeHandle, input.agent)) {
      failClosed(context, 'session_state_unavailable', { floor: true, clearRecord: true })
      await persistPolicyState(context)
      return
    }

    context.forkAllowed = input.allowLegacyHandle
  }

  context.lineageExposures = exposureRecords(input.exposures)
}

async function resetFailedTracking(context: PolicyContext): Promise<void> {
  const { input } = context
  const read = await readMemorySessionState(input.stateStore, input.threadId, input.agentId)
  if (read.kind === 'damaged' || read.kind === 'unreadable') {
    context.replayFloor = replayFloorFor(input.db, input.threadId, null, context.nowMs)
    context.persistFailed = true
    failClosed(context, 'session_state_unavailable', { floor: false, clearRecord: false })
    return
  }

  if (read.kind === 'ok' && read.state) {
    context.sessions = { ...read.state.sessions }
    context.replayFloor = read.state.replayFloor
  }

  failClosed(context, 'session_state_unavailable', { floor: true, clearRecord: true })
  if (await persistPolicyState(context)) {
    clearMemorySessionTrackingFailed(input.threadId, input.agentId, context.audienceKey)
  }
}

async function evaluatePolicy(context: PolicyContext): Promise<void> {
  const { input } = context
  if (hasMemorySessionTrackingFailed(input.threadId, input.agentId, context.audienceKey)) {
    await resetFailedTracking(context)
    return
  }

  const read = await readMemorySessionState(input.stateStore, input.threadId, input.agentId)
  if (read.kind === 'damaged' || read.kind === 'unreadable') {
    context.replayFloor = replayFloorFor(input.db, input.threadId, null, context.nowMs)
    context.persistFailed = true
    failClosed(context, 'session_state_unavailable', { floor: false, clearRecord: false })
    return
  }

  if (read.kind === 'ok' && read.state) {
    context.sessions = { ...read.state.sessions }
    context.replayFloor = read.state.replayFloor
  }

  if (!isAudienceStillValid(input.db, input.audience)) {
    const hasRecord = Boolean(context.sessions[context.audienceKey])
    if (hasRecord || (input.allowLegacyHandle && input.legacyResumeHandle)) {
      failClosed(context, 'membership_changed', { floor: true, clearRecord: true })
      if (read.kind === 'ok') {
        await persistPolicyState(context)
      } else {
        context.persistFailed = true
      }
    } else {
      context.forkAllowed = false
    }

    return
  }

  // A background batch can concern a different project even when the audience key matches.
  if (isBackgroundWooAudience(input.audience.kind)) {
    context.forkAllowed = false
    return
  }

  if (read.kind === 'missing') return resolveStateMissing(context)
  const record = context.sessions[context.audienceKey]
  return record ? resolveTrackedRecord(context, record) : resolveNoRecord(context)
}

const isBackgroundWooAudience = (kind: MemoryTurnPolicyInput['audience']['kind']) =>
  kind === 'woo-briefing' || kind === 'woo-report' || kind === 'woo-patrol'

export async function evaluateMemorySessionPolicy(
  input: MemoryTurnPolicyInput
): Promise<MemoryPolicyEvaluation> {
  const nowMs = input.now()
  const context: PolicyContext = {
    input,
    nowMs,
    audienceKey: memoryAudienceKey(input.audience),
    sessions: {},
    replayFloor: null,
    invalidated: false,
    invalidationReason: null,
    forkAllowed: input.allowLegacyHandle,
    lineageExposures: [],
    persistFailed: false,
    rejectedSessionIds: new Set()
  }
  await evaluatePolicy(context)
  const pendingExposures =
    context.lineageExposures.length > 0
      ? context.lineageExposures
      : exposureRecords(input.exposures)
  const decisionReplayFloor =
    context.replayFloor ??
    (context.resumeHandle || input.allowLegacyHandle
      ? null
      : replayFloorFor(input.db, input.threadId, null, nowMs))
  const decision: MemorySessionDecision = {
    audienceKey: context.audienceKey,
    ...(context.resumeHandle ? { resumeHandle: context.resumeHandle } : {}),
    forkAllowed: context.forkAllowed,
    replayFloor: decisionReplayFloor,
    invalidated: context.invalidated,
    invalidationReason: context.invalidationReason,
    memoryEpoch: input.memoryEpoch,
    profileVersion: input.profileVersion,
    nowMs
  }
  const canCommit =
    input.audience.kind !== 'unknown-external' &&
    !isBackgroundWooAudience(input.audience.kind) &&
    !context.persistFailed
  return {
    decision,
    persistedReplayFloor: context.replayFloor,
    pendingExposures,
    commitSession: canCommit,
    rejectedSessionIds: [...context.rejectedSessionIds]
  }
}
