import { Hono } from 'hono'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { WooAgentFiles, WOO_MEMORY_AGENT } from '../woo/woo-agent-files.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { registerWooFileRoutes } from './daemon-woo-file-routes.js'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })))

it('round-trips versions, returns 409 conflicts and retires file-backed memory', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-files-'))
  roots.push(root)
  const paths = resolveCowooPaths(root)
  const app = new Hono()
  registerWooFileRoutes(app, new WooAgentFiles(new AgentMemoryStore(paths)))
  const put = (file: string, body: unknown) =>
    app.request(`/api/woo/files/${file}`, {
      method: 'PUT',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' }
    })

  for (const file of ['identity']) {
    const first = await (await app.request(`/api/woo/files/${file}`)).json()
    expect(first).toMatchObject({ content: '', version: 'absent' })
    const saved = await put(file, { content: '- a', expectedVersion: first.version })
    expect(saved.status).toBe(200)
    const { version } = await saved.json()
    const stale = await put(file, { content: '- b', expectedVersion: first.version })
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({
      status: 'conflict',
      currentVersion: version,
      current: '- a'
    })
  }
  for (const file of ['shared-notes', 'memory']) {
    expect((await app.request('/api/woo/files/' + file)).status).toBe(404)
    expect((await put(file, {})).status).toBe(404)
  }
  const store = new AgentMemoryStore(paths)
  expect(await store.readIdentity(WOO_MEMORY_AGENT)).toBe('- a')
})
