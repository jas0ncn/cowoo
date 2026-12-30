import { expect, it } from 'vitest'
import { closeToolTab, openToolTab, toolTabId, type WorkspaceFileTab } from './workspace-tool-tabs'

it('reuses the preview slot and preserves pinned files and tool panels', () => {
  const a: WorkspaceFileTab = { kind: 'file', projectId: 'project', threadId: null, path: 'a.ts' }
  const b = { ...a, path: 'b.ts' }
  const changes = { kind: 'changes', projectId: 'project', threadId: 'thread' } as const
  let state = openToolTab({ toolTabs: [], activeToolTab: 'home' }, a)
  state = openToolTab(state, changes)
  state = openToolTab(state, b)
  expect(state.toolTabs).toEqual([b, changes])
  state = openToolTab(state, { ...b, pinned: true })
  state = openToolTab(state, a)
  state = openToolTab(state, { ...b, line: 3 })
  expect(state.toolTabs).toEqual([{ ...b, pinned: true, line: 3, lineRequest: 1 }, changes, a])
  expect(state.activeToolTab).toBe(toolTabId(b))
  expect(closeToolTab(state, toolTabId(a)).activeToolTab).toBe(toolTabId(b))
})

it('replays a link to the same line and keeps the existing file draft', () => {
  const link = {
    kind: 'file',
    projectId: 'project',
    threadId: 'thread',
    path: 'a.ts',
    line: 42
  } as const
  const first = openToolTab(
    { toolTabs: [], activeToolTab: 'home' },
    { ...link, pinned: true, dirty: true }
  )
  const next = openToolTab(first, link)
  expect(next.toolTabs).toEqual([{ ...link, pinned: true, dirty: true, lineRequest: 2 }])
  expect(next.activeToolTab).toBe(toolTabId(link))
})

it('supports multiple concurrent browser tabs alongside files', () => {
  const first = { kind: 'browser', tabId: 'b1', url: 'https://github.com/' } as const
  const second = { kind: 'browser', tabId: 'b2', url: 'http://localhost:3000/' } as const
  let state = openToolTab({ toolTabs: [], activeToolTab: 'home' }, first)
  state = openToolTab(state, second)
  expect(state.toolTabs).toEqual([first, second])
  expect(state.activeToolTab).toBe('browser/b2')
  state = closeToolTab(state, 'browser/b2')
  expect(state.toolTabs).toEqual([first])
  expect(state.activeToolTab).toBe('browser/b1')
})

it('reuses the preview git-diff tab and keeps pinned diff tabs alongside files', () => {
  const diffA = {
    kind: 'git-diff',
    projectId: 'project',
    threadId: 'thread',
    repoId: 'workspace/api',
    repoName: 'api',
    path: 'a.ts',
    section: 'unstaged'
  } as const
  const diffB = { ...diffA, path: 'b.ts' } as const
  let state = openToolTab({ toolTabs: [], activeToolTab: 'home' }, diffA)
  state = openToolTab(state, diffB)
  expect(state.toolTabs).toEqual([diffB])
  state = openToolTab(state, { ...diffB, pinned: true })
  state = openToolTab(state, diffA)
  expect(state.toolTabs).toEqual([{ ...diffB, pinned: true }, diffA])
  expect(state.activeToolTab).toBe(toolTabId(diffA))
})

it('keeps peer tabs independent and replays repeated jumps', () => {
  const tab = {
    kind: 'discussion',
    projectId: 'p',
    threadId: 't',
    discussionId: 'd',
    focusMessageId: 'm'
  } as const
  let state = openToolTab({ toolTabs: [], activeToolTab: 'home' }, { ...tab, topic: 'Review' })
  state = openToolTab(state, { ...tab, discussionId: 'second' })
  state = openToolTab(state, tab)
  expect(state.toolTabs).toHaveLength(2)
  expect(state.toolTabs[0]).toMatchObject({ topic: 'Review', focusRequestSeq: 2 })
  expect(state.activeToolTab).toBe(toolTabId(tab))
})
