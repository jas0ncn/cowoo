import type { DatabaseSync } from 'node:sqlite'
import {
  UserProfileViewSchema,
  type UserProfileManifest,
  type UserProfileProgress,
  type UserProfileView
} from '@cowoo/shared'
import { workHabits } from './work-habits.js'
import { wooPreferences } from '../woo/woo-preferences.js'
import type { MemoryExposure } from './memory-context-types.js'
import {
  EMPTY_USER_PROFILE_MANIFEST,
  hashText,
  manifestItemTexts,
  orderedManifest,
  parseUserProfileManifest,
  renderUserProfileMarkdown,
  uniqueSourceIds
} from './user-profile-renderer.js'
import {
  activeGeneralProfileSourceMap,
  manifestRefs,
  profileSourceSummaries,
  type GeneralProfileMemory
} from './user-profile-sources.js'
import { appendUserProfileHistory } from './user-profile-history.js'

export interface UserProfileRow {
  readonly markdown: string
  readonly manifestJson: string
  readonly revision: number
  readonly contentHash: string
  readonly inputHash: string
  readonly sourceEpoch: number
  readonly generatedAt: number | null
  readonly updatedAt: number | null
  readonly dirtyAt: number | null
  readonly forceAt: number | null
  readonly nextAttemptAt: number | null
  readonly lastError: string | null
}

export interface EffectiveUserProfile {
  readonly markdown: string
  readonly manifest: UserProfileManifest
  readonly revision: number
  readonly contentHash: string
  readonly itemLines: readonly string[]
  readonly exposures: readonly MemoryExposure[]
  readonly generatedAt: number | null
  readonly updatedAt: number | null
}

interface RawRow {
  markdown?: unknown
  manifest_json?: unknown
  revision?: unknown
  content_hash?: unknown
  input_hash?: unknown
  source_epoch?: unknown
  generated_at?: unknown
  updated_at?: unknown
  dirty_at?: unknown
  force_at?: unknown
  next_attempt_at?: unknown
  last_error?: unknown
}

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function readUserProfileRow(db: DatabaseSync): UserProfileRow {
  const row = db.prepare('SELECT * FROM user_profile WHERE id=1').get() as RawRow | undefined
  if (!row) {
    return {
      markdown: '',
      manifestJson: JSON.stringify(EMPTY_USER_PROFILE_MANIFEST),
      revision: 0,
      contentHash: '',
      inputHash: '',
      sourceEpoch: 0,
      generatedAt: null,
      updatedAt: null,
      dirtyAt: null,
      forceAt: null,
      nextAttemptAt: null,
      lastError: null
    }
  }
  return {
    markdown: String(row.markdown ?? ''),
    manifestJson: String(row.manifest_json ?? JSON.stringify(EMPTY_USER_PROFILE_MANIFEST)),
    revision: Number(row.revision ?? 0),
    contentHash: String(row.content_hash ?? ''),
    inputHash: String(row.input_hash ?? ''),
    sourceEpoch: Number(row.source_epoch ?? 0),
    generatedAt: nullableNumber(row.generated_at),
    updatedAt: nullableNumber(row.updated_at),
    dirtyAt: nullableNumber(row.dirty_at),
    forceAt: nullableNumber(row.force_at),
    nextAttemptAt: nullableNumber(row.next_attempt_at),
    lastError: typeof row.last_error === 'string' ? row.last_error : null
  }
}

function filterManifest(
  manifest: UserProfileManifest,
  active: ReadonlyMap<string, GeneralProfileMemory>
): { manifest: UserProfileManifest; changed: boolean } {
  let changed = false
  const sections = manifest.sections.flatMap((section) => {
    const items = section.items.flatMap((item) => {
      const valid = item.sources.every((source) => {
        const current = active.get(source.id)
        return current?.hash === source.hash && current.revision === source.revision
      })
      if (!valid) {
        changed = true
        return []
      }
      return [item]
    })
    if (items.length !== section.items.length) changed = true
    return items.length > 0 ? [{ ...section, items }] : []
  })
  return { manifest: orderedManifest({ sections }), changed }
}

