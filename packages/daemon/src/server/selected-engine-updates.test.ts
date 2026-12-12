import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { EngineVersionUpdatesResponseSchema, type EngineKind } from '@cowoo/shared'
import { Hono } from 'hono'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ProjectRepository } from '../db/project-repository.js'
import { EngineInstaller } from '../engines/engine-installer.js'
import { EngineOperations } from '../engines/engine-operations.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { registerProjectAndSettingsRoutes } from './daemon-settings-routes.js'

let directory: string
let home: string
let settings: EngineSettingsStore
let installer: EngineInstaller
let operations: EngineOperations
let app: Hono

const release = vi.fn(async (url: string) => {
  if (url === 'https://cursor.com/install') {
    const response = new Response(
      'https://downloads.cursor.com/lab/2026.12.05-abcd1234/darwin/arm64/agent-cli-package.tar.gz'
    )
    Object.defineProperty(response, 'url', { value: url })
    return response
  }
  if (url.endsWith('.sha256')) return new Response('a'.repeat(64))
  if (url.endsWith('/stable')) return new Response('2.1.80\n')
  if (url.includes('/claude-code-releases/')) return new Response('2.1.90\n')
  return Response.json({
    version: '3.0.0',
    dist: {
      tarball: 'https://registry.npmjs.org/engine.tgz',
      integrity: `sha512-${Buffer.alloc(64, 1).toString('base64')}`
    }
  })
})

it.skipIf(process.platform !== 'darwin')(
  'adopts the selected legacy Cursor, upgrades it, and removes only owned copies',
  async () => {
    const root = join(directory, 'data/engines/cursor')
    const legacy = join(root, 'install-Ab12Cd/dist-package/cursor-agent')
    const next = join(root, 'managed/install-next/dist-package/cursor-agent')
    const other = join(root, 'install-Xy98Zk/external-script')
    await executable(legacy, "console.log('2026.12.04-3564be9');")
    await executable(next, "console.log('2026.12.05-abcd1234');")
    await executable(other, "console.log('keep this file');")
    await settings.update('cursor', { executableOverride: legacy, env: { PATH: '/usr/bin:/bin' } })

    const selected = await (await app.request('/api/settings/engines')).json()
    expect(
      selected.engines.find((probe: { engine: string }) => probe.engine === 'cursor')
    ).toMatchObject({ executablePath: legacy, version: '2026.12.04-3564be9' })
    expect(selected.settings.cursor).toMatchObject({
      executableOverride: '',
      preferredSource: 'managed',
      managedInstallation: { executablePath: legacy, legacyExecutablePath: legacy }
    })
    vi.spyOn(installer, 'install').mockResolvedValue({
      executablePath: next,
      version: '2026.12.05-abcd1234'
    })
    expect((await start('cursor', await target('cursor'))).status).toBe(202)
    await result('cursor')
    expect(settings.get('cursor').managedInstallation).toMatchObject({
      executablePath: next,
      legacyExecutablePath: legacy
    })
    expect(
      (
        await app.request('/api/settings/engines/cursor/operations', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"kind":"uninstall"}'
        })
      ).status
    ).toBe(202)
    await vi.waitFor(async () => {
      await expect(access(legacy)).rejects.toMatchObject({ code: 'ENOENT' })
      await expect(access(next)).rejects.toMatchObject({ code: 'ENOENT' })
    })
    await result('cursor')
    expect(settings.get('cursor').managedInstallation).toBeUndefined()
    await expect(access(other)).resolves.toBeUndefined()
  }
)

it.skipIf(process.platform !== 'darwin')(
  'offers direct uninstall for a recognized legacy Cursor without an upgrade',
  async () => {
    const legacy = join(directory, 'data/engines/cursor/install-Ab12Cd/dist-package/cursor-agent')
    await executable(legacy, "console.log('2026.12.04-3564be9');")
    await settings.update('cursor', { executableOverride: legacy, env: { PATH: '/usr/bin:/bin' } })
    await app.request('/api/settings/engines')
    expect(settings.get('cursor').managedInstallation?.executablePath).toBe(legacy)
    expect(
      (
        await app.request('/api/settings/engines/cursor/operations', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{"kind":"uninstall"}'
        })
      ).status
    ).toBe(202)
    await result('cursor')
    await expect(access(legacy)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(settings.get('cursor').managedInstallation).toBeUndefined()
  }
)

