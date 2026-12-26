import type { Hono } from 'hono'
import { z } from 'zod'
import { WooAgentFiles } from '../woo/woo-agent-files.js'
import type { ProfileActor } from '../woo/profile-file-access.js'
import { readJsonBody } from './daemon-route-helpers.js'

const WriteBodySchema = z.object({
  content: z.string(),
  expectedVersion: z.string().min(1)
})

// Daemon-token callers are the desktop owner. Woo identity must not reuse these routes.
const OWNER: ProfileActor = { kind: 'owner' }

export function registerWooFileRoutes(app: Hono, agentFiles: WooAgentFiles) {
  const file = 'identity'
  app.get(`/api/woo/files/${file}`, async (c) => {
    const snapshot = await agentFiles.read(OWNER, file)
    return c.json({ file, content: snapshot.content, version: snapshot.version })
  })

  app.put(`/api/woo/files/${file}`, async (c) => {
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
