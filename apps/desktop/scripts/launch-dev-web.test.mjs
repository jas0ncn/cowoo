import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createWebDevEnvironment, resolveWebDevHome } from './web-dev-isolation.mjs'

describe('Web Mode home isolation', () => {
  let fixture
  let hostHome

  beforeEach(() => {
    fixture = mkdtempSync(join(tmpdir(), 'cowoo-web-test-'))
    hostHome = join(fixture, '.cowoo')
    mkdirSync(hostHome)
  })

  afterEach(() => {
    rmSync(fixture, { recursive: true, force: true })
  })

  it('rejects the host directory, its aliases, and child directories', () => {
    const alias = join(fixture, 'alias')
    symlinkSync(hostHome, alias, 'junction')
    for (const COWOO_HOME of [hostHome, alias, join(alias, 'child')]) {
      expect(() => resolveWebDevHome({ COWOO_HOME }, hostHome)).toThrow('host Cowoo data')
    }
  })

  it('allows the host directory only with explicit opt-in', () => {
    expect(resolveWebDevHome({ COWOO_HOME: hostHome, COWOO_WEB_ALLOW_HOST_HOME: '1' })).toBe(
      resolveWebDevHome({ COWOO_HOME: hostHome }, join(fixture, 'other-host'))
    )
  })

  it('honors an isolated home and overrides inherited daemon settings', () => {
    const env = {
      COWOO_HOME: join(fixture, 'isolated'),
      COWOO_DAEMON_PORT: '12345',
      COWOO_DAEMON_RUNTIME_FILE: join(hostHome, 'daemon.json'),
      ELECTRON_RUN_AS_NODE: '1'
    }
    const explicitHome = resolveWebDevHome(env, hostHome)
    const { cowooHome, autoCreatedHome, daemonEnv } = createWebDevEnvironment(env, explicitHome)
    expect(cowooHome).toBe(explicitHome)
    expect(autoCreatedHome).toBe(false)
    expect(daemonEnv.COWOO_DAEMON_RUNTIME_FILE).toBe(join(cowooHome, 'daemon-web.json'))
    expect(daemonEnv.COWOO_DAEMON_PORT).toBe('0')
    expect(daemonEnv).not.toHaveProperty('ELECTRON_RUN_AS_NODE')
  })

  it('creates a fresh temporary home for each default launch', () => {
    const first = createWebDevEnvironment({})
    const second = createWebDevEnvironment({})
    try {
      expect(first.autoCreatedHome).toBe(true)
      expect(first.cowooHome).not.toBe(second.cowooHome)
      expect(first.daemonEnv.COWOO_DAEMON_RUNTIME_FILE).toBe(
        join(first.cowooHome, 'daemon-web.json')
      )
    } finally {
      rmSync(first.cowooHome, { recursive: true, force: true })
      rmSync(second.cowooHome, { recursive: true, force: true })
    }
  })
})
