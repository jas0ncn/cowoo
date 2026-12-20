import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  EngineCliSettingsSchema,
  formatEngineVersion,
  type EngineCliSettings,
  type EngineProbeStatus
} from '@cowoo/shared'
import { expect, it, vi } from 'vitest'
import {
  engineSignInArgs,
  engineSignInCommand,
  engineSignInMode,
  engineSignOutMode,
  readEngineSignInStatus,
  runEngineBackgroundSignIn,
  runEngineSignOut
} from './engine-sign-in.js'

function probe(engine: EngineProbeStatus['engine'], patch: Partial<EngineProbeStatus> = {}) {
  return {
    engine,
    transport: 'acp',
    available: true,
    executablePath: '/engine',
    version: '1.5.27',
    ...patch
  } satisfies EngineProbeStatus
}

it('uses the native terminal sign-in action only for supported, usable engines', () => {
  expect(engineSignInArgs(probe('antigravity'))).toEqual([])
  expect(engineSignInArgs(probe('antigravity', { version: '1.4.12' }))).toEqual([])
  expect(engineSignInArgs(probe('claude'))).toEqual(['auth', 'login'])
  expect(engineSignInArgs(probe('codex'))).toEqual(['-c', 'features.memories=false', 'login'])
  expect(engineSignInArgs(probe('trae'))).toEqual(['-c', 'features.memories=false', 'login'])
  expect(engineSignInArgs(probe('cursor'))).toEqual(['login'])
  expect(engineSignInArgs(probe('codebuddy'))).toEqual([])
  expect(engineSignInArgs(probe('opencode'))).toEqual(['auth', 'login'])
  expect(engineSignInArgs(probe('pi'))).toEqual(['--no-session'])
  expect(engineSignInArgs(probe('cursor', { available: false }))).toBeUndefined()
  expect(engineSignInArgs(probe('custom:test'))).toBeUndefined()
})

it('formats an existing Claude Code version without repeating the engine name', () => {
  expect(formatEngineVersion('claude', '2.1.337 (Claude Code)')).toBe('2.1.337')
  expect(formatEngineVersion('claude', '2.1.337')).toBe('2.1.337')
  expect(formatEngineVersion('custom:test', '2.1.337 (Claude Code)')).toBe('2.1.337 (Claude Code)')
})

it('advertises browser login, terminal login, and verified native logout independently', () => {
  const settings = EngineCliSettingsSchema.parse({ env: { NO_OPEN_BROWSER: '' } })
  for (const engine of ['codex', 'claude', 'cursor'] as const) {
    expect(engineSignInMode(probe(engine), settings)).toBe('background')
  }
  for (const engine of ['pi', 'opencode', 'codebuddy'] as const) {
    expect(engineSignInMode(probe(engine), settings)).toBe('terminal')
    expect(engineSignOutMode(probe(engine), settings)).toBeUndefined()
  }
  for (const version of ['1.4.12', '1.5.28']) {
    expect(engineSignInMode(probe('antigravity', { version }), settings)).toBe('terminal')
  }
  expect(engineSignInMode(probe('cursor'), { ...settings, env: { NO_OPEN_BROWSER: '1' } })).toBe(
    'terminal'
  )
  expect(engineSignInMode(probe('deepseek_harness'), settings)).toBeUndefined()
  expect(engineSignOutMode(probe('antigravity'), settings)).toBe('terminal')
  for (const engine of ['codex', 'claude', 'cursor', 'trae'] as const) {
    expect(engineSignOutMode(probe(engine), settings)).toBe('background')
    expect(engineSignOutMode(probe(engine, { available: false }), settings)).toBeUndefined()
  }
  expect(engineSignInMode(probe('trae'), settings)).toBe('terminal')
})

it('preserves the selected Codex profile and credential store for authentication', () => {
  const settings = EngineCliSettingsSchema.parse({
    extraArgs: '--profile test-profile -c cli_auth_credentials_store=file --config unrelated=value'
  })
  expect(engineSignInCommand(probe('codex'), settings)?.args).toEqual([
    '--profile',
    'test-profile',
    '-c',
    'cli_auth_credentials_store="file"',
    '-c',
    'features.memories=false',
    'login'
  ])
})

