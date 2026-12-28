import { useGitReviewStore } from '@/state/git-review-store'
import { useThreadArtifactsStore } from '@/state/thread-artifacts-store'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import en from '../../../shared/i18n/locales/en.json'
import { WorkspaceToolsHome } from './WorkspaceToolsHome'

vi.hoisted(() => vi.stubGlobal('localStorage', { getItem: () => null }))

vi.mock('@/state/thread-artifacts-store', async (importOriginal) => {
  const store = await importOriginal<typeof import('@/state/thread-artifacts-store')>()
  return {
    ...store,
    useHasGitWorkspace: (_projectId: string | null, threadId: string | null) => threadId === 'git',
    useThreadArtifactsStore: vi.fn(store.useThreadArtifactsStore)
  }
})

vi.mock('@/state/git-review-store', async (importOriginal) => {
  const store = await importOriginal<typeof import('@/state/git-review-store')>()
  return { ...store, useGitReviewStore: vi.fn(store.useGitReviewStore) }
})

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  useTranslation: () => ({
    t: (key: string, fallback?: string) =>
      key === 'diff.title' ? en.diff.title : (fallback ?? key)
  })
}))

function renderWorkspaceTools(threadId: string | null = null, directAgentId: string | null = null) {
  return renderToStaticMarkup(
    createElement(WorkspaceToolsHome, {
      projectId: threadId ? 'project' : null,
      threadId,
      directAgentId,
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

it('uses the same capped count badge for Git Changes and Artifacts cards', () => {
  vi.stubGlobal('window', {})
  vi.mocked(useGitReviewStore).mockReturnValueOnce(100)
  vi.mocked(useThreadArtifactsStore).mockReturnValueOnce(101)
  const html = renderWorkspaceTools('git', 'agent')
  const badges = Array.from(
    html.matchAll(/<span class="([^"]*tabular-nums[^"]*)">99\+<\/span>/g),
    ([, className]) => className
  )
  expect(badges).toHaveLength(2)
  expect(badges[0]).toBe(badges[1])
  expect(badges[0]).toContain('py-0.5')
  expect(badges[0]).toContain('leading-none')
})

it('omits the add-agent card and adapts grid columns to the rendered card count', () => {
  vi.stubGlobal('window', {})
  const gitHtml = renderWorkspaceTools('git')
  expect(gitHtml).not.toContain('sidebar.addAgent')
  expect(gitHtml).toContain('grid gap-2 grid-cols-3')

  const localHtml = renderWorkspaceTools('local')
  expect(localHtml).not.toContain('sidebar.addAgent')
  expect(localHtml).toContain('grid gap-2 grid-cols-2')
})
