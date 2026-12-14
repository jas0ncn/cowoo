import { CHIEF_AGENT_ID } from '@cowoo/shared'
import type { AgentMemoryStore } from '../agents/agent-memory-store.js'
import {
  assertProfileAccess,
  containsCredential,
  contentVersion,
  withFileLock,
  type ProfileActor
} from './profile-file-access.js'

// Fixed global scope so the desktop editor and the turn runner always resolve the same files:
// <root>/agents/cowoo-chief/IDENTITY.md and <root>/agents/cowoo-chief/memory/MEMORY.md.
// (A 'builtin' scope would fall back to the hidden storage project's dir depending on disk state.)
export const CHIEF_MEMORY_AGENT = {
  id: CHIEF_AGENT_ID,
  scope: 'global' as const,
  projectId: null
}

export type ChiefAgentFile = 'identity' | 'memory'

export type ChiefAgentFileWriteResult =
  | { readonly status: 'saved'; readonly version: string }
  | { readonly status: 'conflict'; readonly currentVersion: string; readonly current: string }
  | { readonly status: 'rejected'; readonly reason: 'credential' }

/** Owner-editable IDENTITY.md (role prompt) and Chief-private MEMORY.md index. */
export class ChiefAgentFiles {
  constructor(private readonly store: AgentMemoryStore) {}

  async read(actor: ProfileActor, file: ChiefAgentFile) {
    assertProfileAccess(actor, 'private')
    const raw = await this.snapshot(file)
    return { content: raw ?? '', version: contentVersion(raw) }
  }

  async write(
    actor: ProfileActor,
    file: ChiefAgentFile,
    content: string,
    expectedVersion: string
  ): Promise<ChiefAgentFileWriteResult> {
    assertProfileAccess(actor, 'private')
    if (containsCredential(content)) return { status: 'rejected', reason: 'credential' }
    return withFileLock(`chief-agent-${file}`, async () => {
      const current = await this.snapshot(file)
      const currentVersion = contentVersion(current)
      if (currentVersion !== expectedVersion) {
        return { status: 'conflict', currentVersion, current: current ?? '' }
      }
      if (file === 'identity') await this.store.writeIdentity(CHIEF_MEMORY_AGENT, content)
      else await this.store.writeMemoryIndex(CHIEF_MEMORY_AGENT, content)
      return { status: 'saved', version: contentVersion(content) }
    })
  }

  private snapshot(file: ChiefAgentFile): Promise<string | null> {
    return file === 'identity'
      ? this.store.readIdentitySnapshot(CHIEF_MEMORY_AGENT)
      : this.store.readMemoryIndexSnapshot(CHIEF_MEMORY_AGENT)
  }
}
