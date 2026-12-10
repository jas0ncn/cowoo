import {
  createDefaultEngineCliSettings,
  type EngineProbeStatus,
  type EngineQuotaSnapshot
} from '@cowoo/shared'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const { engines, engineSettings } = vi.hoisted(() => ({
  engines: [
    { engine: 'codex', available: true, supportsSignIn: true },
    { engine: 'pi', available: true, supportsSignIn: true },
    { engine: 'opencode', available: true, supportsSignIn: true },
    { engine: 'cursor', available: true },
    {
      engine: 'antigravity',
      available: true,
      executablePath: '/fixture/agy',
      supportsSignIn: false,
      supportsSignOut: false
    },
    { engine: 'codebuddy', available: false, supportsSignIn: true },
    { engine: 'deepseek_harness', available: true }
  ] as EngineProbeStatus[],
  engineSettings: {} as ReturnType<typeof createDefaultEngineCliSettings>
}))
vi.mock('@/state/workspace-store', () => ({
  useWorkspaceStore: { getState: () => ({ daemon: null }) }
}))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('@/state/engine-settings-store', () => ({
  useEngineSettingsStore: (
    selector: (store: {
      engines: EngineProbeStatus[]
      engineSettings: typeof engineSettings
    }) => unknown
  ) => selector({ engines, engineSettings })
}))
vi.mock('@/state/engine-quota-store', () => ({
  useEngineQuotaStore: (
    selector: (store: { quotas: EngineQuotaSnapshot[]; displayMode: string }) => unknown
  ) => selector({ quotas: [], displayMode: 'remaining' })
}))
vi.mock('@/components/status-bar/use-reset-countdown', () => ({ useResetCountdown: () => 0 }))
vi.mock('@/components/status-bar/EngineQuotaCard', () => ({
  EngineQuotaCard: ({ quota, children }: { quota: EngineQuotaSnapshot; children: ReactNode }) =>
    createElement('section', { 'data-quota': quota.engine }, children)
}))
vi.mock('./EngineSignIn', () => ({
  EngineSignIn: ({ probe }: { probe: EngineProbeStatus }) =>
    createElement('button', null, `Authentication: ${probe.engine}`)
}))

import { AgentAccountsSettingsSection } from './AgentAccountsSettingsSection'

it('includes account controls for engines without quotas and read-only Antigravity status', () => {
  Object.assign(engineSettings, createDefaultEngineCliSettings())
  const html = renderToStaticMarkup(createElement(AgentAccountsSettingsSection))
  expect(html).toContain(
    '<section data-quota="codex"><button>Authentication: codex</button></section>'
  )
  expect(html.match(/Authentication: codex/g)).toHaveLength(1)
  expect(html).toContain('Authentication: pi')
  expect(html).toContain('Authentication: opencode')
  expect(html).toContain('data-quota="cursor"')
  expect(html).toContain(
    '<section data-quota="antigravity"><button>Authentication: antigravity</button></section>'
  )
  expect(html).not.toContain('Authentication: codebuddy')
  expect(html).not.toContain('Authentication: deepseek_harness')
})
