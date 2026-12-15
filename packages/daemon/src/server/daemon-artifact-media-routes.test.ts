import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { describe, expect, it, vi } from 'vitest'
import { Hono } from 'hono'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { SkillSettingsStore } from '../settings/skill-settings-store.js'
import { WorkspaceFileWatcher } from '../workspace/workspace-file-watcher.js'
import { registerFileBrowserRoutes } from './daemon-file-browser-routes.js'
import { configureDaemonMiddleware } from './daemon-route-helpers.js'

describe('media ticket routes', () => {
  it('streams a scoped video with ranges and rejects unauthorized or redirected files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'cowoo-artifact-media-'))
    const paths = resolveCowooPaths(join(root, 'data'))
    const database = new CowooDatabase(paths.dbFile)
    const watcher = new WorkspaceFileWatcher(() => {})
    try {
      const folder = join(root, 'media')
      await mkdir(folder)
      const movie = join(folder, 'movie.mp4')
      const outside = join(root, 'outside.mp4')
      await writeFile(movie, '123456789')
      await writeFile(outside, 'Outside')
      await symlink(outside, join(folder, 'escape.mp4'))
      const repo = new ProjectRepository(database.db, paths)
      const project = repo.createProject({
        name: 'Video',
        repoPaths: [folder],
        defaultWorkspaceMode: 'local'
      })
      const thread = repo.createThread({ projectId: project.id })
      const app = new Hono()
      configureDaemonMiddleware(app, 'test-key', new TurnMcpCredentials())
      registerFileBrowserRoutes(
        app,
        paths,
        repo,
        new SkillSettingsStore(paths),
        watcher,
        database.db
      )
      const mint = (path: string, auth = true) =>
        app.request(
          `/api/projects/${project.id}/files/media-ticket?${new URLSearchParams({ path, threadId: thread.id })}`,
          { method: 'POST', headers: auth ? { Authorization: 'Bearer test-key' } : {} }
        )

      expect((await mint('movie.mp4', false)).status).toBe(401)
      expect((await mint('escape.mp4')).status).toBe(400)
      const ticket = await mint('movie.mp4')
      expect(ticket.status).toBe(200)
      const { url, sizeBytes, expiresAt } = (await ticket.json()) as {
        url: string
        sizeBytes: number
        expiresAt: number
      }
      expect(url).toMatch(/^\/api\/media\/[a-f0-9]{64}$/)
      expect(sizeBytes).toBe(9)
      const partial = await app.request(url, { headers: { Range: 'bytes=2-4' } })
      expect(partial.status).toBe(206)
      expect(partial.headers.get('Content-Range')).toBe('bytes 2-4/9')
      expect(await partial.text()).toBe('345')
      expect((await app.request(url, { headers: { Range: 'bytes=99-100' } })).status).toBe(416)
      const suffix = await app.request(url, { headers: { Range: 'bytes=-2' } })
      expect(await suffix.text()).toBe('89')
      const head = await app.request(url, { method: 'HEAD' })
      expect(head.headers.get('Content-Length')).toBe('9')
      expect(await head.text()).toBe('')
      expect((await app.request('/api/media/' + '0'.repeat(64))).status).toBe(401)
      await unlink(movie)
      await symlink(outside, movie)
      expect((await app.request(url)).status).toBe(404)
      const now = vi.spyOn(Date, 'now').mockReturnValue(expiresAt)
      try {
        expect((await app.request(url)).status).toBe(401)
      } finally {
        now.mockRestore()
      }
    } finally {
      watcher.closeAll()
      database.close()
      await rm(root, { recursive: true, force: true })
    }
  })
})
