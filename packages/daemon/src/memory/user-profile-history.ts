import type { DatabaseSync } from 'node:sqlite'
import {
  UserProfileHistorySchema,
  UserProfileRevisionSchema,
  type UserProfileHistory,
  type UserProfileRevision,
  type UserProfileRevisionReason
} from '@cowoo/shared'
import {
  hashText,
  orderedManifest,
  renderUserProfileMarkdown,
  parseUserProfileManifest
} from './user-profile-renderer.js'
import type { UserProfileRow } from './user-profile-store.js'

export const USER_PROFILE_HISTORY_LIMIT = 30

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function appendUserProfileHistory(
  db: DatabaseSync,
  row: UserProfileRow,
  reason: UserProfileRevisionReason,
  createdAt: number
): void {
  if (row.revision <= 0) return
  db.prepare(
    `INSERT OR REPLACE INTO user_profile_revisions(
      revision,markdown,manifest_json,content_hash,input_hash,source_epoch,
      generated_at,updated_at,created_at,reason
    ) VALUES(?,?,?,?,?,?,?,?,?,?)`
  ).run(
    row.revision,
    row.markdown,
    row.manifestJson,
    row.contentHash,
    row.inputHash,
    row.sourceEpoch,
    row.generatedAt,
    row.updatedAt,
    createdAt,
    reason
  )
  db.prepare(
    `DELETE FROM user_profile_revisions WHERE revision NOT IN (
      SELECT revision FROM user_profile_revisions ORDER BY revision DESC LIMIT ?
    )`
  ).run(USER_PROFILE_HISTORY_LIMIT)
}

export function readUserProfileHistory(
  db: DatabaseSync,
  limit = USER_PROFILE_HISTORY_LIMIT
): UserProfileHistory {
  const capped = Math.max(1, Math.min(USER_PROFILE_HISTORY_LIMIT, Math.trunc(limit)))
  const rows = db
    .prepare(
      `SELECT revision,created_at AS createdAt,reason,content_hash AS contentHash,
        generated_at AS generatedAt
       FROM user_profile_revisions ORDER BY revision DESC LIMIT ?`
    )
    .all(capped) as unknown as Array<{
    revision: number
    createdAt: number
    reason: string
    contentHash: string
    generatedAt: number | null
  }>
  return UserProfileHistorySchema.parse({
    items: rows.map((row) => ({
      revision: Number(row.revision),
      createdAt: Number(row.createdAt),
      reason: row.reason,
      contentHash: String(row.contentHash),
      generatedAt: nullableNumber(row.generatedAt)
    }))
  })
}

export function readUserProfileRevision(
  db: DatabaseSync,
  revision: number
): UserProfileRevision | null {
  const row = db.prepare('SELECT * FROM user_profile_revisions WHERE revision=?').get(revision) as
    | Record<string, unknown>
    | undefined
  if (!row) return null
  return UserProfileRevisionSchema.parse({
    revision,
    createdAt: Number(row['created_at']),
    reason: row['reason'],
    markdown: String(row['markdown'] ?? ''),
    manifest: parseUserProfileManifest(String(row['manifest_json'] ?? '')),
    contentHash: String(row['content_hash'] ?? ''),
    generatedAt: nullableNumber(row['generated_at']),
    updatedAt: nullableNumber(row['updated_at'])
  })
}

// History is bounded to 30 snapshots. Preserve historical basics and unrelated items.
export function scrubForgottenProfileHistory(db: DatabaseSync, forgottenId?: string): void {
  const forgotten = db.prepare("SELECT 1 FROM memories WHERE id=? AND status='forgotten'")
  const update = db.prepare(
    'UPDATE user_profile_revisions SET markdown=?,manifest_json=?,content_hash=? WHERE revision=?'
  )
  for (const row of db
    .prepare('SELECT revision,markdown,manifest_json FROM user_profile_revisions')
    .all()) {
    const original = parseUserProfileManifest(String(row.manifest_json))
    let changed = false
    const clean = orderedManifest({
      sections: original.sections.map((section) => ({
        ...section,
        items: section.items.filter((item) => {
          const remove = item.sources.some((source) =>
            forgottenId ? source.id === forgottenId : !!forgotten.get(source.id)
          )
          if (remove) changed = true
          return !remove
        })
      }))
    })
    if (!changed) continue
    const basics = String(row.markdown).match(/^# User Profile\n\n## Basics\n(?:- [^\n]*\n)+/)?.[0]
    const body = renderUserProfileMarkdown(null, clean)
    const markdown = basics ? basics + body.replace(/^# User Profile\n/, '') : body
    update.run(markdown, JSON.stringify(clean), hashText(markdown), Number(row.revision))
  }
}
