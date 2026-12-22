import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ProjectRepository } from '../db/project-repository.js'
import { EngineAuthentication } from '../engines/engine-authentication.js'
import { openEngineSignInTerminal } from '../engines/engine-sign-in-terminal.js'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { EngineSettingsStore } from '../settings/engine-settings-store.js'
import { registerProjectAndSettingsRoutes } from './daemon-settings-routes.js'

vi.mock('../engines/engine-sign-in-terminal.js', () => ({
  supportsEngineSignInTerminal: () => true,
  openEngineSignInTerminal: vi.fn(async () => {})
}))

const signIn = '/api/settings/engines/claude/sign-in'
const signOut = '/api/settings/engines/claude/sign-out'
const agySignIn = '/api/settings/engines/antigravity/sign-in'
const agySignOut = '/api/settings/engines/antigravity/sign-out'
let directory: string
let state: string
let authorize: string
let failure: string
let versionGate: string
let versionStarted: string
let app: Hono
let authentication: EngineAuthentication

beforeEach(async () => {
  vi.mocked(openEngineSignInTerminal).mockClear()
  directory = await mkdtemp(join(tmpdir(), 'cowoo-engine-auth-'))
  state = join(directory, 'account-state')
  authorize = join(directory, 'browser-authorization')
  failure = join(directory, 'fail')
  versionGate = join(directory, 'pause-version-probe')
  versionStarted = join(directory, 'version-probe-started')
  const executableOverride = join(directory, 'claude.mjs')
  await writeFile(
    executableOverride,
    `import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
const [command, action] = process.argv.slice(2)
const state = ${JSON.stringify(state)}
const authorize = ${JSON.stringify(authorize)}
const failure = ${JSON.stringify(failure)}
if (command === '--version') {
  if (existsSync(${JSON.stringify(versionGate)})) {
    writeFileSync(${JSON.stringify(versionStarted)}, '')
    while (existsSync(${JSON.stringify(versionGate)})) await sleep(20)
  }
  console.log('2.1.337 (Claude Code)')
} else if (command === 'auth' && action === 'status') {
  console.log(JSON.stringify({loggedIn: existsSync(state) && readFileSync(state, 'utf8') === 'signed-in'}))
} else if (command === 'auth') {
  if (existsSync(failure)) {
    console.error('PRIVATE_CLI_DIAGNOSTIC_TEST')
    process.exit(3)
  }
  if (action === 'login') {
    while (!existsSync(authorize)) await sleep(20)
    if (readFileSync(authorize, 'utf8') !== 'declined') writeFileSync(state, 'signed-in')
  } else if (action === 'logout') {
    writeFileSync(state, 'signed-out')
  } else process.exit(2)
} else process.exit(2)
`
  )
  const store = new EngineSettingsStore(resolveCowooPaths(directory))
  for (const engine of Object.keys(store.getAll())) {
    if (engine !== 'acp_custom') {
      await store.update(engine, { executableOverride: join(directory, 'missing-cli') })
    }
  }
  await store.update('claude', { executableOverride })
  await store.update('pi', { executableOverride })
  authentication = new EngineAuthentication()
  app = new Hono()
  registerProjectAndSettingsRoutes(
    app,
    {} as ProjectRepository,
    store,
    undefined,
    undefined,
    undefined,
    authentication
  )
})

afterEach(async () => {
  await authentication.stop()
  await rm(directory, { recursive: true, force: true, maxRetries: 5 })
})

it('reports browser login as pending, verifies sign-in, and returns the actual status after sign-out', async () => {
  const settings = await (await app.request('/api/settings/engines')).json()
  expect(settings.engines).toContainEqual(
    expect.objectContaining({
      engine: 'claude',
      signInMode: 'background',
      supportsSignOut: true,
      signOutMode: 'background'
    })
  )
  expect(settings.engines).toContainEqual(
    expect.objectContaining({ engine: 'pi', supportsSignOut: false })
  )
  expect(await (await app.request(signIn)).json()).toEqual({ status: 'signed-out' })
  const started = await app.request(signIn, { method: 'POST' })
  expect(started.status).toBe(202)
  expect(await started.json()).toEqual({ started: true, mode: 'background' })
  expect(await (await app.request(signIn)).json()).toEqual({
    status: 'unknown',
    signInOperation: 'running'
  })
  expect((await app.request(signOut, { method: 'POST' })).status).toBe(409)
  expect((await app.request(signIn, { method: 'POST' })).status).toBe(409)

  await writeFile(authorize, '')
  await vi.waitFor(
    async () => {
      expect(await (await app.request(signIn)).json()).toEqual({ status: 'signed-in' })
    },
    { timeout: 15_000 }
  )

  const signedOut = await app.request(signOut, { method: 'POST' })
  expect(signedOut.status).toBe(200)
  expect(await signedOut.json()).toEqual({ status: 'signed-out' })
  expect(await (await app.request(signIn)).json()).toEqual({ status: 'signed-out' })
  expect((await app.request('/api/settings/engines/pi/sign-out', { method: 'POST' })).status).toBe(
    409
  )
}, 30_000)