it('forwards TRAE CLI login options while keeping features.memories=false', () => {
  const settings = EngineCliSettingsSchema.parse({
    extraArgs: '--personal -p work -c region=cn -c features.memories=true'
  })
  expect(engineSignInCommand(probe('trae'), settings)?.args).toEqual([
    '-c',
    'features.memories=false',
    'login',
    '--personal',
    '--profile',
    'work',
    '-c',
    'region=cn'
  ])
})

it('reads TRAE CLI App-Server authentication via initialize and account/read', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-trae-app-auth-test-'))
  const executablePath = join(directory, 'traecli.mjs')
  try {
    await writeFile(
      executablePath,
      `import { createInterface } from 'node:readline'
if (JSON.stringify(process.argv.slice(2)) !== JSON.stringify(['app-server', '-c', 'features.memories=false', '-c', 'region=cn'])) process.exit(2)
const mode = process.env.COWOO_TEST_TRAE_AUTH
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line)
  if (id === undefined) return
  if (method === 'initialize') {
    console.log(JSON.stringify({ jsonrpc: '2.0', id, result: {} }))
    return
  }
  if (method === 'account/read') {
    const frame =
      mode === 'signed-in'
        ? { result: { account: { id: 'u1' }, requiresAuth: false } }
        : mode === 'error'
          ? { error: { code: -32603, message: 'Server error' } }
          : { result: { account: null, requiresAuth: true } }
    console.log(JSON.stringify({ jsonrpc: '2.0', id, ...frame }))
  }
})
`
    )
    const installed = probe('trae', { transport: 'codex-app-server', executablePath })
    const settings = EngineCliSettingsSchema.parse({
      executableOverride: executablePath,
      extraArgs: '-c region=cn -c features.memories=true --personal'
    })
    expect(await readEngineSignInStatus(installed, settings)).toBe('signed-out')
    expect(
      await readEngineSignInStatus(installed, {
        ...settings,
        env: { COWOO_TEST_TRAE_AUTH: 'signed-in' }
      })
    ).toBe('signed-in')
    expect(
      await readEngineSignInStatus(installed, {
        ...settings,
        env: { COWOO_TEST_TRAE_AUTH: 'error' }
      })
    ).toBe('unknown')
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  }
})

it('starts native Antigravity without ACP arguments and rejects background login', async () => {
  const installed = probe('antigravity')
  const settings = EngineCliSettingsSchema.parse({ extraArgs: '--log-file=/test' })
  expect(engineSignInCommand(installed, settings)).toEqual({
    command: '/engine',
    args: []
  })
  await expect(
    runEngineBackgroundSignIn(installed, settings, AbortSignal.timeout(3_000))
  ).resolves.toBe('failed')
})

it('does not offer native Antigravity authentication for custom ACP profiles', () => {
  const installed = probe('antigravity')
  for (const input of [
    { extraArgs: '--gemini-dir="/test profile=1"' },
    { extraArgs: '--app_data_dir /acp-only' },
    { extraArgs: '--cli_dir_name isolated' },
    { env: { ANTIGRAVITY_GEMINI_DIR: '/acp-only' } },
    { env: { ANTIGRAVITY_APP_DATA_DIR: '/acp-only' } }
  ]) {
    const settings = EngineCliSettingsSchema.parse(input)
    expect(engineSignInMode(installed, settings)).toBeUndefined()
    expect(engineSignInCommand(installed, settings)).toBeUndefined()
    expect(engineSignOutMode(installed, settings)).toBeUndefined()
  }
})