it.skipIf(process.platform !== 'darwin')(
  'keeps a linked legacy-shaped installation external',
  async () => {
    const root = join(directory, 'data/engines/cursor')
    const external = join(directory, 'external/dist-package/cursor-agent')
    const path = join(root, 'install-Ab12Cd/dist-package/cursor-agent')
    await executable(external, "console.log('2026.12.04-3564be9');")
    await mkdir(root, { recursive: true })
    await symlink(join(directory, 'external'), join(root, 'install-Ab12Cd'))
    await settings.update('cursor', { executableOverride: path, env: { PATH: '/usr/bin:/bin' } })
    expect(await candidate('cursor')).toMatchObject({ action: 'manual', reason: 'unknown-source' })
    expect(settings.get('cursor').managedInstallation).toBeUndefined()
  }
)

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'cowoo-selected-updates-'))
  home = join(directory, 'user')
  const paths = resolveCowooPaths(join(directory, 'data'))
  settings = new EngineSettingsStore(paths)
  installer = new EngineInstaller(paths)
  operations = new EngineOperations(installer, settings)
  for (const engine of Object.keys(settings.getAll())) {
    if (engine !== 'acp_custom')
      await settings.update(engine, { executableOverride: join(directory, 'missing') })
  }
  app = new Hono()
  registerProjectAndSettingsRoutes(
    app,
    {} as ProjectRepository,
    settings,
    undefined,
    installer,
    operations
  )
  release.mockClear()
  vi.stubGlobal('fetch', release)
})

afterEach(async () => {
  await operations.stop()
  vi.unstubAllGlobals()
  await rm(directory, { recursive: true, force: true, maxRetries: 5 })
})

async function executable(path: string, code: string) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `#!${process.execPath}\n${code}`, { mode: 0o700 })
}

async function candidate(engine: EngineKind) {
  const response = await app.request('/api/settings/engines/updates')
  expect(response.status).toBe(200)
  return EngineVersionUpdatesResponseSchema.parse(await response.json()).selectedUpdates.find(
    (entry) => entry.engine === engine
  )
}

async function target(engine: EngineKind) {
  const selected = await candidate(engine)
  expect(selected?.action).toBe('update')
  if (selected?.action !== 'update') throw new Error('Expected a selectable update')
  return selected.updateTarget
}

async function start(engine: EngineKind, updateTarget: string | undefined) {
  return app.request(`/api/settings/engines/${engine}/operations`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'update', updateTarget })
  })
}

async function result(engine: EngineKind, error?: string) {
  await vi.waitFor(
    () =>
      expect(operations.list().find((op) => op.engine === engine)).toMatchObject(
        error ? { status: 'failed', error } : { status: 'succeeded' }
      ),
    { timeout: 4000 }
  )
}

async function nativeClaude(completes = true) {
  const path = join(home, '.local/bin/claude')
  const old = join(home, '.local/share/claude/versions/2.1.76')
  const next = join(home, '.local/share/claude/versions/2.1.80')
  const marker = join(home, 'claude-invocation')
  await executable(next, "console.log('2.1.80 (Claude Code)')\n")
  await executable(
    old,
    `
const { writeFileSync, renameSync, symlinkSync } = require('node:fs');
if (process.argv[2] === '--version') console.log('2.1.76 (Claude Code)');
else {
  writeFileSync(${JSON.stringify(marker)}, JSON.stringify({args: process.argv.slice(2), cwd:process.cwd()}));
  if (${completes}) {
    symlinkSync(${JSON.stringify(next)}, ${JSON.stringify(path + '.next')});
    renameSync(${JSON.stringify(path + '.next')}, ${JSON.stringify(path)});
  }
}
`
  )
  await mkdir(dirname(path), { recursive: true })
  await symlink(old, path)
  await mkdir(join(home, '.claude'), { recursive: true })
  await writeFile(join(home, '.claude/settings.json'), '{"autoUpdatesChannel":"stable"}')
  await settings.update('claude', {
    executableOverride: path,
    env: { HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), DISABLE_UPDATES: '' }
  })
  return { path, old, next, marker }
}

it.skipIf(process.platform !== 'darwin')(
  'uses the native Claude stable channel and retains the selected launcher',
  async () => {
    const fixture = await nativeClaude()
    expect(await candidate('claude')).toMatchObject({ latestVersion: '2.1.80', action: 'update' })
    expect(release.mock.calls.flat()).toContainEqual(
      expect.stringMatching(/claude-code-releases\/stable$/u)
    )
    expect((await start('claude', undefined)).status).toBe(400)
    expect((await start('claude', await target('claude'))).status).toBe(202)
    await result('claude')
    expect(JSON.parse(await readFile(fixture.marker, 'utf8'))).toMatchObject({ args: ['update'] })
    expect(await readlink(fixture.path)).toBe(fixture.next)
    expect(settings.get('claude').executableOverride).toBe(fixture.path)
    expect(await candidate('claude')).toBeUndefined()
  }
)

it.skipIf(process.platform !== 'darwin')(
  'rejects a stale Claude target and offers a manual path for a version-pinned entry',
  async () => {
    const fixture = await nativeClaude()
    const previous = await target('claude')
    await settings.update('claude', { executableOverride: fixture.old })
    expect((await start('claude', previous)).status).toBe(202)
    await result('claude', 'stale-update-target')
    await expect(access(fixture.marker)).rejects.toMatchObject({ code: 'ENOENT' })
    await app.request('/api/settings/engines')
    expect(await candidate('claude')).toMatchObject({ action: 'manual', reason: 'fixed-version' })
  }
)

