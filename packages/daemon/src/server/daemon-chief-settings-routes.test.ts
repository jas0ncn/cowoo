import { mkdtemp, rm, stat } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { afterEach, describe, expect, it } from 'vitest'
import { TurnMcpCredentials } from '../mcp/turn-mcp-credentials.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { ChiefSettingsStore } from '../settings/chief-settings-store.js'
import { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { registerChiefSettingsRoutes } from './daemon-chief-settings-routes.js'
import { configureDaemonMiddleware } from './daemon-route-helpers.js'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'cowoo-chief-settings-'))
  directories.push(root)
  const paths = resolveCowooPaths(root)
  const store = await ChiefSettingsStore.open(paths)
  const app = new Hono()
  const token = 'chief-settings-test-token'
  const url = '/api/settings/chief'
  configureDaemonMiddleware(app, token, new TurnMcpCredentials())
  registerChiefSettingsRoutes(app, store, new EngineSettingsStore(paths))

  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  return {
    root,
    paths,
    store,
    unauthenticated: () => app.request(url),
    read: () => app.request(url, { headers }),
    write: (settings: unknown) =>
      app.request(url, { method: 'PUT', headers, body: JSON.stringify(settings) })
  }
}

describe('Chief settings routes', () => {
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
    await expect(stat(join(root, 'chief-settings.json'))).rejects.toMatchObject({ code: 'ENOENT' })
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
    expect((await ChiefSettingsStore.open(paths)).get()).toEqual(updated)
    if (process.platform !== 'win32') {
      expect((await stat(join(root, 'chief-settings.json'))).mode & 0o777).toBe(0o600)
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