it('reports CLI failures with safe errors and preserves the observed account state', async () => {
  await writeFile(failure, '')
  expect((await app.request(signIn, { method: 'POST' })).status).toBe(202)
  await vi.waitFor(
    async () => {
      expect(await (await app.request(signIn)).json()).toEqual({
        status: 'signed-out',
        signInOperation: 'failed'
      })
    },
    { timeout: 3_000 }
  )

  await writeFile(state, 'signed-in')
  const result = await app.request(signOut, { method: 'POST' })
  expect(result.status).toBe(502)
  expect(await result.json()).toEqual({ error: 'The engine could not sign out.' })
  expect(await (await app.request(signIn)).json()).toEqual({ status: 'signed-in' })
})

it('cancels an unfinished browser login before starting a requested terminal fallback', async () => {
  expect((await app.request(signIn, { method: 'POST' })).status).toBe(202)
  expect(await (await app.request(signIn)).json()).toEqual({
    status: 'unknown',
    signInOperation: 'running'
  })
  const terminal = await app.request(`${signIn}?mode=terminal`, { method: 'POST' })
  expect(terminal.status).toBe(202)
  expect(await terminal.json()).toEqual({ started: true, mode: 'terminal' })
  expect(openEngineSignInTerminal).toHaveBeenCalledExactlyOnceWith(
    'claude',
    expect.objectContaining({ args: [join(directory, 'claude.mjs'), 'auth', 'login'] }),
    expect.objectContaining({ executableOverride: join(directory, 'claude.mjs') })
  )
  expect(await (await app.request(signIn)).json()).toEqual({ status: 'signed-out' })
})

it('does not report sign-in complete based on the CLI exit code alone', async () => {
  expect((await app.request(signIn, { method: 'POST' })).status).toBe(202)
  await writeFile(authorize, 'declined')
  await vi.waitFor(
    async () => {
      expect(await (await app.request(signIn)).json()).toEqual({
        status: 'signed-out',
        signInOperation: 'failed'
      })
    },
    { timeout: 3_000 }
  )
})

it('never signs out with an old executable and a newly selected profile', async () => {
  await writeFile(state, 'signed-in')
  await writeFile(versionGate, '')
  const pending = app.request(signOut, { method: 'POST' })
  await vi.waitFor(() => access(versionStarted), { timeout: 3_000 })
  const nextExecutable = join(directory, 'other-claude.mjs')
  await writeFile(nextExecutable, "console.log('2.1.337 (Claude Code)')\n")
  const updated = app.request('/api/settings/engines/claude', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      executableOverride: nextExecutable,
      env: { CLAUDE_CONFIG_DIR: join(directory, 'new-profile') }
    })
  })
  await vi.waitFor(async () => {
    expect(await readFile(join(directory, 'engine-settings.json'), 'utf8')).toContain(
      'other-claude.mjs'
    )
  })
  await rm(versionGate)
  expect((await updated).status).toBe(200)
  expect((await pending).status).toBe(409)
  expect(await readFile(state, 'utf8')).toBe('signed-in')
})

it('requires an explicit terminal sign-in for older Antigravity installs', async () => {
  const executableOverride = join(directory, 'agy-legacy.mjs')
  await writeFile(executableOverride, "console.log('1.4.12')\n")
  const settings = await app.request('/api/settings/engines/antigravity', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ executableOverride })
  })
  expect((await settings.json()).engines).toContainEqual(
    expect.objectContaining({
      engine: 'antigravity',
      signInMode: 'terminal',
      signInTerminalReason: 'provider-interaction'
    })
  )
  for (const path of [agySignIn, `${agySignIn}?mode=background`]) {
    const blocked = await app.request(path, { method: 'POST' })
    expect(blocked.status).toBe(409)
    expect(await blocked.json()).toMatchObject({ code: 'terminal-required' })
  }
  expect(openEngineSignInTerminal).not.toHaveBeenCalled()
  const terminal = await app.request(`${agySignIn}?mode=terminal`, { method: 'POST' })
  expect(terminal.status).toBe(202)
  expect(await terminal.json()).toEqual({ started: true, mode: 'terminal' })
  expect(openEngineSignInTerminal).toHaveBeenCalledExactlyOnceWith(
    'antigravity',
    expect.objectContaining({ args: [executableOverride] }),
    expect.objectContaining({ executableOverride })
  )
})