it.skipIf(process.platform !== 'darwin')(
  'fails when a native update exits zero without changing the selected version',
  async () => {
    const fixture = await nativeClaude(false)
    expect((await start('claude', await target('claude'))).status).toBe(202)
    await result('claude', 'version-unchanged')
    expect(await readlink(fixture.path)).toBe(fixture.old)
  }
)

it.skipIf(process.platform !== 'darwin')(
  'rejects a target when the native launcher changed versions after the preview',
  async () => {
    const fixture = await nativeClaude()
    const previous = await target('claude')
    const externallyUpdated = join(dirname(fixture.old), '2.1.77')
    await executable(externallyUpdated, "console.log('2.1.77 (Claude Code)')\n")
    await rm(fixture.path)
    await symlink(externallyUpdated, fixture.path)
    expect((await start('claude', previous)).status).toBe(202)
    await result('claude', 'stale-update-target')
    await expect(access(fixture.marker)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readlink(fixture.path)).toBe(externallyUpdated)
  }
)

it.skipIf(process.platform !== 'darwin')(
  'updates the package owning the Volta shim and preserves project configuration',
  async () => {
    const volta = join(home, '.volta')
    const path = join(volta, 'bin/codex')
    const shim = join(volta, 'bin/volta-shim')
    const receipt = join(volta, 'tools/user/bins/codex.json')
    const image = join(volta, 'tools/image/packages/@openai/codex/bin/codex')
    const marker = join(volta, 'update-invocation')
    const project = join(home, 'package.json')
    const projectJson = '{"volta":{"node":"24.18.0"}}'
    await executable(
      shim,
      `console.log('codex-cli ' + require(${JSON.stringify(receipt)}).version);`
    )
    await executable(image, "console.log('codex-cli 1.0.0');")
    await executable(
      join(volta, 'bin/volta'),
      `
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
if (args.join(' ') === 'which codex') console.log(${JSON.stringify(image)});
else if (args.join(' ') === 'install @openai/codex@3.0.0' && process.env.VOLTA_HOME === ${JSON.stringify(volta)}) {
  writeFileSync(${JSON.stringify(marker)}, JSON.stringify({args, cwd:process.cwd()}));
  writeFileSync(${JSON.stringify(receipt)}, JSON.stringify({name:'codex',package:'@openai/codex',version:'3.0.0'}));
} else process.exit(1);
`
    )
    await symlink(shim, path)
    await mkdir(dirname(receipt), { recursive: true })
    await writeFile(receipt, '{"name":"codex","package":"@openai/codex","version":"1.0.0"}')
    await writeFile(project, projectJson)
    await settings.update('codex', {
      executableOverride: path,
      env: { HOME: home, VOLTA_HOME: volta }
    })
    const updateTarget = await target('codex')
    expect((await start('codex', updateTarget)).status).toBe(202)
    await result('codex')
    expect(JSON.parse(await readFile(marker, 'utf8'))).toEqual({
      args: ['install', '@openai/codex@3.0.0'],
      cwd: await realpath(tmpdir())
    })
    expect(await readFile(project, 'utf8')).toBe(projectJson)
    expect(settings.get('codex').executableOverride).toBe(path)
    await writeFile(receipt, '{"name":"codex","package":"different-package","version":"1.0.0"}')
    await app.request('/api/settings/engines')
    expect(await candidate('codex')).toMatchObject({ action: 'manual', reason: 'source-conflict' })
  }
)

it.skipIf(!['darwin', 'win32'].includes(process.platform))(
  'updates a selected Cowoo version and refuses to start while it is in use',
  async () => {
    const root = join(directory, 'data/engines/pi/managed')
    const version = '1.0.0'
    const old = join(root, 'install-old/pi.cjs')
    const next = join(root, 'install-new/pi.cjs')
    await executable(old, `console.log(${JSON.stringify(version)});`)
    await executable(next, "console.log('3.0.0');")
    await settings.update('pi', { executableOverride: '' })
    await settings.setManagedInstallation('pi', { executablePath: old, version }, true)
    const install = vi
      .spyOn(installer, 'install')
      .mockResolvedValue({ executablePath: next, version: '3.0.0' })
    const updateTarget = await target('pi')
    const unlock = operations.acquire('pi')
    expect((await start('pi', updateTarget)).status).toBe(202)
    await result('pi', 'engine-in-use')
    expect(install).not.toHaveBeenCalled()
    unlock()
    expect((await start('pi', updateTarget)).status).toBe(202)
    await result('pi')
    expect(settings.get('pi')).toMatchObject({
      executableOverride: '',
      preferredSource: 'managed',
      managedInstallation: { executablePath: next }
    })
  }
)
