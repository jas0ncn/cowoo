import type { DatabaseSync } from 'node:sqlite'
import type { DaemonWsEvent } from '@cowoo/shared'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { importLegacyAgentMemory } from '../agents/agent-memory-importer.js'
import { MemoryStore } from '../memory/memory-store.js'
import { FileMemorySessionStateStore } from '../memory/memory-session-state-store.js'
import { importOwnerProfile } from '../woo/import-owner-profile.js'
import { importLegacyMemories } from '../woo/import-legacy-memories.js'
import { CandidateObservations } from '../woo/candidate-observations.js'
import { WooMemoryLearning } from '../woo/woo-memory-learning.js'
import { UserProfileService, type ProfileReviewModel } from '../memory/user-profile-service.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'

export interface MemoryRuntimeOptions {
  readonly profileModel?: () => ProfileReviewModel | undefined
  readonly profileDebounceMs?: number
  readonly profileMaintenanceMs?: number
  readonly now?: () => number
}

export async function prepareMemoryRuntime(
  db: DatabaseSync,
  paths: CowooPaths,
  options: MemoryRuntimeOptions = {}
) {
  let publish: ((event: DaemonWsEvent) => void) | undefined
  const memories = new MemoryStore(db, Date.now, (event) => publish?.(event))
  const memoryStore = new AgentMemoryStore(paths, { db, memoryStore: memories })
  let ownerImportFailed = false
  try {
    await importOwnerProfile(db, paths)
    importLegacyMemories(db, memories)
  } catch {
    // Preserve the source and retry at startup. Never expose a rejected legacy snapshot.
    ownerImportFailed = true
  }
  const { failures } = await importLegacyAgentMemory({ db, paths, memoryStore: memories })
  const learning = new WooMemoryLearning(db, memories)
  const userProfile = new UserProfileService({
    db,
    memories,
    model: () => options.profileModel?.(),
    now: options.now,
    debounceMs: options.profileDebounceMs,
    maintenanceMs: options.profileMaintenanceMs,
    changed: () => publish?.({ kind: 'memories_changed' })
  })
  memories.setMutationObserver((mutation) => userProfile.onMemoryMutation(mutation))
  return {
    memories,
    memoryStore,
    memoryReader: memories,
    memorySessionState: new FileMemorySessionStateStore(paths),
    observations: new CandidateObservations(db, memories, learning),
    learning,
    userProfile,
    importReport: { ownerImportFailed, failures },
    connect(broadcast: (event: DaemonWsEvent) => void) {
      publish = broadcast
    }
  }
}
export type MemoryRuntime = Awaited<ReturnType<typeof prepareMemoryRuntime>>
