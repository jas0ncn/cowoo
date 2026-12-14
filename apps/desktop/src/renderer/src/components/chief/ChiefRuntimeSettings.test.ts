import {
  createDefaultEngineCliSettings,
  type ChiefSettings,
  type EngineModelCatalog,
  type EngineProbeStatus
} from '@cowoo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const { state } = vi.hoisted(() => ({
  state: {
    engines: [] as EngineProbeStatus[],
    engineSettings: {} as ReturnType<typeof createDefaultEngineCliSettings>,
    modelCatalogs: {} as { codex?: EngineModelCatalog }
  }
}))
vi.mock('@/state/ui-shell-store', () => ({ useUiShellStore: vi.fn() }))
vi.mock('@/state/engine-settings-store', () => ({
  useEngineSettingsStore: (selector: (snapshot: typeof state) => unknown) => selector(state)
}))
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key })
}))

import { ChiefRuntimeSettings } from './ChiefRuntimeSettings'

function render(config: ChiefSettings) {
  return renderToStaticMarkup(
    createElement(ChiefRuntimeSettings, { settings: config, onChange: vi.fn() })
  )
}

it('shows recovery instructions for a stale Chief runtime and clears them for supported choices', () => {
  state.engineSettings = createDefaultEngineCliSettings()
  state.engineSettings.codex.enabled = true
  state.engines = [
    {
      engine: 'codex',
      transport: 'codex-app-server',
      available: false,
      executablePath: null,
      version: null
    }
  ]
  state.modelCatalogs.codex = {
    engine: 'codex',
    defaultModel: 'available',
    models: [{ id: 'available', label: 'Available', reasoningLevels: ['medium'] }]
  }
  const settings: ChiefSettings = {
    engine: 'codex',
    model: 'removed',
    permissionMode: 'accept-edits',
    reasoning: { model: 'removed', effort: 'high' },
    projectDirectory: '/projects',
    dailyReviewEnabled: false,
    dailyReviewTime: '09:00'
  }

  const stale = render(settings)
  expect(stale.match(/role="alert"/g)).toHaveLength(4)
  for (const warning of [
    'engineUnavailable',
    'modelUnavailable',
    'permissionUnavailable',
    'reasoningUnavailable'
  ]) {
    expect(stale).toContain(`chief.${warning}`)
  }
  expect(stale).toContain('chief.clearReasoning')

  state.engines[0] = { ...state.engines[0]!, available: true }
  const recovered = render({
    ...settings,
    model: 'available',
    permissionMode: 'ask',
    reasoning: { model: 'available', effort: 'medium' }
  })
  expect(recovered).not.toContain('role="alert"')
})
