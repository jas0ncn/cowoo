import type { GitStatusFile, RepoGitStatus } from '@cowoo/shared'
import type { ScopedChangedFile } from './diff-scope-quote-builder'
import { groupChangesByAgent, type ChangesGroupMode } from './git-agent-groups'
import { buildCompactChangeTree, type GitChangeTreeNode } from './git-change-tree'

export function scopedFileKey(repoId: string, file: GitStatusFile): string {
  return `${repoId}:${file.section}:${file.path}`
}

export function flattenTreeFiles(nodes: readonly GitChangeTreeNode[]): GitStatusFile[] {
  const out: GitStatusFile[] = []
  const visit = (list: readonly GitChangeTreeNode[]): void => {
    for (const node of list) {
      if (node.kind === 'file') out.push(node.file)
      else visit(node.children)
    }
  }
  visit(nodes)
  return out
}

function orderSectionFiles(files: readonly GitStatusFile[], treeMode: boolean): GitStatusFile[] {
  return treeMode ? flattenTreeFiles(buildCompactChangeTree(files)) : [...files]
}

export function flattenVisualScopedFiles(
  repos: readonly RepoGitStatus[],
  groupMode: ChangesGroupMode,
  treeMode: boolean,
  preferredAgentId?: string | null
): ScopedChangedFile[] {
  const out: ScopedChangedFile[] = []
  if (groupMode === 'agent') {
    for (const group of groupChangesByAgent(repos, { preferredAgentId })) {
      const byRepo = new Map<
        string,
        { repo: RepoGitStatus; staged: GitStatusFile[]; unstaged: GitStatusFile[] }
      >()
      for (const entry of group.entries) {
        let slice = byRepo.get(entry.repo.repoId)
        if (!slice) {
          slice = { repo: entry.repo, staged: [], unstaged: [] }
          byRepo.set(entry.repo.repoId, slice)
        }
        if (entry.file.section === 'staged') slice.staged.push(entry.file)
        else slice.unstaged.push(entry.file)
      }
      for (const slice of byRepo.values()) {
        for (const file of orderSectionFiles(slice.staged, treeMode)) {
          out.push({ repo: slice.repo, file })
        }
        for (const file of orderSectionFiles(slice.unstaged, treeMode)) {
          out.push({ repo: slice.repo, file })
        }
      }
    }
    return out
  }

  for (const repo of repos) {
    for (const file of orderSectionFiles(repo.staged, treeMode)) out.push({ repo, file })
    for (const file of orderSectionFiles(repo.unstaged, treeMode)) out.push({ repo, file })
  }
  return out
}

export interface SelectionTransition {
  readonly selectedKeys: ReadonlySet<string>
  readonly anchorKey: string | null
}

function resolveEffectiveAnchor(
  orderedKeys: readonly string[],
  anchorKey: string | null,
  activeFileKey: string | null
): string | null {
  if (anchorKey && orderedKeys.includes(anchorKey)) return anchorKey
  if (activeFileKey && orderedKeys.includes(activeFileKey)) return activeFileKey
  return null
}

function spanIndices(
  orderedKeys: readonly string[],
  keys: readonly string[]
): { min: number; max: number } | null {
  let min = Number.POSITIVE_INFINITY
  let max = -1
  for (const k of keys) {
    const idx = orderedKeys.indexOf(k)
    if (idx >= 0) {
      if (idx < min) min = idx
      if (idx > max) max = idx
    }
  }
  return max >= 0 ? { min, max } : null
}

export function computeFileClickSelection(params: {
  readonly orderedKeys: readonly string[]
  readonly selectedKeys: ReadonlySet<string>
  readonly anchorKey: string | null
  readonly activeFileKey: string | null
  readonly clickedKey: string
  readonly mode: 'toggle' | 'range'
}): SelectionTransition {
  const { orderedKeys, selectedKeys, anchorKey, activeFileKey, clickedKey, mode } = params

  if (mode === 'range') {
    const effectiveAnchor = resolveEffectiveAnchor(orderedKeys, anchorKey, activeFileKey)
    const a = effectiveAnchor ? orderedKeys.indexOf(effectiveAnchor) : -1
    const b = orderedKeys.indexOf(clickedKey)
    if (a >= 0 && b >= 0) {
      const [from, to] = a <= b ? [a, b] : [b, a]
      return {
        selectedKeys: new Set(orderedKeys.slice(from, to + 1)),
        anchorKey: effectiveAnchor
      }
    }
    return { selectedKeys: new Set([clickedKey]), anchorKey: clickedKey }
  }

  const next = new Set(selectedKeys)
  if (
    next.size === 0 &&
    activeFileKey &&
    activeFileKey !== clickedKey &&
    orderedKeys.includes(activeFileKey)
  ) {
    next.add(activeFileKey)
  }
  if (next.has(clickedKey)) next.delete(clickedKey)
  else next.add(clickedKey)
  return { selectedKeys: next, anchorKey: clickedKey }
}

export function computeFolderClickSelection(params: {
  readonly orderedKeys: readonly string[]
  readonly selectedKeys: ReadonlySet<string>
  readonly anchorKey: string | null
  readonly activeFileKey: string | null
  readonly folderKeys: readonly string[]
  readonly mode: 'toggle' | 'range'
}): SelectionTransition {
  const { orderedKeys, selectedKeys, anchorKey, activeFileKey, folderKeys, mode } = params
  if (folderKeys.length === 0) return { selectedKeys, anchorKey }

  const folderSpan = spanIndices(orderedKeys, folderKeys)
  if (mode === 'range') {
    const effectiveAnchor = resolveEffectiveAnchor(orderedKeys, anchorKey, activeFileKey)
    const anchorIdx = effectiveAnchor ? orderedKeys.indexOf(effectiveAnchor) : -1
    if (anchorIdx >= 0 && folderSpan) {
      const from = Math.min(anchorIdx, folderSpan.min)
      const to = Math.max(anchorIdx, folderSpan.max)
      return {
        selectedKeys: new Set(orderedKeys.slice(from, to + 1)),
        anchorKey: effectiveAnchor
      }
    }
    return { selectedKeys: new Set(folderKeys), anchorKey: folderKeys[0] ?? null }
  }

  const next = new Set(selectedKeys)
  if (
    next.size === 0 &&
    activeFileKey &&
    !folderKeys.includes(activeFileKey) &&
    orderedKeys.includes(activeFileKey)
  ) {
    next.add(activeFileKey)
  }
  const allSelected = folderKeys.every((k) => next.has(k))
  if (allSelected) {
    for (const k of folderKeys) next.delete(k)
  } else {
    for (const k of folderKeys) next.add(k)
  }
  return { selectedKeys: next, anchorKey: folderKeys[0] ?? anchorKey }
}

export function computeDragRangeSelection(params: {
  readonly orderedKeys: readonly string[]
  readonly startKeys: readonly string[]
  readonly currentKeys: readonly string[]
  readonly baseSelection: ReadonlySet<string> | null
}): ReadonlySet<string> {
  const span = spanIndices(params.orderedKeys, [...params.startKeys, ...params.currentKeys])
  const next = new Set<string>(params.baseSelection ?? [])
  if (!span) {
    for (const k of params.startKeys) next.add(k)
    for (const k of params.currentKeys) next.add(k)
    return next
  }
  for (let i = span.min; i <= span.max; i++) {
    next.add(params.orderedKeys[i]!)
  }
  return next
}
