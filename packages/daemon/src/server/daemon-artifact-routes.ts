import { isThreadArchived } from '@cowoo/shared'
import type { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ProjectRepository } from '../db/project-repository.js'
import type { ThreadArtifactService } from '../workspace/artifacts/thread-artifact-service.js'

const MAX_EXPORT_PNG_BYTES = 16 * 1024 * 1024

export function registerArtifactRoutes(
  app: Hono,
  repository: ProjectRepository,
  service: ThreadArtifactService
) {
  app.get('/api/threads/:threadId/artifacts', async (c) => {
    const thread = repository.getThreadById(c.req.param('threadId'))
    const project = thread && repository.getProjectById(thread.projectId)
    if (!thread || !project) return c.json({ error: 'Thread not found' }, 404)
    return c.json(await service.get(project, thread, c.req.query('refresh') === '1'))
  })

  app.post('/api/threads/:threadId/artifacts/:artifactId/dismiss', async (c) => {
    const thread = repository.getThreadById(c.req.param('threadId'))
    const project = thread && repository.getProjectById(thread.projectId)
    if (!thread || !project) return c.json({ error: 'Thread not found' }, 404)
    if (isThreadArchived(thread)) return c.json({ error: 'Thread is archived.' }, 409)
    if (!(await service.dismiss(project, thread, c.req.param('artifactId'))))
      return c.json({ error: 'Only deleted artifacts can be dismissed' }, 400)
    return c.json({ ok: true })
  })

  app.get('/api/threads/:threadId/artifacts/:artifactId/revisions', async (c) => {
    const thread = repository.getThreadById(c.req.param('threadId'))
    const project = thread && repository.getProjectById(thread.projectId)
    if (!thread || !project) return c.json({ error: 'Thread not found' }, 404)
    const result = await service.listRevisions(project, thread, c.req.param('artifactId'))
    if (!result) return c.json({ error: 'Artifact not found' }, 404)
    return c.json(result)
  })

  app.get('/api/threads/:threadId/artifacts/:artifactId/revisions/:revId/content', async (c) => {
    const thread = repository.getThreadById(c.req.param('threadId'))
    const project = thread && repository.getProjectById(thread.projectId)
    if (!thread || !project) return c.json({ error: 'Thread not found' }, 404)
    const result = await service.readRevisionContent(
      project,
      thread,
      c.req.param('artifactId'),
      c.req.param('revId')
    )
    if (!result) return c.json({ error: 'Revision content not found' }, 404)
    return c.body(new Uint8Array(result.bytes), 200, {
      'Content-Type': result.mimeType,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store'
    })
  })

  app.post('/api/threads/:threadId/artifacts/:artifactId/revisions/:revId/restore', async (c) => {
    const thread = repository.getThreadById(c.req.param('threadId'))
    const project = thread && repository.getProjectById(thread.projectId)
    if (!thread || !project) return c.json({ error: 'Thread not found' }, 404)
    if (isThreadArchived(thread)) return c.json({ error: 'Thread is archived.' }, 409)
    const result = await service.restoreRevision(
      project,
      thread,
      c.req.param('artifactId'),
      c.req.param('revId')
    )
    if (!result.ok) return c.json({ error: result.error }, result.status as 400 | 404 | 409)
    return c.json(result.data)
  })

  app.post(
    '/api/threads/:threadId/artifacts/export-image',
    bodyLimit({ maxSize: MAX_EXPORT_PNG_BYTES }),
    async (c) => {
      const thread = repository.getThreadById(c.req.param('threadId'))
      const project = thread && repository.getProjectById(thread.projectId)
      if (!thread || !project) return c.json({ error: 'Thread not found' }, 404)
      if (isThreadArchived(thread)) return c.json({ error: 'Thread is archived.' }, 409)
      const fileName = c.req.query('fileName') ?? ''
      const sourcePath = c.req.query('sourcePath') || undefined
      const contentType = c.req.header('content-type') ?? ''
      if (contentType && !contentType.toLowerCase().startsWith('image/png')) {
        return c.json({ error: 'Content-Type must be image/png' }, 400)
      }
      const raw = Buffer.from(await c.req.arrayBuffer())
      if (raw.byteLength === 0 || raw.byteLength > MAX_EXPORT_PNG_BYTES) {
        return c.json({ error: 'PNG payload must be between 1 byte and 16 MB' }, 400)
      }
      const result = await service.exportImage(project, thread, raw, fileName, sourcePath)
      if (!result.ok) return c.json({ error: result.error }, result.status as 400 | 404 | 409)
      return c.json(result.data, 201)
    }
  )
}
