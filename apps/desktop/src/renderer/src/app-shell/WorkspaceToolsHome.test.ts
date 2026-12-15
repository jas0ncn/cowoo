import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkspaceToolsHome } from './WorkspaceToolsHome'

vi.hoisted(() => vi.stubGlobal('localStorage', { getItem: () => null }))

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  useTranslation: () => ({ t: (key: string, fallback?: string) => fallback ?? key })
}))

function renderWorkspaceTools() {
  return renderToStaticMarkup(
    createElement(WorkspaceToolsHome, {
      projectId: null,
      threadId: null,
      directAgentId: null,
      artifactsPending: false,
      fileTreeOpen: false,
      changesOpen: false,
      onOpenFiles: vi.fn(),
      onOpenChanges: vi.fn()
    })
  )
}

afterEach(() => vi.unstubAllGlobals())

it('hides the embedded browser address form when the desktop bridge lacks browser support', () => {
  vi.stubGlobal('window', { cowooDesktop: { platform: 'darwin' } })
  const html = renderWorkspaceTools()
  expect(html).not.toContain('aria-label="Open URL"')
  expect(html).toContain('>Files</button>')
})

it('shows the embedded browser address form when the browser bridge is available', () => {
  vi.stubGlobal('window', { cowooDesktop: { browser: {} } })
  expect(renderWorkspaceTools()).toContain('aria-label="Open URL"')
})