export function readEffectiveUserProfile(
  db: DatabaseSync,
  now: number
): EffectiveUserProfile | null {
  const row = readUserProfileRow(db)
  const manifest = parseUserProfileManifest(row.manifestJson)
  const refs = manifestRefs(manifest)
  const active = activeGeneralProfileSourceMap(
    db,
    now,
    refs.map((ref) => ref.id)
  )
  const filtered = filterManifest(manifest, active)
  const preferences = wooPreferences(db)
  const markdown = renderUserProfileMarkdown(preferences, filtered.manifest)
  if (!markdown.trim()) return null
  const exposures: MemoryExposure[] = []
  const seen = new Set<string>()
  for (const section of filtered.manifest.sections) {
    for (const item of section.items) {
      for (const source of item.sources) {
        if (seen.has(source.id)) continue
        const current = active.get(source.id)
        if (!current) continue
        seen.add(source.id)
        exposures.push({ id: current.id, revision: current.revision })
      }
    }
  }
  return {
    markdown,
    manifest: filtered.manifest,
    revision: row.revision,
    contentHash: hashText(markdown),
    itemLines: manifestItemTexts(filtered.manifest),
    exposures,
    generatedAt: row.generatedAt,
    updatedAt: row.updatedAt
  }
}

// Metadata-only writes may advance a reference without changing the distilled fact.
export function advanceProfileReference(db: DatabaseSync, id: string, now: number): void {
  const manifest = parseUserProfileManifest(readUserProfileRow(db).manifestJson)
  const refs = manifest.sections
    .flatMap((s) => s.items.flatMap((i) => i.sources))
    .filter((r) => r.id === id)
  if (!refs.length) return
  const current = activeGeneralProfileSourceMap(db, now, [id]).get(id)
  if (!current || refs.some((r) => r.hash !== current.hash || r.revision + 1 !== current.revision))
    return
  for (const ref of refs) ref.revision = current.revision
  db.prepare('UPDATE user_profile SET manifest_json=? WHERE id=1').run(JSON.stringify(manifest))
}

export function reconcileUserProfileSources(db: DatabaseSync, now: number): boolean {
  const row = readUserProfileRow(db)
  const manifest = parseUserProfileManifest(row.manifestJson)
  const refs = manifestRefs(manifest)
  const active = activeGeneralProfileSourceMap(
    db,
    now,
    refs.map((ref) => ref.id)
  )
  const filtered = filterManifest(manifest, active)
  if (!filtered.changed) return false
  const markdown = renderUserProfileMarkdown(wooPreferences(db), filtered.manifest)
  db.prepare(
    `UPDATE user_profile SET markdown=?,manifest_json=?,content_hash=?,revision=revision+1,
      updated_at=?,dirty_at=?,force_at=?,next_attempt_at=NULL,last_error=NULL WHERE id=1`
  ).run(markdown, JSON.stringify(filtered.manifest), hashText(markdown), now, now, now)
  appendUserProfileHistory(db, readUserProfileRow(db), 'reconciled', now)
  return true
}

export function syncStructuredUserProfile(db: DatabaseSync, now: number): boolean {
  const row = readUserProfileRow(db)
  const manifest = parseUserProfileManifest(row.manifestJson)
  const markdown = renderUserProfileMarkdown(wooPreferences(db), manifest)
  const contentHash = hashText(markdown)
  if (markdown === row.markdown && contentHash === row.contentHash) return false
  db.prepare(
    `UPDATE user_profile SET markdown=?,content_hash=?,revision=revision+1,updated_at=? WHERE id=1`
  ).run(markdown, contentHash, now)
  appendUserProfileHistory(db, readUserProfileRow(db), 'preferences', now)
  return true
}

export function markUserProfileDirty(db: DatabaseSync, now: number): void {
  db.prepare(
    'UPDATE user_profile SET dirty_at=?,next_attempt_at=NULL,last_error=NULL WHERE id=1'
  ).run(now)
}

