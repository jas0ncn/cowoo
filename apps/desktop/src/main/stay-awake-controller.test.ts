import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  StayAwakeController,
  type StayAwakeBlockerAdapter,
  type StayAwakePowerMonitorAdapter
} from './stay-awake-controller'

function createFakeBlocker() {
  let nextId = 1
  const active = new Set<number>()
  const startCalls: string[] = []
  const stopCalls: number[] = []

  const adapter: StayAwakeBlockerAdapter = {
    start(type) {
      startCalls.push(type)
      const id = nextId++
      active.add(id)
      return id
    },
    stop(id) {
      stopCalls.push(id)
      active.delete(id)
    },
    isStarted(id) {
      return active.has(id)
    }
  }

  return { adapter, active, startCalls, stopCalls }
}

function createFakePowerMonitor() {
  const listeners = new Set<() => void>()
  const adapter: StayAwakePowerMonitorAdapter = {
    on(_event, listener) {
      listeners.add(listener)
    },
    off(_event, listener) {
      listeners.delete(listener)
    }
  }
  return {
    adapter,
    listeners,
    emitResume() {
      for (const listener of listeners) listener()
    }
  }
}

const tempDirs: string[] = []

function createSettingsFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cowoo-stay-awake-'))
  tempDirs.push(dir)
  return join(dir, 'stay-awake-settings.json')
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('StayAwakeController', () => {
  it('starts disabled by default and uses prevent-app-suspension when enabled', () => {
    let clock = 1_700_000_000_000
    const blocker = createFakeBlocker()
    const controller = new StayAwakeController(blocker.adapter, () => clock)

    expect(controller.getState()).toEqual({ enabled: false, startedAt: null })

    const enabledState = controller.setEnabled(true)
    expect(enabledState).toEqual({ enabled: true, startedAt: clock })
    expect(blocker.startCalls).toEqual(['prevent-app-suspension'])
    expect(blocker.active.size).toBe(1)

    clock += 60_000
    expect(controller.getState()).toEqual({ enabled: true, startedAt: 1_700_000_000_000 })
  })

  it('is idempotent on repeated enable/disable calls without leaking blocker IDs', () => {
    let clock = 1_000
    const blocker = createFakeBlocker()
    const controller = new StayAwakeController(blocker.adapter, () => clock)

    expect(controller.setEnabled(false)).toEqual({ enabled: false, startedAt: null })
    expect(blocker.stopCalls).toEqual([])

    const first = controller.setEnabled(true)
    clock = 9_999
    const second = controller.setEnabled(true)

    expect(first).toEqual({ enabled: true, startedAt: 1_000 })
    expect(second).toEqual({ enabled: true, startedAt: 1_000 })
    expect(blocker.startCalls).toHaveLength(1)
    expect(blocker.active.size).toBe(1)

    expect(controller.setEnabled(false)).toEqual({ enabled: false, startedAt: null })
    expect(controller.setEnabled(false)).toEqual({ enabled: false, startedAt: null })
    expect(blocker.stopCalls).toEqual([1])
    expect(blocker.active.size).toBe(0)
  })

  it('reconciles state if the underlying OS blocker stops externally', () => {
    const blocker = createFakeBlocker()
    const controller = new StayAwakeController(blocker.adapter, () => 42_000)

    controller.setEnabled(true)
    blocker.active.clear()

    expect(controller.getState()).toEqual({ enabled: false, startedAt: null })

    const restarted = controller.setEnabled(true)
    expect(restarted).toEqual({ enabled: true, startedAt: 42_000 })
    expect(blocker.startCalls).toHaveLength(2)
  })

  it('releases active blocker and detaches powerMonitor listener on dispose', () => {
    const blocker = createFakeBlocker()
    const powerMonitor = createFakePowerMonitor()
    const onResume = vi.fn()
    const controller = new StayAwakeController(blocker.adapter, () => 5_000)

    controller.setEnabled(true)
    controller.attachPowerMonitor(powerMonitor.adapter, onResume)

    powerMonitor.emitResume()
    expect(onResume).toHaveBeenCalledTimes(1)

    controller.dispose()
    expect(controller.getState()).toEqual({ enabled: false, startedAt: null })
    expect(blocker.active.size).toBe(0)
    expect(powerMonitor.listeners.size).toBe(0)

    powerMonitor.emitResume()
    expect(onResume).toHaveBeenCalledTimes(1)
  })

  it('persists enabled preference, preserves it across dispose, restores on startup, and clears on manual disable', () => {
    const settingsFile = createSettingsFile()

    // First session: enable stay-awake, then quit via dispose().
    const blocker1 = createFakeBlocker()
    const session1 = new StayAwakeController(blocker1.adapter, {
      settingsFile,
      now: () => 10_000
    })
    expect(session1.getState()).toEqual({ enabled: false, startedAt: null })
    session1.setEnabled(true)
    expect(JSON.parse(readFileSync(settingsFile, 'utf8'))).toEqual({ enabled: true })

    session1.dispose()
    expect(blocker1.active.size).toBe(0)
    expect(JSON.parse(readFileSync(settingsFile, 'utf8'))).toEqual({ enabled: true })

    // Second session: auto-restores stay-awake on startup.
    const blocker2 = createFakeBlocker()
    const session2 = new StayAwakeController(blocker2.adapter, {
      settingsFile,
      now: () => 20_000
    })
    expect(session2.getState()).toEqual({ enabled: true, startedAt: 20_000 })
    expect(blocker2.startCalls).toEqual(['prevent-app-suspension'])

    // Manual disable updates persisted preference so third session starts off.
    session2.setEnabled(false)
    expect(JSON.parse(readFileSync(settingsFile, 'utf8'))).toEqual({ enabled: false })
    session2.dispose()

    const blocker3 = createFakeBlocker()
    const session3 = new StayAwakeController(blocker3.adapter, {
      settingsFile,
      now: () => 30_000
    })
    expect(session3.getState()).toEqual({ enabled: false, startedAt: null })
    expect(blocker3.startCalls).toEqual([])
  })

  it('falls back to disabled when persisted preference file is malformed', () => {
    const settingsFile = createSettingsFile()
    writeFileSync(settingsFile, '{corrupt-json')
    const blocker = createFakeBlocker()
    const controller = new StayAwakeController(blocker.adapter, { settingsFile })

    expect(controller.getState()).toEqual({ enabled: false, startedAt: null })
    expect(blocker.startCalls).toEqual([])
  })
})
