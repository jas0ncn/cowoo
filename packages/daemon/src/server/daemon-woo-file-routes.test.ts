import { Hono } from 'hono'
import { CowooDatabase } from '../db/cowoo-database.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { AgentMemoryStore } from '../agents/agent-memory-store.js'
import { WooAgentFiles, WOO_MEMORY_AGENT } from '../woo/woo-agent-files.js'
import { FollowUpsStore } from '../woo/follow-ups-store.js'
import { UserProfileStore } from '../woo/user-profile-store.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { registerWooFileRoutes } from './daemon-woo-file-routes.js'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach((r) => rmSync(r, { recursive: true, force: true })))

it('round-trips versions, returns 409 conflicts and 422 drafts', async () => {
  const root = mkdtempSync(join(tmpdir(), 'cowoo-files-'))
  roots.push(root)
  const paths = resolveCowooPaths(root)
  const app = new Hono()
  registerWooFileRoutes(
    app,
    new UserProfileStore(new CowooDatabase(':memory:').db),
    new FollowUpsStore(paths),
    new WooAgentFiles(new AgentMemoryStore(paths))
  )
  const put = (file: string, body: unknown) =>
    app.request(`/api/woo/files/${file}`, {
      method: 'PUT',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' }
    })

  for (const file of ['shared-notes', 'follow-ups', 'identity', 'memory']) {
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
  const big = Array.from({ length: 61 }, () => '- x').join('\n')
  const cur = await (await app.request('/api/woo/files/shared-notes')).json()
  const draft = await put('shared-notes', { content: big, expectedVersion: cur.version })
  expect(draft.status).toBe(422)
  expect((await (await app.request('/api/woo/files/shared-notes')).json()).draft).toBe(big)
  // Desktop saves land in the files the turn runner reads.
  const store = new AgentMemoryStore(paths)
  expect(await store.readIdentity(WOO_MEMORY_AGENT)).toBe('- a')
  expect(await store.readMemoryIndex(WOO_MEMORY_AGENT)).toBe('- a')
})