export function markUserProfileForce(db: DatabaseSync, now: number): void {
  db.prepare(
    'UPDATE user_profile SET dirty_at=?,force_at=?,next_attempt_at=NULL,last_error=NULL WHERE id=1'
  ).run(now, now)
}

export function markUserProfileFailure(
  db: DatabaseSync,
  error: string,
  nextAttemptAt: number
): void {
  db.prepare('UPDATE user_profile SET last_error=?,next_attempt_at=? WHERE id=1').run(
    error,
    nextAttemptAt
  )
}

export function clearUserProfileDirty(db: DatabaseSync): void {
  db.prepare(
    'UPDATE user_profile SET dirty_at=NULL,force_at=NULL,next_attempt_at=NULL,last_error=NULL WHERE id=1'
  ).run()
}

export function writeGeneratedUserProfile(
  db: DatabaseSync,
  input: {
    readonly manifest: UserProfileManifest
    readonly inputHash: string
    readonly sourceEpoch: number
    readonly generatedAt: number
    readonly now: number
  }
): UserProfileRow {
  const manifest = orderedManifest(input.manifest)
  const manifestJson = JSON.stringify(manifest)
  const markdown = renderUserProfileMarkdown(wooPreferences(db), manifest)
  const contentHash = hashText(markdown)
  const previous = readUserProfileRow(db)
  if (
    previous.revision > 0 &&
    previous.contentHash === contentHash &&
    previous.manifestJson === manifestJson
  ) {
    db.prepare(
      `UPDATE user_profile SET input_hash=?,source_epoch=?,generated_at=?,updated_at=?,
        dirty_at=NULL,force_at=NULL,next_attempt_at=NULL,last_error=NULL WHERE id=1`
    ).run(input.inputHash, input.sourceEpoch, input.generatedAt, input.now)
    return readUserProfileRow(db)
  }
  db.prepare(
    `UPDATE user_profile SET markdown=?,manifest_json=?,content_hash=?,revision=revision+1,
      input_hash=?,source_epoch=?,generated_at=?,updated_at=?,dirty_at=NULL,force_at=NULL,
      next_attempt_at=NULL,last_error=NULL WHERE id=1`
  ).run(
    markdown,
    manifestJson,
    contentHash,
    input.inputHash,
    input.sourceEpoch,
    input.generatedAt,
    input.now
  )
  const row = readUserProfileRow(db)
  appendUserProfileHistory(db, row, 'distilled', input.now)
  return row
}

export function userProfileDueAt(row: UserProfileRow, debounceMs: number): number | null {
  let due: number | null = null
  if (row.forceAt !== null) due = row.forceAt
  else if (row.dirtyAt !== null) due = row.dirtyAt + debounceMs
  if (due !== null && row.nextAttemptAt !== null) due = Math.max(due, row.nextAttemptAt)
  return due
}

export function readUserProfileView(
  db: DatabaseSync,
  now: number,
  options: {
    readonly running: boolean
    readonly debounceMs: number
    readonly runningSince?: number | null
    readonly progress?: UserProfileProgress | null
  }
): UserProfileView {
  const row = readUserProfileRow(db)
  const effective = readEffectiveUserProfile(db, now)
  const manifest = effective?.manifest ?? parseUserProfileManifest(row.manifestJson)
  const preferences = wooPreferences(db)
  return UserProfileViewSchema.parse({
    markdown: effective?.markdown ?? '',
    manifest,
    revision: effective?.revision ?? row.revision,
    contentHash: effective?.contentHash ?? row.contentHash,
    generatedAt: row.generatedAt,
    updatedAt: row.updatedAt,
    pending: row.dirtyAt !== null || row.forceAt !== null,
    dueAt: userProfileDueAt(row, options.debounceMs),
    running: options.running,
    runningSince: options.running ? (options.runningSince ?? null) : null,
    progress: options.running ? (options.progress ?? null) : null,
    lastError: row.lastError,
    preferences,
    habits: workHabits(db, now),
    sources: profileSourceSummaries(db, uniqueSourceIds(manifest))
  })
}
