import type { DiffQuoteReference, GitCommitChangedFile, GitCommitSummary } from '@cowoo/shared'
import { EMPTY_AGENTS, EMPTY_THREADS, useWorkspaceStore } from '@/state/workspace-store'
import { resolveFilesRoutingOptions } from './diff-scope-quote-builder'
import type { DiffRoutingOption } from './diff-selection-routing'

export function resolveCommitRoutingOptions(
  projectId: string,
  threadId: string
): DiffRoutingOption[] {
  const ws = useWorkspaceStore.getState()
  const agents = ws.agentsByProject[projectId] ?? EMPTY_AGENTS
  const threads = ws.threadsByProject[projectId] ?? EMPTY_THREADS
  const project = ws.projects.find((p) => p.id === projectId)
  return resolveFilesRoutingOptions({
    files: [],
    threads,
    agents,
    currentThreadId: ws.activeThreadId ?? threadId,
    managerAgentId: project?.managerAgentId
  })
}

export function buildCommitFileQuote(params: {
  readonly repoId: string
  readonly repoName: string
  readonly commitSha: string
  readonly commitShortSha: string
  readonly commitSubject?: string
  readonly file: Pick<GitCommitChangedFile, 'path' | 'additions' | 'deletions'>
  readonly patch?: string
  readonly primaryRoute?: DiffRoutingOption
}): DiffQuoteReference {
  const fileName = params.file.path.split('/').pop() ?? params.file.path
  return {
    id: `commit-file:${params.repoId}:${params.commitSha}:${params.file.path}:${Date.now()}`,
    scope: 'file',
    label: fileName,
    fileCount: 1,
    filePaths: [params.file.path],
    repoId: params.repoId,
    repoName: params.repoName,
    path: params.file.path,
    section: 'staged',
    side: 'mixed',
    startLine: 1,
    endLine: 1,
    additions: params.file.additions,
    deletions: params.file.deletions,
    snippet: (params.patch ?? '').slice(0, 10_000),
    commitSha: params.commitSha,
    commitShortSha: params.commitShortSha,
    ...(params.commitSubject ? { commitSubject: params.commitSubject.slice(0, 300) } : {}),
    originThreadId: params.primaryRoute?.threadId ?? null,
    originThreadTitle: params.primaryRoute?.threadTitle ?? null
  }
}

export function buildCommitWholeQuote(params: {
  readonly repoId: string
  readonly repoName: string
  readonly commit: Pick<GitCommitSummary, 'sha' | 'shortSha' | 'subject'>
  readonly files: readonly GitCommitChangedFile[]
  readonly totalAdditions?: number
  readonly totalDeletions?: number
  readonly primaryRoute?: DiffRoutingOption
}): DiffQuoteReference {
  const paths = params.files.map((f) => f.path).slice(0, 200)
  let additions = params.totalAdditions ?? 0
  let deletions = params.totalDeletions ?? 0
  if (params.totalAdditions === undefined || params.totalDeletions === undefined) {
    additions = 0
    deletions = 0
    for (const file of params.files) {
      additions += file.additions
      deletions += file.deletions
    }
  }
  return {
    id: `commit:${params.repoId}:${params.commit.sha}:${paths.length}:${Date.now()}`,
    scope: 'commit',
    label: `${params.repoName}@${params.commit.shortSha}`,
    fileCount: Math.max(1, params.files.length),
    filePaths: paths,
    repoId: params.repoId,
    repoName: params.repoName,
    path: paths[0] ?? params.repoName,
    section: 'staged',
    side: 'mixed',
    startLine: 1,
    endLine: 1,
    additions,
    deletions,
    snippet: paths
      .map((p) => `- ${p}`)
      .join('\n')
      .slice(0, 10_000),
    commitSha: params.commit.sha,
    commitShortSha: params.commit.shortSha,
    commitSubject: params.commit.subject.slice(0, 300),
    originThreadId: params.primaryRoute?.threadId ?? null,
    originThreadTitle: params.primaryRoute?.threadTitle ?? null
  }
}

export function buildCommitSelectionQuotes(params: {
  readonly repoId: string
  readonly repoName: string
  readonly commit: Pick<GitCommitSummary, 'sha' | 'shortSha' | 'subject'>
  readonly files: readonly GitCommitChangedFile[]
  readonly primaryRoute?: DiffRoutingOption
}): DiffQuoteReference[] {
  if (params.files.length === 0) return []
  if (params.files.length === 1) {
    return [
      buildCommitFileQuote({
        repoId: params.repoId,
        repoName: params.repoName,
        commitSha: params.commit.sha,
        commitShortSha: params.commit.shortSha,
        commitSubject: params.commit.subject,
        file: params.files[0]!,
        primaryRoute: params.primaryRoute
      })
    ]
  }
  return [
    buildCommitWholeQuote({
      repoId: params.repoId,
      repoName: params.repoName,
      commit: params.commit,
      files: params.files,
      primaryRoute: params.primaryRoute
    })
  ]
}
