import type { Hono } from 'hono'
import { z } from 'zod'
import { ChiefAgentFiles } from '../chief/chief-agent-files.js'
import type { FollowUpsStore } from '../chief/follow-ups-store.js'
import type { ProfileActor } from '../chief/profile-file-access.js'
import type { ProfileLearningLedger } from '../chief/profile-learning-ledger.js'
import { measureUserProfile } from '../chief/user-profile-limits.js'
import type { UserProfileStore } from '../chief/user-profile-store.js'
import { readJsonBody } from './daemon-route-helpers.js'

const WriteBodySchema = z.object({
  content: z.string(),
  // Version from the last GET; "absent" when the file did not exist.
  expectedVersion: z.string().min(1)
})

// Daemon-token callers are the desktop owner. Chief identity must not reuse these routes.
const OWNER: ProfileActor = { kind: 'owner' }

export function registerChiefFileRoutes(
  app: Hono,
  profile: UserProfileStore,
  followUps: FollowUpsStore,
  agentFiles: ChiefAgentFiles,
  onFollowUpsSaved?: () => void,
  ledger?: ProfileLearningLedger
): void {
  app.get('/api/chief/files/shared-notes', async (c) => {
    const view = await profile.readForEdit(OWNER)
    return c.json({
      file: 'shared-notes',
      content: view.content,
      version: view.version,
      measure: measureUserProfile(view.content),
      draft: view.draft,
      effectiveVersion: view.effective?.version ?? null
    })
  })

  app.put('/api/chief/files/shared-notes', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = WriteBodySchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const result = await profile.write(OWNER, parsed.data.content, {
      expectedVersion: parsed.data.expectedVersion
    })
    // Hand edits that remove or rewrite a learned line count as deletions that must not resurrect.
    if (result.status === 'saved') await ledger?.reconcile(OWNER)
    switch (result.status) {
      case 'saved':
        return c.json({
          file: 'shared-notes',
          status: 'saved',
          version: result.version,
          measure: result.measure
        })
      case 'draft': // over the hard limit: stored as a draft, last valid version stays effective
        return c.json({ file: 'shared-notes', status: 'draft', measure: result.measure }, 422)
      case 'conflict': {
        const view = await profile.readForEdit(OWNER)
        return c.json(
          {
            file: 'shared-notes',
            status: 'conflict',
            currentVersion: result.currentVersion,
            current: view.content
          },
          409
        )
      }
      case 'rejected':
        return c.json({ file: 'shared-notes', status: 'rejected', reason: result.reason }, 400)
      default:
        return c.json({ error: 'Unexpected result' }, 500)
    }
  })

  app.get('/api/chief/files/follow-ups', async (c) => {
    const snapshot = await followUps.read(OWNER)
    return c.json({ file: 'follow-ups', content: snapshot.content, version: snapshot.version })
  })

  app.put('/api/chief/files/follow-ups', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = WriteBodySchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const result = await followUps.write(OWNER, parsed.data.content, parsed.data.expectedVersion)
    if (result.status === 'saved') {
      onFollowUpsSaved?.()
      return c.json({ file: 'follow-ups', status: 'saved', version: result.version })
    }
    if (result.status === 'conflict') {
      return c.json(
        {
          file: 'follow-ups',
          status: 'conflict',
          currentVersion: result.current.version,
          current: result.current.content
        },
        409
      )
    }
    return c.json({ file: 'follow-ups', status: 'rejected', reason: result.reason }, 400)
  })

  for (const file of ['identity', 'memory'] as const) {
    app.get(`/api/chief/files/${file}`, async (c) => {
      const snapshot = await agentFiles.read(OWNER, file)
      return c.json({ file, content: snapshot.content, version: snapshot.version })
    })

    app.put(`/api/chief/files/${file}`, async (c) => {
      const body = await readJsonBody(c)
      if (!body.ok) return body.response
      const parsed = WriteBodySchema.safeParse(body.data)
      if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
      const result = await agentFiles.write(
        OWNER,
        file,
        parsed.data.content,
        parsed.data.expectedVersion
      )
      if (result.status === 'saved') {
        return c.json({ file, status: 'saved', version: result.version })
      }
      if (result.status === 'conflict') {
        return c.json(
          {
            file,
            status: 'conflict',
            currentVersion: result.currentVersion,
            current: result.current
          },
          409
        )
      }
      return c.json({ file, status: 'rejected', reason: result.reason }, 400)
    })
  }
}
