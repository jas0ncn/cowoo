import { join } from 'node:path'
import { userProfileDir, type CowooPaths } from '../paths/cowoo-paths.js'
import {
  assertProfileAccess,
  atomicWriteText,
  containsCredential,
  contentVersion,
  readTextFile,
  withFileLock,
  type ProfileActor
} from './profile-file-access.js'
import {
  measureUserProfile,
  normalizeProfileText,
  type UserProfileMeasure
} from './user-profile-limits.js'

export type UserProfileWriteResult =
  | { readonly status: 'saved'; readonly version: string; readonly measure: UserProfileMeasure }
  | { readonly status: 'draft'; readonly measure: UserProfileMeasure } // owner edit over the limit
  | { readonly status: 'needs_compaction'; readonly measure: UserProfileMeasure } // automatic update over the limit
  | { readonly status: 'conflict'; readonly currentVersion: string }
  | { readonly status: 'rejected'; readonly reason: 'credential' }

export interface UserProfileSnapshot {
  readonly content: string
  readonly version: string
  readonly measure: UserProfileMeasure
}

// Global USER.md: only content within the hard limits ever becomes effective. Over-limit owner
// edits are kept as a draft; the last valid file keeps being injected. Never truncates.
export class UserProfileStore {
  private readonly file: string
  private readonly draftFile: string
  private readonly lastValidFile: string

  constructor(paths: CowooPaths) {
    const dir = userProfileDir(paths)
    this.file = join(dir, 'USER.md')
    this.draftFile = join(dir, 'USER.draft.md')
    this.lastValidFile = join(dir, '.USER.last-valid.md')
  }

  /** Effective (valid) content, or null when none exists. Also used for prompt injection. */
  async readEffective(actor: ProfileActor): Promise<UserProfileSnapshot | null> {
    assertProfileAccess(actor, 'read-shared')
    return this.loadEffective()
  }

  /** Editor view: the raw file (may be over-limit if hand-edited) with the version write() checks against. */
  async readForEdit(actor: ProfileActor): Promise<{
    readonly content: string
    readonly version: string
    readonly draft: string | null
    readonly effective: UserProfileSnapshot | null
  }> {
    assertProfileAccess(actor, 'write-shared')
    const raw = await readTextFile(this.file)
    return {
      content: raw === null ? '' : normalizeProfileText(raw),
      version: contentVersion(raw),
      draft: await readTextFile(this.draftFile),
      effective: await this.loadEffective()
    }
  }

  async readDraft(actor: ProfileActor): Promise<string | null> {
    assertProfileAccess(actor, 'write-shared')
    return readTextFile(this.draftFile)
  }

  async write(
    actor: ProfileActor,
    content: string,
    options: { readonly expectedVersion?: string } = {}
  ): Promise<UserProfileWriteResult> {
    assertProfileAccess(actor, 'write-shared')
    return withFileLock(this.file, () => this.writeLocked(actor, content, options.expectedVersion))
  }

  /** Atomic read-modify-write used by Chief automation; the mutator sees only effective content. */
  async update(
    actor: ProfileActor,
    mutate: (current: string) => string
  ): Promise<UserProfileWriteResult> {
    assertProfileAccess(actor, 'write-shared')
    return withFileLock(this.file, async () => {
      const current = await this.loadEffective()
      return this.writeLocked(actor, mutate(current?.content ?? ''), current?.version)
    })
  }

  private async loadEffective(): Promise<UserProfileSnapshot | null> {
    for (const file of [this.file, this.lastValidFile]) {
      const raw = await readTextFile(file)
      if (raw === null) continue
      const content = normalizeProfileText(raw)
      const measure = measureUserProfile(content)
      if (!measure.overLimit) return { content, version: contentVersion(raw), measure }
    }
    return null
  }

  private async writeLocked(
    actor: ProfileActor,
    raw: string,
    expectedVersion: string | undefined
  ): Promise<UserProfileWriteResult> {
    if (expectedVersion !== undefined) {
      const current = contentVersion(await readTextFile(this.file))
      if (current !== expectedVersion) return { status: 'conflict', currentVersion: current }
    }
    const content = normalizeProfileText(raw)
    if (containsCredential(content)) return { status: 'rejected', reason: 'credential' }
    const measure = measureUserProfile(content)
    if (measure.overLimit) {
      if (actor.kind === 'owner') {
        await atomicWriteText(this.draftFile, content)
        return { status: 'draft', measure }
      }
      return { status: 'needs_compaction', measure }
    }
    await atomicWriteText(this.file, content)
    await atomicWriteText(this.lastValidFile, content)
    return { status: 'saved', version: contentVersion(content), measure }
  }
}
