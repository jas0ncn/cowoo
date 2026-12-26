import type { DatabaseSync } from 'node:sqlite'
import type { Agent } from '@cowoo/shared'
import type { SessionHandle } from '@cowoo/agent-engine'
import type { MemoryAudience } from './memory-audience.js'
import type { MemoryExposure } from './memory-context-types.js'
import type { MemoryReader, MemoryReaderStore } from './memory-reader.js'
import { validAgent, validProject } from './memory-reader.js'
import {
  emptyMemoryProfileFingerprint,
  profileFingerprintRemoved,
  type MemoryProfileFingerprint
} from './memory-profile-fingerprint.js'
import type { MemoryExposureRecord, MemorySessionRecord } from './memory-session-state-store.js'

export const MAX_TRACKED_MEMORY_EXPOSURES = 256

export function isAudienceStillValid(db: DatabaseSync, audience: MemoryAudience): boolean {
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

export function replayFloorFor(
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

export function exposureRecords(exposures: readonly MemoryExposure[]): MemoryExposureRecord[] {
  return exposures.map(({ id, revision, shared, projectId }) => ({
    id,
    revision,
    ...(shared ? { shared: true } : {}),
    ...(projectId ? { projectId } : {})
  }))
}

function exposureKey(exposure: MemoryExposureRecord): string {
  return `${exposure.id}\u0000${exposure.revision}\u0000${exposure.projectId ?? ''}`
}

export function mergeExposureRecords(
  previous: readonly MemoryExposureRecord[],
  current: readonly MemoryExposureRecord[]
): MemoryExposureRecord[] {
  const merged = new Map<string, MemoryExposureRecord>()
  for (const exposure of [...previous, ...current]) {
    const key = exposureKey(exposure)
    const existing = merged.get(key)
    merged.set(key, {
      id: exposure.id,
      revision: exposure.revision,
      ...(exposure.shared || existing?.shared ? { shared: true } : {}),
      ...(exposure.projectId ? { projectId: exposure.projectId } : {})
    })
  }

  return [...merged.values()]
}

function actorForExposure(
  actor: MemoryReader,
  exposure: MemoryExposureRecord
): MemoryReader | null {
  if (!exposure.projectId) {
    return actor
  }

  if (actor.role === 'woo') {
    return { role: 'woo', projectId: exposure.projectId }
  }

  if (actor.role === 'agent' && actor.projectId !== exposure.projectId) {
    return null
  }

  return actor
}

export function exposureStillVisible(
  reader: MemoryReaderStore,
  actor: MemoryReader,
  exposure: MemoryExposureRecord
): boolean {
  const scopedActor = actorForExposure(actor, exposure)
  if (scopedActor && reader.stillVisible(scopedActor, exposure)) {
    return true
  }

  if (exposure.projectId && actor.role === 'woo' && actor.projectId === undefined) {
    return reader.stillVisible(actor, exposure)
  }

  return false
}

export function profileRemoved(
  record: MemorySessionRecord,
  current: MemoryProfileFingerprint | null | undefined
): boolean {
  if (!record.profileFingerprint) {
    return false
  }

  return profileFingerprintRemoved(
    record.profileFingerprint,
    current ?? emptyMemoryProfileFingerprint()
  )
}

export function legacySessionVerified(
  db: DatabaseSync,
  threadId: string,
  agentId: string,
  nativeSessionId: string
): boolean {
  const migration = db
    .prepare('SELECT applied_at FROM schema_migrations WHERE version = 57')
    .get() as { applied_at?: number } | undefined
  if (typeof migration?.applied_at !== 'number') {
    return false
  }

  const session = db
    .prepare(
      `SELECT updated_at FROM thread_agent_sessions
       WHERE thread_id = ? AND agent_id = ? AND native_session_id = ?`
    )
    .get(threadId, agentId, nativeSessionId) as { updated_at?: number } | undefined
  return typeof session?.updated_at === 'number' && session.updated_at < migration.applied_at
}

export function dbHandleMatchesTrackedSession(
  sessions: Readonly<Record<string, MemorySessionRecord>>,
  handle: SessionHandle,
  agent: Pick<Agent, 'engine' | 'transport'>
): boolean {
  return Object.values(sessions).some(
    (record) =>
      record.nativeSessionId === handle.nativeSessionId &&
      record.transport === handle.transport &&
      record.engine === handle.engine &&
      record.transport === agent.transport &&
      record.engine === agent.engine
  )
}

export function recordHasPrivateProfileContent(
  record: MemorySessionRecord,
  fingerprint?: MemoryProfileFingerprint
): boolean {
  const item = fingerprint ?? record.profileFingerprint
  return Boolean(
    item && (item.structuredSensitiveHash !== null || item.sharedLineHashes.length > 0)
  )
}
