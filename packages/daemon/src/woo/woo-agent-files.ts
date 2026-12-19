import { WOO_AGENT_ID } from '@cowoo/shared'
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
export const WOO_MEMORY_AGENT = {
  id: WOO_AGENT_ID,
  scope: 'global' as const,
  projectId: null
}

export type WooAgentFile = 'identity' | 'memory'

export type WooAgentFileWriteResult =
  | { readonly status: 'saved'; readonly version: string }
  | { readonly status: 'conflict'; readonly currentVersion: string; readonly current: string }
  | { readonly status: 'rejected'; readonly reason: 'credential' }

/** Owner-editable IDENTITY.md (role prompt) and Woo-private MEMORY.md index. */
export class WooAgentFiles {
  constructor(private readonly store: AgentMemoryStore) {}

  async read(actor: ProfileActor, file: WooAgentFile) {
    assertProfileAccess(actor, 'private')
    const raw = await this.snapshot(file)
    return { content: raw ?? '', version: contentVersion(raw) }
  }

  async write(
    actor: ProfileActor,
    file: WooAgentFile,
    content: string,
    expectedVersion: string
  ): Promise<WooAgentFileWriteResult> {
    assertProfileAccess(actor, 'private')
    if (containsCredential(content)) return { status: 'rejected', reason: 'credential' }
    return withFileLock(`woo-agent-${file}`, async () => {
      const current = await this.snapshot(file)
      const currentVersion = contentVersion(current)
      if (currentVersion !== expectedVersion) {
        return { status: 'conflict', currentVersion, current: current ?? '' }
      }
      if (file === 'identity') await this.store.writeIdentity(WOO_MEMORY_AGENT, content)
      else await this.store.writeMemoryIndex(WOO_MEMORY_AGENT, content)
      return { status: 'saved', version: contentVersion(content) }
    })
  }

  private snapshot(file: WooAgentFile): Promise<string | null> {
    return file === 'identity'
      ? this.store.readIdentitySnapshot(WOO_MEMORY_AGENT)
      : this.store.readMemoryIndexSnapshot(WOO_MEMORY_AGENT)
  }
}
