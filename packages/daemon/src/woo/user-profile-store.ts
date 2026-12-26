import type { DatabaseSync } from 'node:sqlite'
import {
  assertProfileAccess,
  containsCredential,
  contentVersion,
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

export class UserProfileStore {
  constructor(readonly db: DatabaseSync) {}

  private snapshot(): UserProfileSnapshot | null {
    const row = this.db.prepare('SELECT shared_notes FROM woo_preferences WHERE id=1').get()
    if (typeof row?.shared_notes !== 'string') return null
    const content = row.shared_notes
    return { content, version: contentVersion(content), measure: measureUserProfile(content) }
  }

  async readEffective(actor: ProfileActor) {
    assertProfileAccess(actor, 'read-shared')
    return this.snapshot()
  }

  async readForEdit(actor: ProfileActor) {
    assertProfileAccess(actor, 'write-shared')
    const effective = this.snapshot()
    return {
      content: effective?.content ?? '',
      version: effective?.version ?? contentVersion(null),
      draft: await this.readDraft(actor),
      effective
    }
  }

  async readDraft(actor: ProfileActor) {
    assertProfileAccess(actor, 'write-shared')
    const row = this.db.prepare('SELECT draft FROM woo_preferences WHERE id=1').get()
    return typeof row?.draft === 'string' ? row.draft : null
  }

  async update(
    actor: ProfileActor,
    mutate: (current: string) => string
  ): Promise<UserProfileWriteResult> {
    assertProfileAccess(actor, 'write-shared')
    const current = this.snapshot()
    return this.write(actor, mutate(current?.content ?? ''), {
      expectedVersion: current?.version ?? contentVersion(null)
    })
  }

  async write(
    actor: ProfileActor,
    raw: string,
    options: { readonly expectedVersion?: string } = {}
  ): Promise<UserProfileWriteResult> {
    assertProfileAccess(actor, 'write-shared')
    const content = normalizeProfileText(raw)
    if (containsCredential(content)) return { status: 'rejected', reason: 'credential' }
    const measure = measureUserProfile(content)
    const current = this.snapshot()
    const currentVersion = current?.version ?? contentVersion(null)
    if (options.expectedVersion !== undefined && options.expectedVersion !== currentVersion)
      return { status: 'conflict', currentVersion }
    if (measure.overLimit && actor.kind !== 'owner') return { status: 'needs_compaction', measure }
    const result = measure.overLimit
      ? this.db
          .prepare('UPDATE woo_preferences SET draft=? WHERE id=1 AND shared_notes IS ?')
          .run(content, current?.content ?? null)
      : this.db
          .prepare(
            'UPDATE woo_preferences SET shared_notes=?, draft=CASE WHEN ? THEN NULL ELSE draft END WHERE id=1 AND shared_notes IS ?'
          )
          .run(content, Number(actor.kind === 'owner'), current?.content ?? null)
    if (!result.changes)
      return {
        status: 'conflict',
        currentVersion: this.snapshot()?.version ?? contentVersion(null)
      }
    if (measure.overLimit) return { status: 'draft', measure }
    return { status: 'saved', version: contentVersion(content), measure }
  }
}
