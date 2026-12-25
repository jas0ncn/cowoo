import type { DatabaseSync } from 'node:sqlite'
import {
  ProfileChoiceSchema,
  ProfileVisibilitySchema,
  type UserProfileItem,
  type UserProfileView
} from '@cowoo/shared'
import { withTransaction } from '../db/row-mappers.js'
import { MemoryError } from './memory-reader.js'
import { readUserProfileView } from './user-profile-store.js'
import { hashText, USER_PROFILE_DEBOUNCE_MS } from './user-profile-renderer.js'
// Consent applies to exactly the approved text and source content.
export function itemSubject(item: UserProfileItem) {
  return (
    'item:' +
    hashText(JSON.stringify([item.text, item.sources.map((s) => [s.id, s.hash]).toSorted()]))
  )
}
export function profileChoice(db: DatabaseSync, subject: string) {
  return db.prepare('SELECT visibility FROM profile_choices WHERE subject=?').get(subject)
    ?.visibility
}

export function applyChoices(db: DatabaseSync, view: UserProfileView) {
  view.settingsVisibility = ProfileVisibilitySchema.parse(profileChoice(db, 'settings') ?? 'team')
  for (const section of view.manifest.sections) {
    for (const item of section.items) {
      item.subject = itemSubject(item)
      item.visibility = ProfileVisibilitySchema.parse(profileChoice(db, item.subject) ?? 'woo')
    }
  }
  // Sharing and evidence can change independently of the distilled revision.
  view.sharingVersion = hashText(
    JSON.stringify([
      view.settingsVisibility,
      view.habits,
      view.manifest.sections.flatMap((s) => s.items.map((i) => [i.subject, i.visibility]))
    ])
  )
  return view
}
export function chooseVisibility(db: DatabaseSync, view: UserProfileView, body: unknown) {
  const { subject, visibility, revision, sharingVersion } = ProfileChoiceSchema.parse(body)
  const habit = view.habits.find((h) => 'habit:' + h.habit === subject)
  if (
    revision !== view.revision ||
    sharingVersion !== view.sharingVersion ||
    (!habit &&
      subject !== 'settings' &&
      !view.manifest.sections.some((s) => s.items.some((i) => i.subject === subject)))
  )
    throw new MemoryError('conflict')
  if (visibility === 'dismiss') {
    if (!habit || habit.confirmed || habit.visibility !== 'woo') throw new MemoryError('conflict')
    db.prepare('DELETE FROM profile_observations WHERE habit=?').run(habit.habit)
    return
  }
  if (!habit && visibility === 'forgotten') throw new MemoryError('invalid')
  withTransaction(db, () => {
    const save = db.prepare(
      'INSERT OR REPLACE INTO profile_choices(subject,visibility,updated_at) VALUES(?,?,?)'
    )
    if (habit && visibility === 'forgotten')
      db.prepare('DELETE FROM profile_observations WHERE habit=?').run(habit.habit)
    if (
      habit &&
      visibility !== 'forgotten' &&
      (habit.habit === 'brief_updates' || habit.habit === 'detailed_updates')
    ) {
      const opposite = habit.habit === 'brief_updates' ? 'detailed_updates' : 'brief_updates'
      db.prepare('DELETE FROM profile_observations WHERE habit=?').run(opposite)
      db.prepare('DELETE FROM profile_choices WHERE subject=? AND visibility!=?').run(
        'habit:' + opposite,
        'forgotten'
      )
    }
    save.run(subject, visibility, Date.now())
  })
}
export function fallbackProfile(db: DatabaseSync) {
  return readUserProfileView(db, Date.now(), {
    running: false,
    debounceMs: USER_PROFILE_DEBOUNCE_MS
  })
}
