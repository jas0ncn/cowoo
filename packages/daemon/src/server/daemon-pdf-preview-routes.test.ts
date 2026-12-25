import { mkdir, mkdtemp, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_PDF_PREVIEW_BYTES } from '@cowoo/shared'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { matchAgentRoutePolicy } from '../auth/agent-route-policy.js'
import { CowooDatabase } from '../db/cowoo-database.js'
import { ProjectRepository } from '../db/project-repository.js'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { SkillSettingsStore } from '../settings/skill-settings-store.js'
import { WorkspaceFileWatcher } from '../workspace/workspace-file-watcher.js'
import { registerFileBrowserRoutes } from './daemon-file-browser-routes.js'
import { configureDaemonMiddleware } from './daemon-route-helpers.js'

describe('daemon PDF preview routes', () => {
  it('streams workspace and external PDFs with ranges, auth, CORS, and security guards', async () => {
    const temp = await mkdtemp(join(tmpdir(), 'cowoo-pdf-routes-'))
    const root = await realpath(temp)
    const paths = resolveCowooPaths(join(root, 'data'))
    const database = new CowooDatabase(paths.dbFile)
    const watcher = new WorkspaceFileWatcher(() => {})
    try {
      const folder = join(root, 'repo')
      const outside = join(root, 'outside')
      await Promise.all([mkdir(folder), mkdir(outside)])

      const pdfBytes = '%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n'
      const workspacePdf = join(folder, 'report.pdf')
      const externalPdf = join(outside, 'external.pdf')
      const externalTxt = join(outside, 'secret.txt')
      const bigPdf = join(folder, 'huge.pdf')
      await Promise.all([
        writeFile(workspacePdf, pdfBytes),
        writeFile(externalPdf, pdfBytes),
        writeFile(externalTxt, 'secret'),
        writeFile(join(folder, 'notes.txt'), 'plain text'),
        writeFile(bigPdf, '%PDF-1.4\n')
      ])
      await truncate(bigPdf, MAX_PDF_PREVIEW_BYTES + 1)
      await symlink(externalPdf, join(folder, 'escape.pdf'))

      const repo = new ProjectRepository(database.db, paths)
      const project = repo.createProject({
        name: 'PDF Project',
        repoPaths: [folder],
        defaultWorkspaceMode: 'local'
      })
      const thread = repo.createThread({ projectId: project.id })

      const turnCredentials = new TurnMcpCredentials()
      const abort = new AbortController()
      const agentToken = turnCredentials.issue(
        {
          projectId: project.id,
          threadId: thread.id,
          agentId: 'agent-1',
          sourceMessageId: 'msg-1'
        },
        false,
        abort.signal
      )

      const app = new Hono()
      configureDaemonMiddleware(app, 'master-key', turnCredentials)
      app.use('/api/*', async (c, next) => {
        const principal = c.get('principal')
        if (principal?.kind === 'agent_turn' && !matchAgentRoutePolicy(c.req.method, c.req.path)) {
          return c.json({ error: 'Forbidden' }, 403)
        }
        return next()
      })
      registerFileBrowserRoutes(
        app,
        paths,
        repo,
        new SkillSettingsStore(paths),
        watcher,
        database.db
      )

      const authHeaders = { Authorization: 'Bearer master-key' }
      const pdfUrl = (path: string) =>
        `/api/projects/${project.id}/files/pdf?${new URLSearchParams({ path, threadId: thread.id })}`

      // Preview metadata returns kind: 'pdf' with previewable flag.
      const previewSmall = await app.request(
        `/api/projects/${project.id}/files/preview?${new URLSearchParams({ path: 'report.pdf', threadId: thread.id })}`,
        { headers: authHeaders }
      )
      expect(previewSmall.status).toBe(200)
      await expect(previewSmall.json()).resolves.toMatchObject({
        kind: 'pdf',
        mimeType: 'application/pdf',
        sizeBytes: Buffer.byteLength(pdfBytes),
        previewable: true
      })

      const previewHuge = await app.request(
        `/api/projects/${project.id}/files/preview?${new URLSearchParams({ path: 'huge.pdf', threadId: thread.id })}`,
        { headers: authHeaders }
      )
      expect(previewHuge.status).toBe(200)
      await expect(previewHuge.json()).resolves.toMatchObject({
        kind: 'pdf',
        previewable: false
      })

      // Auth & principal isolation: 401 unauth, 403 for agent_turn.
      expect((await app.request(pdfUrl('report.pdf'))).status).toBe(401)
      expect(
        (
          await app.request(pdfUrl('report.pdf'), {
            headers: { Authorization: `Bearer ${agentToken}` }
          })
        ).status
      ).toBe(403)

      // CORS preflight allows HEAD + Range and exposes Range response headers.
      const preflight = await app.request(pdfUrl('report.pdf'), {
        method: 'OPTIONS',
        headers: {
          Origin: 'http://127.0.0.1:5173',
          'Access-Control-Request-Method': 'HEAD',
          'Access-Control-Request-Headers': 'Authorization, Range'
        }
      })
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get('Access-Control-Allow-Methods')).toContain('HEAD')
      expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('Range')
      expect(preflight.headers.get('Access-Control-Expose-Headers')).toContain('Content-Range')
      expect(preflight.headers.get('Access-Control-Expose-Headers')).toContain('Accept-Ranges')

      // Full GET + HEAD + Range + suffix Range + invalid Range.
      const full = await app.request(pdfUrl('report.pdf'), { headers: authHeaders })
      expect(full.status).toBe(200)
      expect(full.headers.get('Content-Type')).toBe('application/pdf')
      expect(full.headers.get('Accept-Ranges')).toBe('bytes')
      expect(full.headers.get('X-Content-Type-Options')).toBe('nosniff')
      expect(full.headers.get('Content-Security-Policy')).toContain('sandbox')
      expect(await full.text()).toBe(pdfBytes)

      const head = await app.request(pdfUrl('report.pdf'), {
        method: 'HEAD',
        headers: authHeaders
      })
      expect(head.status).toBe(200)
      expect(head.headers.get('Content-Length')).toBe(String(Buffer.byteLength(pdfBytes)))
      expect(await head.text()).toBe('')

      const partial = await app.request(pdfUrl('report.pdf'), {
        headers: { ...authHeaders, Range: 'bytes=0-7' }
      })
      expect(partial.status).toBe(206)
      expect(partial.headers.get('Content-Range')).toBe(`bytes 0-7/${Buffer.byteLength(pdfBytes)}`)
      expect(await partial.text()).toBe('%PDF-1.4')

      const suffix = await app.request(pdfUrl('report.pdf'), {
        headers: { ...authHeaders, Range: 'bytes=-6' }
      })
      expect(suffix.status).toBe(206)
      expect(await suffix.text()).toBe('%%EOF\n')

      const invalidRange = await app.request(pdfUrl('report.pdf'), {
        headers: { ...authHeaders, Range: 'bytes=999-1000' }
      })
      expect(invalidRange.status).toBe(416)

      // Oversized (> 50 MB) returns 413, non-PDF returns 400, workspace symlink escape rejected.
      expect((await app.request(pdfUrl('huge.pdf'), { headers: authHeaders })).status).toBe(413)
      expect((await app.request(pdfUrl('notes.txt'), { headers: authHeaders })).status).toBe(400)
      expect((await app.request(pdfUrl('escape.pdf'), { headers: authHeaders })).status).toBe(400)

      // Explicit external absolute PDF works.
      const extRes = await app.request(pdfUrl(externalPdf), { headers: authHeaders })
      expect(extRes.status).toBe(200)
      expect(await extRes.text()).toBe(pdfBytes)

      // default-app-target: workspace PDF allowed, workspace symlink escape blocked,
      // external .pdf allowed, non-PDF external rejected.
      const targetUrl = (path: string) =>
        `/api/projects/${project.id}/files/default-app-target?${new URLSearchParams({ path, threadId: thread.id })}`

      const wsTarget = await app.request(targetUrl('report.pdf'), { headers: authHeaders })
      expect(wsTarget.status).toBe(200)
      await expect(wsTarget.json()).resolves.toEqual({ localPath: workspacePdf })

      expect((await app.request(targetUrl('escape.pdf'), { headers: authHeaders })).status).toBe(
        400
      )

      const extPdfTarget = await app.request(targetUrl(externalPdf), { headers: authHeaders })
      expect(extPdfTarget.status).toBe(200)
      await expect(extPdfTarget.json()).resolves.toEqual({ localPath: externalPdf })

      expect((await app.request(targetUrl(externalTxt), { headers: authHeaders })).status).toBe(400)
    } finally {
      watcher.closeAll()
      database.close()
      await rm(temp, { recursive: true, force: true })
    }
  })
})
