import { it, expect } from 'vitest'
import { mergeRepos } from './project-repo-merge'
it('replaces a single local directory and rejects multiple without touching the draft', () => {
  const a = { path: '/a', name: 'a', isGit: false }
  const b = { ...a, path: '/b' }
  expect(mergeRepos('local', [a], [b], 1, 'linux')).toMatchObject({
    repos: [b],
    ignoredNonFolderCount: 1
  })
  expect(mergeRepos('local', [a], [a, b], 0, 'linux')).toMatchObject({
    repos: [a],
    localMultiple: true
  })
})
it('counts duplicates and retains exact non-Git names independently of mixed files', () => {
  const a = { name: 'a', path: '/a', isGit: true }
  const b = { ...a, path: '/b' }
  const duplicate = { ...a, path: '/A/' }
  expect(mergeRepos('worktree', [a], [duplicate], 0, 'darwin').allDuplicates).toBe(true)
  expect(
    mergeRepos(
      'worktree',
      [a],
      [duplicate, b, b, { ...a, path: '/docs', isGit: false }],
      2,
      'darwin'
    )
  ).toMatchObject({
    repos: [a, b],
    ignoredNonFolderCount: 2,
    skippedDuplicateCount: 2,
    ignoredNonGitNames: ['docs']
  })
})
