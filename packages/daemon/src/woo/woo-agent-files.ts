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
// <root>/agents/cowoo-chief/IDENTITY.md.
// (A 'builtin' scope would fall back to the hidden storage project's dir depending on disk state.)
export const WOO_MEMORY_AGENT = {
  id: WOO_AGENT_ID,
  scope: 'global' as const,
  projectId: null
}

export type WooAgentFile = 'identity'

export type WooAgentFileWriteResult =
  | { readonly status: 'saved'; readonly version: string }
  | { readonly status: 'conflict'; readonly currentVersion: string; readonly current: string }
  | { readonly status: 'rejected'; readonly reason: 'credential' }

/** Owner-editable IDENTITY.md (role prompt). */
export class WooAgentFiles {
  constructor(private readonly store: AgentMemoryStore) {}

  async read(actor: ProfileActor, _file: WooAgentFile) {
    assertProfileAccess(actor, 'private')
    const raw = await this.store.readIdentitySnapshot(WOO_MEMORY_AGENT)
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
      const current = await this.store.readIdentitySnapshot(WOO_MEMORY_AGENT)
      const currentVersion = contentVersion(current)
      if (currentVersion !== expectedVersion) {
        return { status: 'conflict', currentVersion, current: current ?? '' }
      }
      await this.store.writeIdentity(WOO_MEMORY_AGENT, content)
      return { status: 'saved', version: contentVersion(content) }
    })
  }
}
