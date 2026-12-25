import type { Context } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import { WooFeedbackSchema, WooLetterLocaleSchema } from '@cowoo/shared'
import type { Actor } from './daemon-memory-actor.js'
import { applyChoices, chooseVisibility, fallbackProfile } from '../memory/profile-choices.js'
import { WooLetterWriter } from '../memory/woo-letter.js'
import type { UserProfileService } from '../memory/user-profile-service.js'
import { readUserProfileHistory, readUserProfileRevision } from '../memory/user-profile-history.js'
import type { MemoryStore } from '../memory/memory-store.js'
import { MemoryError } from '../memory/memory-reader.js'
import { unsafeMemory, sensitiveFact, temporary } from '../woo/learning-evidence.js'
type RegisterOwnerRoute = (
  method: 'GET' | 'POST',
  path: string,
  run: (c: Context, actor: Extract<Actor, { role: 'desktop' }>, body: unknown) => unknown
) => void
export function registerProfileRoutes(
  manage: RegisterOwnerRoute,
  db: DatabaseSync,
  store: MemoryStore,
  changed: () => void,
  userProfile?: UserProfileService
) {
  const profileView = () => userProfile?.view() ?? fallbackProfile(db)
  const ownerView = () => applyChoices(db, profileView())
  manage('GET', 'profile', ownerView)
  const letter = userProfile?.letter ?? new WooLetterWriter()
  manage('GET', 'profile/letter', (c) =>
    letter.read(db, profileView(), WooLetterLocaleSchema.parse(c.req.query('locale')), Date.now())
  )
  manage('POST', 'profile/feedback', (_c, actor, body) => {
    const { operationId, revision, content, title } = WooFeedbackSchema.parse(body)
    if (revision !== profileView().revision) throw new MemoryError('conflict')
    if (
      unsafeMemory(title) ||
      unsafeMemory(content) ||
      sensitiveFact(content) ||
      temporary(content)
    )
      throw new MemoryError('invalid')
    const receipt = store.apply(actor, operationId, {
      action: 'create',
      source: 'manual',
      draft: { kind: 'preference', form: 'fact', title, content, pinned: true }
    })
    letter.clear()
    userProfile?.refreshNow()
    return receipt
  })
  manage('POST', 'profile/visibility', (_c, _a, body) => {
    chooseVisibility(db, ownerView(), body)
    changed()
    return { status: 'updated' }
  })
  manage('GET', 'profile/history', () => userProfile?.history() ?? readUserProfileHistory(db))
  manage('GET', 'profile/history/:revision', (c) => {
    const revision = Number(c.req.param('revision'))
    if (!Number.isInteger(revision) || revision <= 0) throw new MemoryError('invalid')
    const result = userProfile?.revision(revision) ?? readUserProfileRevision(db, revision)
    if (!result) throw new MemoryError('not_found')
    return result
  })
  manage('POST', 'profile/refresh', () =>
    applyChoices(db, userProfile?.refreshNow() ?? profileView())
  )
}
