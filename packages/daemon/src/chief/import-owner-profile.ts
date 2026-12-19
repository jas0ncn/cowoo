import type { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { chiefPrivateDir, userProfileDir, type CowooPaths } from '../paths/cowoo-paths.js'
import { containsCredential, readTextFile } from './profile-file-access.js'
import { measureUserProfile, normalizeProfileText } from './user-profile-limits.js'

export async function importOwnerProfile(db: DatabaseSync, paths: CowooPaths) {
  if (db.prepare('SELECT imported FROM woo_preferences WHERE id=1').get()?.imported) return
  const dir = userProfileDir(paths)
  const [raw, fallback, draft, ledger] = await Promise.all([
    readTextFile(join(dir, 'USER.md')),
    readTextFile(join(dir, '.USER.last-valid.md')),
    readTextFile(join(dir, 'USER.draft.md')),
    readTextFile(join(chiefPrivateDir(paths), 'profile-ledger.json'))
  ])
  const current = safe(raw)
  const valid = [current, safe(fallback)].find(
    (text) => text !== null && !measureUserProfile(text).overLimit
  )
  const pending = safe(draft) ?? (current && measureUserProfile(current).overLimit ? current : null)
  // Keep the original files for rollback. A deleted preference must never be reimported.
  db.prepare(`UPDATE woo_preferences SET shared_notes=?, draft=?, ledger_json=?, imported=1
     WHERE id=1 AND imported=0`).run(valid ?? null, pending, ledger)
}

const safe = (text: string | null) =>
  text !== null && !containsCredential(text) ? normalizeProfileText(text) : null
