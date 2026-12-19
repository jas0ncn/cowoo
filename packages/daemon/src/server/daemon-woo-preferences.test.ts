import { Hono } from 'hono'
import { expect, it } from 'vitest'
import { CowooDatabase } from '../db/cowoo-database.js'
import { readTurnProfile } from '../chief/user-profile-injection.js'
import { readWooPreferences } from '../chief/woo-preferences.js'
import { registerWooPreferences } from './daemon-woo-preferences.js'

it('keeps confirmed preferences private to Woo owner turns and rejects stale or unsafe edits', async () => {
  const { db } = new CowooDatabase(':memory:')
  try {
    const app = new Hono()
    registerWooPreferences(app, db)
    const path = '/api/chief/preferences'
    const { preferences } = readWooPreferences(db)
    expect((await readTurnProfile(db, undefined, true)).userProfileSection).toBeNull()
    const put = (revision: number, about: string) =>
      app.request(path, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ revision, preferences: { ...preferences, about } })
      })
    expect((await put(0, 'api_key: abcdef123456')).status).toBe(400)
    expect((await put(0, 'a'.repeat(1501))).status).toBe(400)
    expect((await put(0, 'Private goal')).status).toBe(200)
    expect((await put(0, 'Stale data')).status).toBe(409)
    expect(await (await app.request(path)).json()).toMatchObject({
      revision: 1,
      suggestedName: '',
      preferences: { about: 'Private goal' }
    })
    expect((await readTurnProfile(db, undefined, true)).userProfileSection).toContain(
      'Private goal'
    )
    expect((await readTurnProfile(db, undefined, false)).userProfileSection).toBeNull()
    expect(
      (await readTurnProfile(db, { provider: 'feishu', senderTrustTier: 'collaborator' }, true))
        .userProfileSection
    ).toBeNull()
    expect((await put(1, '')).status).toBe(200)
    expect((await readTurnProfile(db, undefined, true)).userProfileSection).not.toContain(
      'Private goal'
    )
  } finally {
    db.close()
  }
})
