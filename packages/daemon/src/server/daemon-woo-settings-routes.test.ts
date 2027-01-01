import { mkdtemp, rm, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { afterEach, describe, expect, vi, it } from 'vitest'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { WooSettingsStore } from '../settings/woo-settings-store.js'
import { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { registerWooSettingsRoutes } from './daemon-woo-settings-routes.js'
import { configureDaemonMiddleware } from './daemon-route-helpers.js'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-woo-settings-'))
  directories.push(root)
  const paths = resolveCowooPaths(root)
  const store = await WooSettingsStore.open(paths)
  const app = new Hono()
  const token = 'woo-settings-test-token'
  const url = '/api/settings/woo'
  configureDaemonMiddleware(app, token, new TurnMcpCredentials())
  const updated = vi.fn()
  registerWooSettingsRoutes(app, store, new EngineSettingsStore(paths), updated)

  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  return {
    updated,
    root,
    paths,
    store,
    unauthenticated: () => app.request(url),
    read: () => app.request(url, { headers }),
    write: (settings: unknown) =>
      app.request(url, { method: 'PUT', headers, body: JSON.stringify(settings) })
  }
}

describe('Woo settings routes', () => {
  it('requires authentication and reads safe defaults without creating a settings file', async () => {
    const { root, unauthenticated, read } = await setup()
    expect((await unauthenticated()).status).toBe(401)
    const response = await read()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      settings: {
        engine: null,
        model: null,
        permissionMode: 'ask',
        reasoning: null,
        projectDirectory: join(homedir(), 'Cowoo'),
        dailyReviewEnabled: true,
        dailyReviewTime: '09:00'
      }
    })
    await expect(stat(join(root, 'woo-settings.json'))).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('keeps earlier snapshots and reads updated settings on the next call and after restart', async () => {
    const { root, paths, store, write } = await setup()
    const previous = store.get()
    const updated = {
      ...previous,
      engine: 'claude',
      projectDirectory: join(root, 'projects'),
      dailyReviewEnabled: false,
      dailyReviewTime: '13:40'
    }
    const response = await write(updated)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ settings: updated })
    expect(previous.engine).toBeNull()
    expect(store.get()).toEqual(updated)
    expect((await WooSettingsStore.open(paths)).get()).toEqual(updated)
    if (process.platform !== 'win32') {
      expect((await stat(join(root, 'woo-settings.json'))).mode & 0o777).toBe(0o600)
    }
  })

  it('rejects invalid schedules, paths, engines, permissions, and thinking levels', async () => {
    const { store, write } = await setup()
    const previous = store.get()
    for (const settings of [
      { ...previous, dailyReviewTime: '24:00' },
      { ...previous, projectDirectory: 'relative/path' },
      { ...previous, engine: 'custom:Unknown' },
      { ...previous, engine: 'codex', permissionMode: 'accept-edits' },
      { ...previous, engine: 'pi', reasoning: { model: 'test', effort: 'unsupported' } }
    ]) {
      expect((await write(settings)).status).toBe(400)
    }
    expect(store.get()).toEqual(previous)
  })
})

it('serializes connector changes and preserves owner on unrelated settings writes', async () => {
  const { store, write, paths, updated } = await setup()
  const initial = store.get()
  const owner = { appId: 'app', botId: 'bot', idType: 'union_id', id: 'owner' } as const
  await Promise.all([
    store.patch((s) => ({ ...s, feishuOwner: owner })),
    store.patch((s) => ({ ...s, dailyReviewEnabled: false }))
  ])
  expect(store.get()).toMatchObject({ dailyReviewEnabled: false, feishuOwner: owner })
  await write({ ...initial, dailyReviewTime: '12:00' })
  expect(updated).toHaveBeenCalledWith(
    false,
    expect.objectContaining({ feishuOwner: owner, dailyReviewTime: '12:00' })
  )
  await write({ ...initial, feishuOwner: null })
  expect((await WooSettingsStore.open(paths)).get().feishuOwner).toBeNull()
})
