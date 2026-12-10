import { rm } from 'node:fs/promises'
import type { DatabaseSync } from 'node:sqlite'
import type { Hono } from 'hono'
import type { ConnectorManager } from '../connectors/connector-manager.js'
import type { ProjectRepository } from '../db/project-repository.js'
import { withTransaction } from '../db/row-mappers.js'
import type { ThreadTurnRunner } from '../coordinator/turns/thread-turn-runner.js'
import { threadAttachmentsDir, type CowooPaths } from '../paths/cowoo-paths.js'
import type { DaemonLogWriter } from './daemon-log.js'

export function registerProjectLifecycleRoutes(
  app: Hono,
  db: DatabaseSync,
  repository: ProjectRepository,
  runner: Pick<ThreadTurnRunner, 'listThreadQueue'>,
  log?: DaemonLogWriter,
  paths?: CowooPaths,
  connectorManager?: ConnectorManager
) {
  app.get('/api/settings/archived-projects', (c) =>
    c.json({ projects: repository.listProjects(true) })
  )

  function change(id: string, action: 'archive' | 'restore' | 'delete') {
    return withTransaction(db, () => {
      const project = repository.getProjectById(id)
      if (!project) return { error: 'not_found' as const }
      if (action !== 'restore') {
        const busy = db
          .prepare(`SELECT 1 FROM threads t WHERE project_id = ? AND (
          EXISTS (SELECT 1 FROM messages WHERE thread_id = t.id AND status = 'streaming') OR
          EXISTS (SELECT 1 FROM handoff_events WHERE thread_id = t.id AND status IN ('queued', 'pending_confirm'))
        ) LIMIT 1`)
          .get(id)
        if (
          busy ||
          repository.listProjectThreads(id).some((t) => runner.listThreadQueue(t.id).length)
        )
          return { error: 'busy' as const }
      }
      let threadIds: string[] = []
      if (action === 'delete') {
        threadIds = (
          db.prepare('SELECT id FROM threads WHERE project_id = ?').all(id) as Array<{ id: string }>
        ).map((row) => row.id)
        db.prepare('DELETE FROM projects WHERE id = ?').run(id)
        db.prepare("DELETE FROM agents WHERE project_id = ? AND scope != 'global'").run(id)
      } else {
        db.prepare('UPDATE projects SET archived_at = ? WHERE id = ?').run(
          action === 'archive' ? Date.now() : null,
          id
        )
      }
      return { project, threadIds }
    })
  }
  for (const action of ['archive', 'restore', 'delete'] as const) {
    const method = action === 'delete' ? 'delete' : 'post'
    const path =
      action === 'delete' ? '/api/projects/:projectId' : `/api/projects/:projectId/${action}`
    app[method](path, async (c) => {
      const projectId = c.req.param('projectId')!
      const deleteSnapshot =
        action === 'delete' && connectorManager
          ? connectorManager.captureProjectDeletionSnapshot(projectId)
          : null
      const result = change(projectId, action)
      if (!('error' in result)) {
        log?.({ event: 'project_lifecycle', projectId, action, outcome: 'done' })
        if (action === 'archive') {
          connectorManager?.onProjectArchived(projectId)
        }
        if (deleteSnapshot && connectorManager) {
          void connectorManager.finalizeProjectDeleted(deleteSnapshot).catch(() => undefined)
        }
        if (action === 'delete' && paths && result.threadIds.length > 0) {
          void Promise.all(
            result.threadIds.map((threadId) =>
              rm(threadAttachmentsDir(paths, threadId), { recursive: true, force: true }).catch(
                () => undefined
              )
            )
          )
        }
        return c.json({ project: result.project })
      }
      if (result.error === 'busy') {
        log?.({ event: 'project_lifecycle', projectId, action, outcome: 'busy' })
      }
      return c.json(
        result,
        result.error === 'not_found' ? 404 : result.error === 'busy' ? 409 : 200
      )
    })
  }
  for (const resource of ['projects', 'threads', 'agents'] as const) {
    const sql =
      resource === 'projects'
        ? 'SELECT archived_at FROM projects WHERE id = ?'
        : `SELECT p.archived_at FROM projects p JOIN ${resource} r ON r.project_id = p.id WHERE r.id = ?`
    app.use(`/api/${resource}/:resourceId/*`, async (c, next) => {
      if (
        c.req.method !== 'GET' &&
        db.prepare(sql).get(c.req.param('resourceId'))?.archived_at != null
      )
        return c.json({ error: 'archived' }, 409)
      await next()
    })
  }
}
