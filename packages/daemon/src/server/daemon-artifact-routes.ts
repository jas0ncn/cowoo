import { isThreadArchived } from '@cowoo/shared'
import type { Hono } from 'hono'
import type { ProjectRepository } from '../db/project-repository.js'
import type { ThreadArtifactService } from '../workspace/artifacts/thread-artifact-service.js'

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
}
