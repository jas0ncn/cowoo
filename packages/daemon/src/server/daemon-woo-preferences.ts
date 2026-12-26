import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import { type WooLookBack, lookBackChoice } from '../woo/woo-look-back.js'
import { WooLookBackSchema, UpdateWooPreferencesSchema } from '@cowoo/shared'
import { readWooPreferences } from '../woo/woo-preferences.js'
import { containsCredential } from '../woo/profile-file-access.js'
import { readJsonBody } from './daemon-route-helpers.js'

export function registerWooPreferences(
  app: Hono,
  db: DatabaseSync,
  changed?: () => void,
  review?: WooLookBack
) {
  const snapshot = () => ({ ...readWooPreferences(db), lookBack: lookBackChoice(db) })
  app.get('/api/woo/preferences', (c) => c.json(snapshot()))
  app.get('/api/woo/look-back', (c) => c.json(review?.status() ?? 'idle'))
  app.post('/api/woo/look-back/retry', (c) => {
    if (review?.status() === 'failed') review.start(true)
    return c.json(review?.status() ?? 'idle')
  })
  app.post('/api/woo/look-back', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = WooLookBackSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: 'Invalid look-back choice' }, 400)
    if (!review) return c.json({ error: 'Memory service unavailable' }, 503)
    const enabled = review.choose(parsed.data.enabled)
    return c.json({ enabled })
  })
  app.put('/api/woo/preferences', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = UpdateWooPreferencesSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: 'Invalid preferences' }, 400)
    const { preferences, revision } = parsed.data
    if (containsCredential(preferences.name) || containsCredential(preferences.about))
      return c.json({ error: 'Credential rejected' }, 400)
    const result = db
      .prepare(
        'UPDATE woo_preferences SET preferences_json=?, revision=revision+1 WHERE id=1 AND revision=?'
      )
      .run(JSON.stringify(preferences), revision)
    if (!result.changes) return c.json({ error: 'Preferences changed' }, 409)
    changed?.()
    return c.json(snapshot())
  })
}
