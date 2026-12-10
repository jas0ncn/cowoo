import { describe, expect, it, vi } from 'vitest'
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

    // Repeated disable while already off is a no-op.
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
})
