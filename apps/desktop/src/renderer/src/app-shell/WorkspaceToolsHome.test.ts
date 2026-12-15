import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import en from '../../../shared/i18n/locales/en.json'
import { WorkspaceToolsHome } from './WorkspaceToolsHome'

vi.hoisted(() => vi.stubGlobal('localStorage', { getItem: () => null }))

vi.mock('@/state/thread-artifacts-store', async (importOriginal) => ({
  ...((await importOriginal()) as typeof import('@/state/thread-artifacts-store')),
  useHasGitWorkspace: (_projectId: string | null, threadId: string | null) => threadId === 'git'
}))

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  useTranslation: () => ({
    t: (key: string, fallback?: string) =>
      key === 'diff.title' ? en.diff.title : (fallback ?? key)
  })
}))

function renderWorkspaceTools(threadId: string | null = null) {
  return renderToStaticMarkup(
    createElement(WorkspaceToolsHome, {
      projectId: threadId ? 'project' : null,
      threadId,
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

it('labels the Git workspace entry Git Changes and hides it in non-Git workspaces', () => {
  vi.stubGlobal('window', {})
  expect(renderWorkspaceTools('git')).toContain('<span>Git Changes</span>')
  expect(renderWorkspaceTools('local')).not.toContain('Git Changes')
})
