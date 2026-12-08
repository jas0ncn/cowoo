import type { GitStatusFile, RepoGitStatus } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import {
  computeDragRangeSelection,
  computeFileClickSelection,
  computeFolderClickSelection,
  flattenVisualScopedFiles,
  scopedFileKey
} from './changes-selection-order'

function makeFile(path: string): GitStatusFile {
  return {
    path,
    status: 'modified',
    section: 'unstaged',
    additions: 1,
    deletions: 0
  }
}

function makeRepo(paths: string[]): RepoGitStatus {
  return {
    repoId: 'r1',
    repoName: 'ccweb',
    repoPath: '/tmp/ccweb',
    workspacePrefix: 'ccweb',
    branch: 'main',
    ahead: 0,
    behind: 0,
    staged: [],
    unstaged: paths.map(makeFile)
  }
}

describe('changes-selection-order', () => {
  it('orders treeMode files visually with folders before sibling files (fixes shift-select overshoot bug)', () => {
    // Alphabetically harness/archive.ts & harness/text-edit.ts sort BEFORE harness/web-effect/types.ts,
    // but in Tree View folders render before files so web-effect/* appears above harness/archive.ts.
    const repo = makeRepo([
      'ai-text-fx/draft/ai-fx-mark.ts',
      'ai-text-fx/draft/ai-fx-material-manager.test.ts',
      'ai-text-fx/draft/ai-fx-material-manager.ts',
      'ai-text-fx/draft/ai-fx-track.ts',
      'ai-text-fx/harness/archive.ts',
      'ai-text-fx/harness/text-edit.ts',
      'ai-text-fx/harness/web-effect/archive.ts',
      'ai-text-fx/harness/web-effect/types.ts',
      'ai-text-fx/harness/web-effect/validate.ts'
    ])

    const visual = flattenVisualScopedFiles([repo], 'repo', true)
    const keys = visual.map((item) => scopedFileKey(item.repo.repoId, item.file))

    const res = computeFileClickSelection({
      orderedKeys: keys,
      selectedKeys: new Set(),
      anchorKey: null,
      activeFileKey: 'r1:unstaged:ai-text-fx/draft/ai-fx-material-manager.test.ts',
      clickedKey: 'r1:unstaged:ai-text-fx/harness/web-effect/types.ts',
      mode: 'range'
    })

    expect(Array.from(res.selectedKeys)).toEqual([
      'r1:unstaged:ai-text-fx/draft/ai-fx-material-manager.test.ts',
      'r1:unstaged:ai-text-fx/draft/ai-fx-material-manager.ts',
      'r1:unstaged:ai-text-fx/draft/ai-fx-track.ts',
      'r1:unstaged:ai-text-fx/harness/web-effect/archive.ts',
      'r1:unstaged:ai-text-fx/harness/web-effect/types.ts'
    ])
  })

  it('starts multi-select from active file on first Shift+click or Cmd+click and extends 1..3 on second Shift+click', () => {
    const keys = ['f1', 'f2', 'f3', 'f4']

    // Active file is f1 -> Shift+click f2 immediately selects [f1, f2] and keeps anchor=f1.
    const step1 = computeFileClickSelection({
      orderedKeys: keys,
      selectedKeys: new Set(),
      anchorKey: null,
      activeFileKey: 'f1',
      clickedKey: 'f2',
      mode: 'range'
    })
    expect(Array.from(step1.selectedKeys)).toEqual(['f1', 'f2'])
    expect(step1.anchorKey).toBe('f1')

    // Next Shift+click f3 selects [f1, f2, f3].
    const step2 = computeFileClickSelection({
      orderedKeys: keys,
      selectedKeys: step1.selectedKeys,
      anchorKey: step1.anchorKey,
      activeFileKey: 'f1',
      clickedKey: 'f3',
      mode: 'range'
    })
    expect(Array.from(step2.selectedKeys)).toEqual(['f1', 'f2', 'f3'])

    // Active file is f1 -> Cmd+click f3 immediately selects {f1, f3}.
    const cmdStep = computeFileClickSelection({
      orderedKeys: keys,
      selectedKeys: new Set(),
      anchorKey: null,
      activeFileKey: 'f1',
      clickedKey: 'f3',
      mode: 'toggle'
    })
    expect(Array.from(cmdStep.selectedKeys)).toEqual(['f1', 'f3'])
  })

  it('toggles all files inside a folder when selecting a folder and supports Shift+click folder ranges', () => {
    const keys = ['a', 'dir/x', 'dir/y', 'z']
    const folderKeys = ['dir/x', 'dir/y']

    // Cmd+click folder while 'a' is active -> selects a + dir/x + dir/y.
    const toggledOn = computeFolderClickSelection({
      orderedKeys: keys,
      selectedKeys: new Set(),
      anchorKey: null,
      activeFileKey: 'a',
      folderKeys,
      mode: 'toggle'
    })
    expect(Array.from(toggledOn.selectedKeys)).toEqual(['a', 'dir/x', 'dir/y'])

    // Clicking the same folder again deselects all files inside it.
    const toggledOff = computeFolderClickSelection({
      orderedKeys: keys,
      selectedKeys: toggledOn.selectedKeys,
      anchorKey: toggledOn.anchorKey,
      activeFileKey: 'a',
      folderKeys,
      mode: 'toggle'
    })
    expect(Array.from(toggledOff.selectedKeys)).toEqual(['a'])

    // Shift+click folder from anchor 'a' selects a..dir/y.
    const ranged = computeFolderClickSelection({
      orderedKeys: keys,
      selectedKeys: new Set(),
      anchorKey: null,
      activeFileKey: 'a',
      folderKeys,
      mode: 'range'
    })
    expect(Array.from(ranged.selectedKeys)).toEqual(['a', 'dir/x', 'dir/y'])
  })

  it('computes contiguous drag range across files and folders', () => {
    const keys = ['f1', 'dir/a', 'dir/b', 'f4']
    const dragged = computeDragRangeSelection({
      orderedKeys: keys,
      startKeys: ['f1'],
      currentKeys: ['dir/a', 'dir/b'],
      baseSelection: null
    })
    expect(Array.from(dragged)).toEqual(['f1', 'dir/a', 'dir/b'])
  })

  it('orders preferredAgentId files first in agent group mode so range selection matches visual order', () => {
    const repo: RepoGitStatus = {
      repoId: 'r1',
      repoName: 'cowoo',
      repoPath: '/tmp/cowoo',
      workspacePrefix: 'cowoo',
      branch: 'main',
      ahead: 0,
      behind: 0,
      staged: [],
      unstaged: [
        {
          ...makeFile('src/newer.ts'),
          attributions: [
            {
              authorKind: 'agent',
              agentId: 'ag-newer',
              agentName: 'Newer',
              threadId: 'th-1',
              threadTitle: 'Task 1',
              isDirectThread: false,
              messageId: 'm-1',
              linesChanged: 5,
              updatedAt: 500
            }
          ]
        },
        {
          ...makeFile('src/preferred.ts'),
          attributions: [
            {
              authorKind: 'agent',
              agentId: 'ag-pref',
              agentName: 'Preferred',
              threadId: 'th-dm',
              threadTitle: 'Preferred',
              isDirectThread: true,
              messageId: 'm-2',
              linesChanged: 2,
              updatedAt: 100
            }
          ]
        }
      ]
    }

    const defaultVisual = flattenVisualScopedFiles([repo], 'agent', true)
    expect(defaultVisual.map((item) => item.file.path)).toEqual([
      'src/newer.ts',
      'src/preferred.ts'
    ])

    const preferredVisual = flattenVisualScopedFiles([repo], 'agent', true, 'ag-pref')
    expect(preferredVisual.map((item) => item.file.path)).toEqual([
      'src/preferred.ts',
      'src/newer.ts'
    ])
  })
})
