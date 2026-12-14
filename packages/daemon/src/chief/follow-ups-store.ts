import { join } from 'node:path'
import { chiefPrivateDir, type CowooPaths } from '../paths/cowoo-paths.js'
import {
  assertProfileAccess,
  atomicWriteText,
  containsCredential,
  contentVersion,
  readTextFile,
  withFileLock,
  type ProfileActor
} from './profile-file-access.js'

export interface FollowUpsSnapshot {
  readonly content: string
  readonly version: string
}

export type FollowUpsWriteResult =
  | { readonly status: 'saved'; readonly version: string }
  | { readonly status: 'conflict'; readonly current: FollowUpsSnapshot }
  | { readonly status: 'rejected'; readonly reason: 'credential' }

// Chief-private FOLLOW_UPS.md. Lives outside the agent memory dir so generic memory
// tooling (list/delete topic, distillation) can neither see nor remove it.
export class FollowUpsStore {
  private readonly file: string

  constructor(paths: CowooPaths) {
    this.file = join(chiefPrivateDir(paths), 'FOLLOW_UPS.md')
  }

  async read(actor: ProfileActor): Promise<FollowUpsSnapshot> {
    assertProfileAccess(actor, 'private')
    const content = await readTextFile(this.file)
    return { content: content ?? '', version: contentVersion(content) }
  }

  /** Writes only if the file is still at `expectedVersion`; otherwise returns the latest content to merge. */
  async write(
    actor: ProfileActor,
    content: string,
    expectedVersion: string
  ): Promise<FollowUpsWriteResult> {
    assertProfileAccess(actor, 'private')
    if (containsCredential(content)) return { status: 'rejected', reason: 'credential' }
    return withFileLock(this.file, async () => {
      const current = await readTextFile(this.file)
      if (contentVersion(current) !== expectedVersion) {
        return {
          status: 'conflict',
          current: { content: current ?? '', version: contentVersion(current) }
        }
      }
      await atomicWriteText(this.file, content)
      return { status: 'saved', version: contentVersion(content) }
    })
  }

  /** Serialized read-modify-write for Chief/patrol updates; the user's latest text always wins as the base. */
  async update(
    actor: ProfileActor,
    mutate: (current: string) => string
  ): Promise<FollowUpsWriteResult> {
    assertProfileAccess(actor, 'private')
    return withFileLock(this.file, async () => {
      const current = await readTextFile(this.file)
      const next = mutate(current ?? '')
      if (containsCredential(next)) return { status: 'rejected', reason: 'credential' }
      await atomicWriteText(this.file, next)
      return { status: 'saved', version: contentVersion(next) }
    })
  }
}

/** When a stale writer loses a race and the intent cannot be merged, keep both sides for the user to resolve. */
export function keepBothFollowUps(latest: string, attempted: string): string {
  if (latest === attempted) return latest
  return `${latest.replace(/\n*$/, '\n')}\n<!-- Conflicting edit kept for review; ask the user which to keep -->\n${attempted}`
}
