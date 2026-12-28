import {
  isThreadArchived,
  type Agent,
  type DiffQuoteReference,
  type GitChangeSection,
  type GitDiffLineAttribution,
  type Thread
} from '@cowoo/shared'
import type { DiffHunk, DiffLine } from './diff-patch-parser'
import { findLineAttribution } from './diff-attribution-helpers'

export {
  authorAccentClass,
  findLineAttribution,
  resolveHunkPrimaryAttribution
} from './diff-attribution-helpers'

export interface DiffLineSelection {
  readonly hunkIndex: number
  readonly side: 'inline' | 'old' | 'new'
  readonly startIdx: number
  readonly endIdx: number
}

export interface DiffRoutingOption {
  readonly key: string
  readonly threadId: string
  readonly threadTitle: string
  readonly isDirectThread: boolean
  readonly agentId: string
  readonly agentName: string
  readonly linesMatched: number
  readonly isAuthorMatch: boolean
  readonly isCurrentThread: boolean
}

export function extractSelectedLines(hunk: DiffHunk, selection: DiffLineSelection): DiffLine[] {
  const from = Math.min(selection.startIdx, selection.endIdx)
  const to = Math.max(selection.startIdx, selection.endIdx)
  return hunk.lines.slice(from, to + 1).filter((line) => {
    if (selection.side === 'old') return line.oldLine != null
    if (selection.side === 'new') return line.newLine != null
    return true
  })
}

export function resolveDiffRoutingOptions(params: {
  readonly selectedLines: readonly DiffLine[]
  readonly lineAttributions: readonly GitDiffLineAttribution[] | undefined
  readonly threads: readonly Thread[]
  readonly agents: readonly Agent[]
  readonly currentThreadId: string
  readonly managerAgentId?: string
}): DiffRoutingOption[] {
  const activeAgents = params.agents.filter((a) => a.archivedAt == null)
  const agentsById = new Map(activeAgents.map((a) => [a.id, a]))
  const writableThreads = params.threads.filter((t) => !isThreadArchived(t))
  const threadsById = new Map(writableThreads.map((t) => [t.id, t]))
  const currentThread = threadsById.get(params.currentThreadId)

  const matched = new Map<string, DiffRoutingOption>()
  for (const line of params.selectedLines) {
    const attr = findLineAttribution(line, params.lineAttributions)
    if (!attr || attr.authorKind !== 'agent' || !attr.agentId) continue
    const agent = agentsById.get(attr.agentId)
    if (!agent) continue
    const targetThread = (attr.threadId ? threadsById.get(attr.threadId) : null) ?? currentThread
    if (!targetThread) continue
    const key = `${targetThread.id}:${agent.id}`
    const prev = matched.get(key)
    if (prev) {
      matched.set(key, { ...prev, linesMatched: prev.linesMatched + 1 })
    } else {
      matched.set(key, {
        key,
        threadId: targetThread.id,
        threadTitle: targetThread.title,
        isDirectThread: Boolean(targetThread.directAgentId),
        agentId: agent.id,
        agentName: agent.name,
        linesMatched: 1,
        isAuthorMatch: true,
        isCurrentThread: targetThread.id === params.currentThreadId
      })
    }
  }

  const options = Array.from(matched.values()).toSorted(
    (a, b) => b.linesMatched - a.linesMatched || a.agentName.localeCompare(b.agentName)
  )

  if (currentThread) {
    const defaultAgent =
      (currentThread.directAgentId ? agentsById.get(currentThread.directAgentId) : undefined) ??
      (params.managerAgentId ? agentsById.get(params.managerAgentId) : undefined) ??
      activeAgents[0]

    const candidateAgents = currentThread.directAgentId
      ? defaultAgent
        ? [defaultAgent]
        : []
      : defaultAgent
        ? [defaultAgent, ...activeAgents.filter((a) => a.id !== defaultAgent.id)]
        : activeAgents

    for (const agent of candidateAgents) {
      const key = `${currentThread.id}:${agent.id}`
      if (matched.has(key)) continue
      options.push({
        key,
        threadId: currentThread.id,
        threadTitle: currentThread.title,
        isDirectThread: Boolean(currentThread.directAgentId),
        agentId: agent.id,
        agentName: agent.name,
        linesMatched: 0,
        isAuthorMatch: false,
        isCurrentThread: true
      })
    }
  }

  return options
}

export function buildDiffQuoteFromSelection(params: {
  readonly repoId: string
  readonly repoName: string
  readonly path: string
  readonly section: GitChangeSection
  readonly hunk: DiffHunk
  readonly selection: DiffLineSelection
  readonly primaryRoute?: DiffRoutingOption
  readonly commitSha?: string
  readonly commitShortSha?: string
  readonly commitSubject?: string
}): DiffQuoteReference | null {
  const from = Math.min(params.selection.startIdx, params.selection.endIdx)
  const to = Math.max(params.selection.startIdx, params.selection.endIdx)
  const selected = extractSelectedLines(params.hunk, params.selection)
  if (selected.length === 0) return null

  const nums = selected
    .map((line) =>
      params.selection.side === 'old'
        ? line.oldLine
        : params.selection.side === 'new'
          ? line.newLine
          : (line.newLine ?? line.oldLine)
    )
    .filter((n): n is number => n != null)
  const startLine = nums.length > 0 ? Math.min(...nums) : 1
  const endLine = nums.length > 0 ? Math.max(...nums) : startLine

  let additions = 0
  let deletions = 0
  for (const line of selected) {
    if (line.kind === 'add') additions += 1
    else if (line.kind === 'del') deletions += 1
  }

  // Include selected lines (plus up to 2 surrounding hunk lines for agent context).
  const ctxFrom = Math.max(0, from - 2)
  const ctxTo = Math.min(params.hunk.lines.length - 1, to + 2)
  const snippet = params.hunk.lines
    .slice(ctxFrom, ctxTo + 1)
    .map((line) => {
      const prefix = line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '
      return `${prefix}${line.content}`
    })
    .join('\n')

  const side: DiffQuoteReference['side'] =
    params.selection.side === 'old'
      ? 'old'
      : params.selection.side === 'new'
        ? 'new'
        : additions > 0 && deletions > 0
          ? 'mixed'
          : deletions > 0 && additions === 0
            ? 'old'
            : 'new'

  return {
    id: `${params.repoId}:${params.commitSha ?? params.section}:${params.path}:${side}:${startLine}-${endLine}:${Date.now()}`,
    scope: 'line',
    repoId: params.repoId,
    repoName: params.repoName,
    path: params.path,
    section: params.section,
    side,
    startLine,
    endLine,
    additions,
    deletions,
    snippet: snippet.slice(0, 10_000),
    authorAgentId: params.primaryRoute?.isAuthorMatch ? params.primaryRoute.agentId : null,
    authorAgentName: params.primaryRoute?.isAuthorMatch ? params.primaryRoute.agentName : null,
    originThreadId: params.primaryRoute?.threadId ?? null,
    originThreadTitle: params.primaryRoute?.threadTitle ?? null,
    ...(params.commitSha ? { commitSha: params.commitSha } : {}),
    ...(params.commitShortSha ? { commitShortSha: params.commitShortSha } : {}),
    ...(params.commitSubject ? { commitSubject: params.commitSubject.slice(0, 300) } : {})
  }
}
