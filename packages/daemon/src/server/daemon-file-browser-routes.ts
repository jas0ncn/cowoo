import type { ThreadArtifactService } from '../workspace/artifacts/thread-artifact-service.js'
import {
  openCanonicalRegularFile,
  openWorkspaceRegularFile,
  streamRegularFileRange
} from '../workspace/file-range-stream.js'
import { MediaTicketStore } from '../workspace/media-ticket-store.js'
import { isHiddenThread } from '../connectors/connector-native-group-visibility.js'
import { listSkillCatalog, readSkillDocument } from '../workspace/skill-catalog.js'
import { searchWorkspaceMentions } from '../workspace/workspace-mention-search.js'
import {
  isPdfFilePath,
  isThreadArchived,
  MAX_PDF_PREVIEW_BYTES,
  SaveFileInputSchema,
  supportsDefaultAppOpen,
  UpdateSkillEnabledInputSchema,
  WorkspaceFileWatchInputSchema
} from '@cowoo/shared'
import type { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
import type { ProjectRepository } from '../db/project-repository.js'
import type { CowooPaths } from '../paths/cowoo-paths.js'
import type { SkillSettingsStore } from '../settings/skill-settings-store.js'
import { readJsonBody } from './daemon-route-helpers.js'
import {
  readPreviewImage,
  FileEditConflict,
  saveFile,
  fileWorkspace,
  listWorkspaceDirectory,
  previewFile,
  resolveWorkspaceFileTargetPath,
  resolveWorkspaceWatchPath
} from '../workspace/workspace-file-browser.js'
import { canonicalFilePath, resolveFilePath } from '../workspace/workspace-file-paths.js'
import type { WorkspaceFileWatcher } from '../workspace/workspace-file-watcher.js'
import { getWorkspaceFileBlame } from '../workspace/workspace-file-blame.js'
import { recordHumanFileSaveAttribution } from '../workspace/git-change-attribution-tracker.js'

export function registerFileBrowserRoutes(
  app: Hono,
  paths: CowooPaths,
  repository: ProjectRepository,
  skillSettings: SkillSettingsStore,
  fileWatcher: WorkspaceFileWatcher,
  db?: DatabaseSync,
  artifactService?: ThreadArtifactService,
  mediaTickets = new MediaTicketStore()
): void {
  const isSkillEnabled = (canonicalPath: string) =>
    skillSettings.isCanonicalPathEnabled(canonicalPath)

  app.get('/api/settings/skills', async (c) => {
    const projectId = c.req.query('projectId')
    const threadId = c.req.query('threadId')
    const rawScope = c.req.query('scope')
    const scopeFilter =
      rawScope === 'user' || rawScope === 'workspace' ? rawScope : ('all' as const)
    if (!projectId && !threadId) {
      return c.json(await listSkillCatalog([], { scopeFilter, isEnabled: isSkillEnabled }))
    }
    const project = projectId ? repository.getProjectById(projectId) : null
    const thread = threadId ? repository.getThreadById(threadId) : null
    if (!project || (threadId && thread?.projectId !== project.id)) {
      return c.json({ error: 'Workspace not found' }, 404)
    }
    return c.json(
      await listSkillCatalog(
        (await fileWorkspace(paths, project, thread)).mounts.map((m) => m.path),
        { scopeFilter, isEnabled: isSkillEnabled }
      )
    )
  })

  app.get('/api/settings/skills/content', async (c) => {
    const path = c.req.query('path') ?? ''
    if (!path) {
      return c.json({ error: 'Missing skill path' }, 400)
    }
    const rawScope = c.req.query('scope')
    const scope = rawScope === 'workspace' ? 'workspace' : 'user'
    try {
      return c.json(await readSkillDocument(path, { scope, isEnabled: isSkillEnabled }))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return c.json({ error: 'Skill not found' }, 404)
      }
      return c.json({ error: error instanceof Error ? error.message : 'Skill unavailable' }, 400)
    }
  })

  app.patch('/api/settings/skills', async (c) => {
    const body = await readJsonBody(c)
    if (!body.ok) {
      return body.response
    }
    const parsed = UpdateSkillEnabledInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: 'Invalid skill toggle payload' }, 400)
    }
    const enabled = await skillSettings.setEnabled(parsed.data.path, parsed.data.enabled)
    return c.json({ path: parsed.data.path, enabled })
  })
  app.post('/api/projects/:projectId/files/media-ticket', async (c) => {
    const project = repository.getProjectById(c.req.param('projectId'))
    const threadId = c.req.query('threadId')
    const thread = threadId ? repository.getThreadById(threadId) : null
    if (
      !project ||
      (threadId && (thread?.projectId !== project.id || (db && isHiddenThread(db, threadId))))
    )
      return c.json({ error: 'Workspace not found' }, 404)
    try {
      const workspace = await fileWorkspace(paths, project, thread)
      return c.json(await mediaTickets.mint(workspace, c.req.query('path') ?? ''))
    } catch {
      return c.json({ error: 'Video unavailable' }, 400)
    }
  })

  app.on(['GET', 'HEAD'], '/api/media/:ticket', (c) =>
    mediaTickets.serve(c.req.param('ticket'), c.req.raw)
  )

  app.on(['GET', 'HEAD'], '/api/projects/:projectId/files/pdf', async (c) => {
    const project = repository.getProjectById(c.req.param('projectId'))
    const threadId = c.req.query('threadId')
    const thread = threadId ? repository.getThreadById(threadId) : null
    if (
      !project ||
      (threadId && (thread?.projectId !== project.id || (db && isHiddenThread(db, threadId))))
    ) {
      return c.json({ error: 'Workspace not found' }, 404)
    }
    const path = c.req.query('path') ?? ''
    if (!path) {
      return c.json({ error: 'Invalid file request' }, 400)
    }
    try {
      const workspace = await fileWorkspace(paths, project, thread)
      const resolved = await resolveFilePath(workspace, path)
      const canonical = await canonicalFilePath(workspace, resolved)
      if (!isPdfFilePath(canonical)) {
        return c.json({ error: 'Unsupported PDF file' }, 400)
      }
      const { handle, info } = resolved.scoped
        ? await openWorkspaceRegularFile(workspace, canonical)
        : await openCanonicalRegularFile(canonical)
      return await streamRegularFileRange({
        handle,
        size: info.size,
        maxBytes: MAX_PDF_PREVIEW_BYTES,
        mimeType: 'application/pdf',
        request: c.req.raw
      })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return c.json({ error: 'File not found' }, 404)
      }
      return c.json({ error: error instanceof Error ? error.message : 'PDF unavailable' }, 400)
    }
  })

  app.on(['GET', 'PUT'], '/api/projects/:projectId/files/:operation', async (c) => {
    const project = repository.getProjectById(c.req.param('projectId'))
    const threadId = c.req.query('threadId')
    const thread = threadId ? repository.getThreadById(threadId) : null
    if (!project || (threadId && thread?.projectId !== project.id)) {
      return c.json({ error: 'Workspace not found' }, 404)
    }
    const workspace = await fileWorkspace(paths, project, thread)
    const path = c.req.query('path') ?? ''
    try {
      if (c.req.method === 'PUT') {
        if (thread && isThreadArchived(thread)) {
          return c.json({ error: 'Thread is archived.' }, 409)
        }
        if (!path || c.req.param('operation') !== 'preview') {
          return c.json({ error: 'Invalid file request' }, 400)
        }
        const body = await readJsonBody(c)
        if (!body.ok) {
          return body.response
        }
        const parsed = SaveFileInputSchema.safeParse(body.data)
        if (!parsed.success) {
          return c.json({ error: 'Invalid file edit' }, 400)
        }
        const saved = await saveFile(
          workspace,
          path,
          parsed.data,
          async ({ canonicalPath, previousContent }) => {
            if (thread)
              await artifactService
                ?.humanSave(project, thread, canonicalPath, previousContent)
                .catch(() => {})
            if (!db) {
              return
            }
            try {
              await recordHumanFileSaveAttribution(db, {
                projectId: project.id,
                threadId: thread?.id ?? null,
                canonicalFilePath: canonicalPath,
                beforeContent: previousContent,
                afterContent: parsed.data.content
              })
            } catch {
              // Attribution tracking is best-effort.
            }
          }
        )
        return c.json(saved)
      }
      if (c.req.param('operation') === 'image' && path) {
        const { bytes, mime } = await readPreviewImage(workspace, path)
        return c.body(new Uint8Array(bytes), 200, {
          'Content-Type': mime,
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox"
        })
      }
      if (c.req.param('operation') === 'mentions') {
        return c.json(
          await searchWorkspaceMentions(workspace, path, c.req.raw.signal, isSkillEnabled)
        )
      }
      if (c.req.param('operation') === 'tree') {
        return c.json({ entries: await listWorkspaceDirectory(workspace, path) })
      }
      if (c.req.param('operation') === 'resolve' && path) {
        if (path.includes('\0')) {
          return c.json({ error: 'Invalid file path' }, 400)
        }
        return c.json({ localPath: await resolveWorkspaceFileTargetPath(workspace, path) })
      }
      if (c.req.param('operation') === 'default-app-target' && path) {
        const resolved = await resolveFilePath(workspace, path)
        const canonical = await canonicalFilePath(workspace, resolved)
        if (!supportsDefaultAppOpen(path) || !supportsDefaultAppOpen(canonical)) {
          return c.json({ error: 'Unsupported file' }, 400)
        }
        if (resolved.scoped) {
          const { handle } = await openWorkspaceRegularFile(workspace, canonical)
          await handle.close()
        } else {
          if (!isPdfFilePath(path) || !isPdfFilePath(canonical)) {
            return c.json({ error: 'File outside workspace' }, 400)
          }
          const { handle } = await openCanonicalRegularFile(canonical)
          await handle.close()
        }
        return c.json({ localPath: canonical })
      }
      if (c.req.param('operation') === 'preview' && path) {
        return c.json(await previewFile(workspace, path))
      }
      if (c.req.param('operation') === 'blame' && path) {
        return c.json(await getWorkspaceFileBlame(workspace, path))
      }
      return c.json({ error: 'Invalid file request' }, 400)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return c.json({ error: 'File not found' }, 404)
      }
      if (error instanceof FileEditConflict) {
        return c.json({ error: error.message }, 409)
      }
      return c.json({ error: error instanceof Error ? error.message : 'File unavailable' }, 400)
    }
  })

  app.post('/api/projects/:projectId/files/watch', async (c) => {
    const project = repository.getProjectById(c.req.param('projectId'))
    const threadId = c.req.query('threadId')
    const thread = threadId ? repository.getThreadById(threadId) : null
    if (!project || (threadId && thread?.projectId !== project.id)) {
      return c.json({ error: 'Workspace not found' }, 404)
    }
    const body = await readJsonBody(c)
    if (!body.ok) {
      return body.response
    }
    const parsed = WorkspaceFileWatchInputSchema.safeParse(body.data)
    if (!parsed.success) {
      return c.json({ error: 'Invalid watch request' }, 400)
    }
    const workspace = await fileWorkspace(paths, project, thread)
    const targetPath = await resolveWorkspaceWatchPath(workspace, parsed.data.path).catch(
      () => null
    )
    if (!targetPath) return c.json({ watchId: null })
    const watchId = await fileWatcher.subscribe({
      projectId: project.id,
      threadId: thread?.id ?? null,
      logicalPath: parsed.data.path,
      targetPath
    })
    return c.json({ watchId })
  })

  app.delete('/api/projects/:projectId/files/watch/:watchId', (c) => {
    fileWatcher.unsubscribe(c.req.param('watchId'))
    return c.json({ ok: true })
  })
}
