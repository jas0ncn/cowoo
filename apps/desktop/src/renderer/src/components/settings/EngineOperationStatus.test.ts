import type { EngineOperation } from '@cowoo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const { state } = vi.hoisted(() => ({
  state: { operations: {} as Record<string, EngineOperation>, pending: {}, requestFailures: {} }
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, fallback: string) => fallback })
}))
vi.mock('@/state/engine-operations-store', () => ({
  useEngineOperationsStore: (selector: (value: typeof state) => unknown) => selector(state)
}))

import { EngineOperationStatus } from './EngineOperationStatus'

const render = () =>
  renderToStaticMarkup(createElement(EngineOperationStatus, { engine: 'claude' }))

it('keeps progress and explicit failures while update success is reflected by the version', () => {
  const operation: EngineOperation = {
    id: 'd134e83d-f2b8-4b7a-8371-402fcdad0a20',
    engine: 'claude',
    kind: 'update',
    status: 'running'
  }
  state.operations.claude = operation
  expect(render()).toContain('Updating…')
  state.operations.claude = { ...operation, status: 'failed', error: 'stale-update-target' }
  expect(render()).toContain('The selected installation changed')
  state.operations.claude = { ...operation, status: 'failed', error: 'version-unchanged' }
  expect(render()).toContain('still reports the previous version')
  state.operations.claude = { ...operation, status: 'succeeded' }
  expect(render()).toBe('')
})
