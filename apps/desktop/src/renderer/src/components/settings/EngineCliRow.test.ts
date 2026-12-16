import {
  createDefaultEngineCliSettings,
  type EngineCliSettings,
  type EngineProbeStatus
} from '@cowoo/shared'
import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.mock('@/state/workspace-store', () => ({
  useWorkspaceStore: { getState: () => ({ daemon: null }) }
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: unknown) => (typeof fallback === 'string' ? fallback : key)
  })
}))
vi.mock('./EngineSignIn', () => ({
  EngineSignIn: () => createElement('button', null, 'Provider authentication')
}))
vi.mock('./EngineOperationStatus', () => ({ EngineOperationStatus: () => null }))
vi.mock('./EngineModelsDialog', () => ({
  EngineModelsDialog: () => createElement('button', null, 'Models')
}))
vi.mock('./EngineOperationButton', () => ({
  EngineOperationButton: ({ kind }: { kind: 'install' | 'uninstall' }) =>
    createElement('button', null, kind === 'install' ? 'Install' : 'Uninstall')
}))
vi.mock('@/components/ui/fold-content', () => ({
  FoldContent: ({ children }: { children: ReactNode }) =>
    createElement('section', { 'data-gear-panel': '' }, children)
}))
vi.mock('@/components/agents/ModelSelect', () => ({ ModelSelect: () => null }))

import { EngineCliRow } from './EngineCliRow'

const probe: EngineProbeStatus = {
  engine: 'claude',
  transport: 'claude-sdk',
  available: true,
  executablePath: '/usr/bin/claude',
  version: '2.1.337 (Claude Code)',
  supportsSignIn: true
}
function render(
  patch: Partial<EngineProbeStatus>,
  settings: Partial<EngineCliSettings> = {},
  macHomeDirectory?: string
) {
  return renderToStaticMarkup(
    createElement(EngineCliRow, {
      probe: { ...probe, ...patch },
      macHomeDirectory,
      settings: { ...createDefaultEngineCliSettings().claude, ...settings },
      onUpdate: async () => {}
    })
  )
}
it('leaves authentication on the account page and uninstall in the engine settings', () => {
  const html = render(
    {},
    {
      executableOverride: '/custom/claude',
      preferredSource: 'external',
      managedInstallation: { executablePath: '/managed/claude', version: '2.1.337 (Claude Code)' }
    }
  )
  const [row, panel] = html.split('<section data-gear-panel="">')
  expect(row).not.toContain('Provider authentication')
  expect(row).not.toContain('Uninstall')
  expect(row).not.toContain('Cowoo managed')
  expect(row).toContain('/usr/bin/claude')
  expect(panel).toContain('value="/custom/claude"')
  expect(panel).toContain('>Uninstall</button>')
  expect(render({})).not.toContain('>Uninstall</button>')
})

it('keeps the detected version visible when an installed engine is disabled', () => {
  const html = render({ installable: true }, { enabled: false })
  expect(html).toContain('2.1.337')
  expect(html).not.toContain('Not installed')
  expect(html).not.toContain('<button>Install</button>')
})

it('distinguishes a failed version check from a missing executable', () => {
  const failed = render({ available: false, version: null }, { enabled: false })
  expect(failed).toContain('Version check failed')
  expect(failed).toContain('/usr/bin/claude')
  expect(failed).not.toContain('Not installed')

  const missing = render({ available: false, executablePath: null, version: null })
  expect(missing).toContain('Not installed')
})

it('places Install immediately before Models only if a supported engine is unavailable', () => {
  expect(render({ available: false, installable: true })).toContain(
    '<button>Install</button><button>Models</button>'
  )
  expect(render({ available: true, installable: true })).not.toContain('<button>Install</button>')
  expect(render({ available: false, installable: false })).not.toContain('<button>Install</button>')
})

const home = '/Volumes/Work/Profiles/fixture'
const executablePath = `${home}/.cowoo/engines/cursor`

it('abbreviates a macOS home path in the summary and keeps the tooltip and editor value', () => {
  const html = render({ executablePath }, { executableOverride: executablePath }, `${home}/`)
  expect(html).toContain(`title="${executablePath}">~/.cowoo/engines/cursor</p>`)
  expect(html).toContain(`value="${executablePath}"`)
  expect(render({ executablePath: home }, {}, home)).toContain(`title="${home}">~</p>`)
})

it.each([
  `${home}-other/bin/cli`,
  '/Users/other/.cowoo/engines/cli',
  `${home}/../other/bin/cli`,
  '/usr/local/bin/cli'
])('keeps a path outside the current home unchanged (%s)', (path) => {
  expect(render({ executablePath: path }, {}, home)).toContain(`title="${path}">${path}</p>`)
})

it('keeps the full path when there is no macOS home directory', () => {
  expect(render({ executablePath })).toContain(`title="${executablePath}">${executablePath}</p>`)
})

it('warns when OpenCode v1 is installed', () => {
  const legacy = render({
    engine: 'opencode',
    transport: 'acp',
    version: '1.19.6',
    supportsModelDiscovery: false,
    compatibilityIssue: 'opencode-v1'
  })
  expect(legacy).toContain('OpenCode v1 is no longer supported')
  const current = render({
    engine: 'opencode',
    transport: 'acp',
    version: '2.5.1',
    supportsModelDiscovery: true
  })
  expect(current).not.toContain('OpenCode v1 is no longer supported')
})
