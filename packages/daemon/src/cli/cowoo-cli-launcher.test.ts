import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { resolveCowooPaths } from '../paths/cowoo-paths.js'
import { buildAgentCliEnv, ensureCowooCliLauncher } from './cowoo-cli-launcher.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('cowoo-cli-launcher', () => {
  it('writes an executable POSIX shim quoting paths with spaces and apostrophes', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-launcher-posix-'))
    tempDirs.push(home)
    const paths = resolveCowooPaths(home)

    const launcher = await ensureCowooCliLauncher(paths, {
      platform: 'darwin',
      execPath: "/Applications/Cowoo's App/Electron",
      cliBinPath: '/opt/cowoo/cli/dist/bin.js'
    })

    expect(launcher).toBe(join(home, 'bin', 'cowoo'))
    const content = readFileSync(launcher, 'utf8')
    expect(content).toContain('#!/bin/sh')
    expect(content).toContain(
      "ELECTRON_RUN_AS_NODE=1 exec '/Applications/Cowoo'\\''s App/Electron'"
    )
    expect(content).toContain('\'/opt/cowoo/cli/dist/bin.js\' "$@"')
    expect((statSync(launcher).mode & 0o111) !== 0).toBe(true)
  })

  it('writes a Windows .cmd launcher shim', async () => {
    const home = mkdtempSync(join(tmpdir(), 'cowoo-launcher-win-'))
    tempDirs.push(home)
    const paths = resolveCowooPaths(home)

    const launcher = await ensureCowooCliLauncher(paths, {
      platform: 'win32',
      execPath: 'C:\\Program Files\\Cowoo\\Cowoo.exe',
      cliBinPath: 'C:\\Program Files\\Cowoo\\cli\\dist\\bin.js'
    })

    expect(launcher).toBe(join(home, 'bin', 'cowoo.cmd'))
    const content = readFileSync(launcher, 'utf8')
    expect(content).toContain('set ELECTRON_RUN_AS_NODE=1')
    expect(content).toContain('"C:\\Program Files\\Cowoo\\Cowoo.exe"')
    expect(content).toContain('%*')
  })

  it('prepends <cowooHome>/bin to PATH and injects only scoped turn tokens', () => {
    const paths = resolveCowooPaths('/tmp/cowoo-home')

    const withTurnToken = buildAgentCliEnv(paths, {
      daemonUrl: 'http://127.0.0.1:4321',
      turnToken: 'scoped-turn-token',
      projectId: 'p1',
      threadId: 't1',
      agentId: 'a1',
      baseEnv: { FOO: 'bar', PATH: '/usr/bin' }
    })

    expect(withTurnToken['FOO']).toBe('bar')
    expect(withTurnToken['PATH']).toBe(`/tmp/cowoo-home/bin${delimiter}/usr/bin`)
    expect(withTurnToken['COWOO_DAEMON_URL']).toBe('http://127.0.0.1:4321')
    expect(withTurnToken['COWOO_TURN_TOKEN']).toBe('scoped-turn-token')
    expect(withTurnToken['COWOO_PROJECT_ID']).toBe('p1')
    expect(withTurnToken['COWOO_THREAD_ID']).toBe('t1')
    expect(withTurnToken['COWOO_AGENT_ID']).toBe('a1')

    const withoutTurnToken = buildAgentCliEnv(paths, {
      daemonUrl: 'http://127.0.0.1:4321',
      projectId: 'p1',
      threadId: 't1',
      agentId: 'a1',
      inheritedPath: '/bin'
    })

    expect(withoutTurnToken['COWOO_TURN_TOKEN']).toBeUndefined()
  })
})
