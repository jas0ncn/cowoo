import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import { UpdateWooPreferencesSchema } from '@cowoo/shared'
import { readWooPreferences } from '../woo/woo-preferences.js'
import { containsCredential } from '../woo/profile-file-access.js'
import { readJsonBody } from './daemon-route-helpers.js'

export function registerWooPreferences(app: Hono, db: DatabaseSync, changed?: () => void) {
  app.get('/api/woo/preferences', (c) => c.json(readWooPreferences(db)))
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
    return c.json(readWooPreferences(db))
  })
}