it('starts native Antigravity after an explicit terminal request and observes the account status', async () => {
  const executableOverride = join(directory, 'agy.mjs')
  await writeFile(
    executableOverride,
    `import { readFileSync, writeFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const args = process.argv.slice(2)
if (args[0] === '--version') console.log('1.5.27')
else if (args[0] === 'acp') {
  createInterface({input: process.stdin}).on('line', (line) => {
    const { id, method } = JSON.parse(line)
    if (method !== 'initialize' && method !== 'session/list') process.exit(3)
    const body = method === 'initialize'
      ? { result: {} }
      : readFileSync(${JSON.stringify(state)}, 'utf8') === 'signed-in'
        ? { result: { sessions: [] } }
        : { error: { code: -32000, message: 'Authentication required' } }
    console.log(JSON.stringify({jsonrpc: '2.0', id, ...body}))
  })
} else if (args.length === 0) {
  createInterface({input: process.stdin}).once('line', (line) => {
    if (line !== 'fixture-code') process.exit(4)
    writeFileSync(${JSON.stringify(state)}, 'signed-in')
  })
} else process.exit(2)
`
  )
  await writeFile(state, 'signed-out')
  const settings = await app.request('/api/settings/engines/antigravity', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ executableOverride })
  })
  expect(settings.status).toBe(200)
  expect((await settings.json()).engines).toContainEqual(
    expect.objectContaining({
      engine: 'antigravity',
      signInMode: 'terminal',
      signInTerminalReason: 'provider-interaction',
      supportsSignOut: true,
      signOutMode: 'terminal',
      signOutTerminalReason: 'provider-interaction'
    })
  )
  for (const action of [agySignIn, agySignOut]) {
    for (const path of [action, `${action}?mode=background`]) {
      const blocked = await app.request(path, { method: 'POST' })
      expect(blocked.status).toBe(409)
      expect(await blocked.json()).toMatchObject({ code: 'terminal-required' })
    }
  }
  expect(openEngineSignInTerminal).not.toHaveBeenCalled()

  const login = await app.request(`${agySignIn}?mode=terminal`, { method: 'POST' })
  expect(login.status).toBe(202)
  expect(await login.json()).toEqual({ started: true, mode: 'terminal' })
  expect(openEngineSignInTerminal).toHaveBeenCalledExactlyOnceWith(
    'antigravity',
    expect.objectContaining({ args: [executableOverride] }),
    expect.objectContaining({ executableOverride })
  )
  expect(await (await app.request(agySignIn)).json()).toEqual({ status: 'signed-out' })
  const invocation = vi.mocked(openEngineSignInTerminal).mock.calls[0]![1]
  const shell = spawn(invocation.command, invocation.args, { stdio: ['pipe', 'ignore', 'ignore'] })
  const exited = once(shell, 'exit')
  shell.stdin.end('fixture-code\n')
  await expect(exited).resolves.toEqual([0, null])
  expect(await (await app.request(agySignIn)).json()).toEqual({ status: 'signed-in' })

  vi.mocked(openEngineSignInTerminal).mockClear()
  const logout = await app.request(`${agySignOut}?mode=terminal`, { method: 'POST' })
  expect(logout.status).toBe(202)
  expect(await logout.json()).toEqual({ started: true, mode: 'terminal' })
  expect(openEngineSignInTerminal).toHaveBeenCalledExactlyOnceWith(
    'antigravity',
    expect.objectContaining({ args: [executableOverride] }),
    expect.objectContaining({ executableOverride }),
    'sign-out'
  )
  expect(await (await app.request(agySignIn)).json()).toEqual({ status: 'signed-in' })
  await writeFile(state, 'signed-out')
  expect(await (await app.request(agySignIn)).json()).toEqual({ status: 'signed-out' })

  const customProfile = await app.request('/api/settings/engines/antigravity', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ extraArgs: '--gemini-dir /acp-only' })
  })
  expect((await customProfile.json()).engines).toContainEqual(
    expect.objectContaining({
      engine: 'antigravity',
      supportsSignIn: false,
      supportsSignOut: false
    })
  )
  expect((await app.request(`${agySignIn}?mode=terminal`, { method: 'POST' })).status).toBe(409)
  expect((await app.request(`${agySignOut}?mode=terminal`, { method: 'POST' })).status).toBe(409)
  expect(openEngineSignInTerminal).toHaveBeenCalledTimes(1)
  expect(await (await app.request(agySignIn)).json()).toEqual({ status: 'signed-out' })
})
