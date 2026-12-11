import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { FilePreview } from '@cowoo/shared'
import { startDaemonServer } from './daemon-http-server.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('daemon-file-browser-routes', () => {
  it('saves a file with its revision and toggles skill settings over HTTP', async () => {
    const root = mkdtempSync(join(tmpdir(), 'cowoo-file-routes-'))
    tempDirs.push(root)
    const repo = join(root, 'repo')
    mkdirSync(repo)
    writeFileSync(join(repo, 'notes.md'), '# draft\n', 'utf8')
    const daemon = await startDaemonServer({ cowooHome: join(root, 'cowoo-home') })
    const headers = {
      Authorization: `Bearer ${daemon.token}`,
      'Content-Type': 'application/json'
    }
    const base = `http://${daemon.host}:${daemon.port}`

    try {
      const createdRes = await fetch(`${base}/api/projects`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'Files', repoPaths: [repo], defaultWorkspaceMode: 'local' })
      })
      expect(createdRes.status).toBe(201)
      const { project } = (await createdRes.json()) as { project: { id: string } }
      const query = new URLSearchParams({ path: 'notes.md' })
      const previewRes = await fetch(`${base}/api/projects/${project.id}/files/preview?${query}`, {
        headers
      })
      expect(previewRes.status).toBe(200)
      const preview = (await previewRes.json()) as FilePreview

      const savedRes = await fetch(`${base}/api/projects/${project.id}/files/preview?${query}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ revision: preview.revision, content: '# saved\n' })
      })
      expect(savedRes.status).toBe(200)
      expect(readFileSync(join(repo, 'notes.md'), 'utf8')).toBe('# saved\n')

      const staleRes = await fetch(`${base}/api/projects/${project.id}/files/preview?${query}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ revision: preview.revision, content: '# again\n' })
      })
      expect(staleRes.status).toBe(409)

      const toggleRes = await fetch(`${base}/api/settings/skills`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ path: join(root, 'skills', 'demo'), enabled: false })
      })
      expect(toggleRes.status).toBe(200)
      expect(await toggleRes.json()).toMatchObject({ enabled: false })
    } finally {
      await daemon.close()
    }
  })
})
