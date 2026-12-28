import type { RepoGitStatus, ThreadGitStatusResponse } from '@cowoo/shared'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { FloatingGitChangesList } from './FloatingGitChangesList'

vi.hoisted(() => vi.stubGlobal('localStorage', { getItem: () => null }))

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal()),
  useTranslation: () => ({ t: (_key: string, fallback?: string) => fallback ?? _key })
}))

function makeRepo(id: string, name: string, changedPaths: string[]): RepoGitStatus {
  return {
    repoId: id,
    repoName: name,
    repoPath: `/tmp/${name}`,
    workspacePrefix: name,
    branch: 'main',
    ahead: 0,
    behind: 0,
    staged: [],
    unstaged: changedPaths.map((path) => ({
      path,
      status: 'modified',
      section: 'unstaged',
      additions: 1,
      deletions: 0
    }))
  }
}

describe('FloatingGitChangesList', () => {
  it('hides clean repositories with zero changed files in repo view', () => {
    const status: ThreadGitStatusResponse = {
      threadId: 't1',
      workspaceMode: 'local',
      totalFiles: 1,
      totalStaged: 0,
      totalUnstaged: 1,
      repos: [makeRepo('r1', 'dirty-repo', ['src/index.ts']), makeRepo('r2', 'clean-repo', [])]
    }
    const html = renderToStaticMarkup(
      createElement(FloatingGitChangesList, {
        projectId: 'p1',
        threadId: 't1',
        status,
        loading: false,
        groupMode: 'repo',
        treeMode: true,
        pinned: false,
        selectedFileKeys: new Set<string>(),
        onDismiss: () => {},
        onToggleMultiSelect: () => {},
        onToggleMultiSelectFolder: () => {},
        onClearMultiSelect: () => {},
        onQuoteScope: async () => {},
        onAskScope: async () => {}
      })
    )
    expect(html).toContain('dirty-repo')
    expect(html).not.toContain('clean-repo')
  })
})
