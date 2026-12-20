import type { DatabaseSync } from 'node:sqlite'
import type { Agent } from '@cowoo/shared'
import type { SessionHandle } from '@cowoo/agent-engine'
import type { MemoryAudience } from './memory-audience.js'
import type { MemoryExposure } from './memory-context-types.js'
import type { MemoryProfileFingerprint } from './memory-profile-fingerprint.js'
import type { MemoryReader, MemoryReaderStore } from './memory-reader.js'
import type { MemorySessionStateStore } from './memory-session-state-store.js'

export type MemorySessionInvalidationReason =
  | 'memory_unavailable'
  | 'membership_changed'
  | 'engine_changed'
  | 'native_session_missing'
  | 'native_session_mismatch'
  | 'session_state_unavailable'
  | 'fork_lineage_unavailable'
  | 'exposure_limit'
  | 'profile_removed'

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
  readonly profileFingerprint?: MemoryProfileFingerprint | null
  readonly legacyResumeHandle?: SessionHandle
  readonly forkHandle?: SessionHandle
  readonly allowLegacyHandle: boolean
  readonly now: () => number
}