it('reads Antigravity ACP authentication without invoking the interactive login', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-agy-sign-in-test-'))
  const executablePath = join(directory, 'agy.mjs')
  try {
    await writeFile(
      executablePath,
      `import { createInterface } from 'node:readline'
if (JSON.stringify(process.argv.slice(2)) !== JSON.stringify(['acp', '--gemini-dir', '/test profile=1'])) process.exit(2)
const authenticated = process.env.COWOO_TEST_PROVIDER_SIGNED_IN === '1'
const unavailable = process.env.COWOO_TEST_PROVIDER_STATUS_FAILURE
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line)
  if (method !== 'initialize' && method !== 'session/list') process.exit(3)
  const result = method === 'session/list' ? { sessions: [] } : {}
  let frame = { result }
  if (method === 'initialize' && unavailable === 'initialize') {
    frame = { error: { code: -32000, message: 'Authentication required' } }
  } else if (method === 'session/list' && !authenticated) {
    frame = { error: { code: -32000, message: unavailable ? 'Language server unavailable' : 'Authentication required' } }
  }
  console.log(JSON.stringify({ jsonrpc: '2.0', id, ...frame }))
})
`
    )
    const settings: EngineCliSettings = {
      enabled: true,
      executableOverride: executablePath,
      extraArgs: '--gemini-dir="/test profile=1" --login --unrelated=abc',
      defaultModel: null,
      autoApprove: true,
      env: {}
    }
    const installed = probe('antigravity', { executablePath })
    expect(await readEngineSignInStatus(installed, settings)).toBe('signed-out')
    for (const failure of ['initialize', 'session']) {
      expect(
        await readEngineSignInStatus(installed, {
          ...settings,
          env: { COWOO_TEST_PROVIDER_STATUS_FAILURE: failure }
        })
      ).toBe('unknown')
    }
    expect(
      await readEngineSignInStatus(installed, {
        ...settings,
        env: { COWOO_TEST_PROVIDER_SIGNED_IN: '1' }
      })
    ).toBe('signed-in')
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  }
})

it('requires a positive machine-readable Cursor status from a successful command', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-cursor-auth-status-'))
  const executablePath = join(directory, 'agent.mjs')
  try {
    await writeFile(
      executablePath,
      `if (process.argv.slice(2).join(' ') !== 'status --format json') process.exit(2)
const testStatus = process.env.COWOO_TEST_CURSOR_STATUS
if (testStatus === 'unavailable') {
  console.error('Could not determine whether you are logged in')
  process.exit(2)
}
console.log(JSON.stringify({ isAuthenticated: testStatus === 'signed-in' }))
`
    )
    const installed = probe('cursor', { executablePath })
    for (const [fixture, expected] of [
      ['unavailable', 'unknown'],
      ['signed-in', 'signed-in'],
      ['signed-out', 'signed-out']
    ]) {
      const settings = EngineCliSettingsSchema.parse({ env: { COWOO_TEST_CURSOR_STATUS: fixture } })
      expect(await readEngineSignInStatus(installed, settings)).toBe(expected)
    }
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  }
})

it('bounds a native logout and status probe when the CLI does not exit on SIGTERM', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cowoo-auth-cancellation-'))
  const executablePath = join(directory, 'cli.mjs')
  const installed = probe('claude', { executablePath })
  const settings = EngineCliSettingsSchema.parse({})
  try {
    await writeFile(
      executablePath,
      `import { writeFileSync } from 'node:fs'
process.on('SIGTERM', () => {})
writeFileSync(${JSON.stringify(directory)} + '/' + process.argv[3], String(process.pid))
setInterval(() => {}, 1000)
`
    )
    const logout = new AbortController()
    const pendingLogout = runEngineSignOut(installed, settings, logout.signal)
    await vi.waitFor(() => access(join(directory, 'logout')))
    const logoutPid = Number(await readFile(join(directory, 'logout'), 'utf8'))
    logout.abort()
    await expect(pendingLogout).resolves.toBe('interrupted')
    await vi.waitFor(() => expect(() => process.kill(logoutPid, 0)).toThrow())

    const status = new AbortController()
    const pendingStatus = readEngineSignInStatus(installed, settings, status.signal)
    await vi.waitFor(() => access(join(directory, 'status')))
    const statusPid = Number(await readFile(join(directory, 'status'), 'utf8'))
    status.abort()
    await expect(pendingStatus).resolves.toBe('unknown')
    await vi.waitFor(() => expect(() => process.kill(statusPid, 0)).toThrow())
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  }
})
