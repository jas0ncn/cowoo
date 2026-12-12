import {
  EngineVersionUpdatesResponseSchema,
  type AllEngineCliSettings,
  type EngineKind
} from '@cowoo/shared'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ProjectRepository } from '../db/project-repository.js'
import { EngineQuotaService } from '../engine-quota/engine-quota-service.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { registerProjectAndSettingsRoutes } from './daemon-settings-routes.js'

const { probe } = vi.hoisted(() => ({
  probe: vi.fn(async (settings: AllEngineCliSettings) => {
    const override = settings.codex.executableOverride
    const managed = settings.codex.managedInstallation
    const executablePath =
      override ||
      (settings.codex.preferredSource === 'managed'
        ? managed?.executablePath
        : settings.codex.env.PATH) ||
      '/path/codex'
    return [
      {
        engine: 'codex' as const,
        transport: 'codex-app-server' as const,
        available: true,
        executablePath,
        version: executablePath === managed?.executablePath ? managed.version : 'codex-cli 1.5.0'
      }
    ]
  })
}))
vi.mock('@cowoo/agent-engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@cowoo/agent-engine')>()),
  probeInstalledEngines: probe
}))
vi.mock('../engines/engine-install-sources.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../engines/engine-install-sources.js')>()
  return {
    ...original,
    readManagedEngineReleaseVersion: (engine: EngineKind) =>
      original.readManagedEngineReleaseVersion(engine, 'win32', 'x64')
  }
})

let home: string
let app: Hono
let settings: EngineSettingsStore
let onQuotaSettingsChanged: ReturnType<typeof vi.spyOn>

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'cowoo-engine-updates-'))
  settings = new EngineSettingsStore(resolveCowooPaths(home))
  const quota = new EngineQuotaService({
    engineSettingsStore: settings,
    broadcast: () => {},
    hasActiveClients: () => false
  })
  onQuotaSettingsChanged = vi.spyOn(quota, 'onSettingsChanged').mockImplementation(() => {})
  app = new Hono()
  registerProjectAndSettingsRoutes(app, {} as ProjectRepository, settings, quota)
  probe.mockClear()
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(home, { recursive: true, force: true })
})

function manifest(version: string, integrity = `sha512-${Buffer.alloc(64, 1).toString('base64')}`) {
  return Response.json({
    version,
    dist: { integrity, tarball: 'https://registry.npmjs.org/package.tgz' }
  })
}

async function getUpdates() {
  const response = await app.request('/api/settings/engines/updates')
  expect(response.status).toBe(200)
  return EngineVersionUpdatesResponseSchema.parse(await response.json())
}

it('compares the external executable and managed version to their own release channels', async () => {
  const metadata = vi.fn(async (url: string) =>
    url.endsWith('/win32-x64') ? manifest('2.0.0-win32-x64') : manifest('3.0.0')
  )
  vi.stubGlobal('fetch', metadata)
  await settings.setManagedInstallation(
    'codex',
    { executablePath: '/managed/codex.exe', version: 'codex-cli 1.0.0' },
    false
  )
  expect(await getUpdates()).toEqual({
    updates: [{ engine: 'codex', installedVersion: 'codex-cli 1.5.0', latestVersion: '3.0.0' }],
    managedUpdates: [
      { engine: 'codex', installedVersion: 'codex-cli 1.0.0', latestVersion: '2.0.0' }
    ],
    selectedUpdates: [
      {
        engine: 'codex',
        executablePath: '/path/codex',
        installedVersion: 'codex-cli 1.5.0',
        latestVersion: '3.0.0',
        action: 'manual',
        reason: 'unknown-source',
        manualUrl: 'https://developers.openai.com/codex/cli'
      }
    ]
  })
  expect(metadata.mock.calls.map(([url]) => url)).toEqual(
    expect.arrayContaining([
      'https://registry.npmjs.org/@openai/codex/latest',
      'https://registry.npmjs.org/%40openai%2Fcodex/win32-x64'
    ])
  )
})

it('keeps unverified managed releases out of notices and compares registry prereleases', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('dsh')) return manifest('0.2.2-rc.10')
      if (url.includes('codebuddy')) return manifest('9.0.0', 'sha512-invalid')
      return manifest('1.5.0')
    })
  )
  await settings.setManagedInstallation(
    'deepseek_harness',
    { executablePath: '/managed/dsh', version: 'dsh v0.2.2-rc.8' },
    false
  )
  await settings.setManagedInstallation(
    'codebuddy',
    { executablePath: '/managed/codebuddy', version: '2.0.0' },
    false
  )
  expect((await getUpdates()).managedUpdates).toEqual([
    {
      engine: 'deepseek_harness',
      installedVersion: 'dsh v0.2.2-rc.8',
      latestVersion: '0.2.2-rc.10'
    }
  ])
})

it('refreshes probes and quota after a PATH-only settings change', async () => {
  await app.request('/api/settings/engines')
  const response = await app.request('/api/settings/engines/codex', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ env: { PATH: '/new-path/codex' } })
  })
  expect(response.status).toBe(200)
  expect((await response.json()).engines[0].executablePath).toBe('/new-path/codex')
  expect(probe).toHaveBeenCalledTimes(2)
  expect(onQuotaSettingsChanged).toHaveBeenCalledOnce()
})
