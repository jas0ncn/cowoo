import type { Hono } from 'hono'
import type { ProjectRepository } from '../db/project-repository.js'
import { InspectPathsInputSchema } from '@cowoo/shared'
import { readJsonBody } from './daemon-route-helpers.js'
import { ResolveProjectFolderDropInputSchema } from '@cowoo/shared'
import {
  folderSearchRoots,
  resolveProjectFoldersByFingerprints
} from '../workspace/folder-fingerprint-matcher.js'
import { inspectRepoPathsAsync } from '../workspace/workspace-provisioner.js'
export function registerProjectFolderRoutes(
  app: Hono,
  repository: ProjectRepository,
  getProjectDirectory?: () => string
) {
  app.post('/api/projects/resolve-folder-drop', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = ResolveProjectFolderDropInputSchema.safeParse(body.data)
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400)
    const roots = await folderSearchRoots(repository.listProjects(false), getProjectDirectory?.())
    return c.json({
      results: await resolveProjectFoldersByFingerprints(roots, parsed.data.folders)
    })
  })
  app.post('/api/projects/inspect-paths', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) return body.response
    const parsed = InspectPathsInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: parsed.error.flatten() }, 400)
    }
    try {
      return c.json({ repos: await inspectRepoPathsAsync(parsed.data.paths) })
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : String(error) }, 400)
    }
  })
}
