import {
  isThreadArchived,
  type Agent,
  type DaemonRuntimeInfo,
  type DiffQuoteReference,
  type GitStatusFile,
  type RepoGitStatus,
  type Thread,
  type ThreadGitFileDiffResponse
} from '@cowoo/shared'
import { daemonFetch } from '../../lib/daemon-client'
import { resolveDiffRoutingOptions, type DiffRoutingOption } from './diff-selection-routing'

export interface ScopedChangedFile {
  readonly repo: RepoGitStatus
  readonly file: GitStatusFile
}

const MAX_INLINE_FILE_PATCH_CHARS = 9_500
const MAX_MULTI_PATCH_BUDGET_CHARS = 24_000
const MAX_MULTI_PATCH_FETCH_FILES = 12
const MAX_MULTI_FILE_QUOTES = 50

export function resolveFilesRoutingOptions(params: {
  readonly files: readonly ScopedChangedFile[]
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
  for (const { file } of params.files) {
    for (const attr of file.attributions ?? []) {
      if (attr.authorKind !== 'agent' || !attr.agentId) continue
      const agent = agentsById.get(attr.agentId)
      if (!agent) continue
      const targetThread =
        (attr.threadId ? threadsById.get(attr.threadId) : null) ??
        writableThreads.find((t) => t.directAgentId === agent.id) ??
        currentThread
      if (!targetThread) continue
      const key = `${targetThread.id}:${agent.id}`
      const prev = matched.get(key)
      matched.set(
        key,
        prev
          ? { ...prev, linesMatched: prev.linesMatched + 1 }
          : {
              key,
              threadId: targetThread.id,
              threadTitle: targetThread.title,
              isDirectThread: Boolean(targetThread.directAgentId),
              agentId: agent.id,
              agentName: agent.name,
              linesMatched: 1,
              isAuthorMatch: true,
              isCurrentThread: targetThread.id === params.currentThreadId
            }
      )
    }
  }

  const options = Array.from(matched.values()).toSorted(
    (a, b) => b.linesMatched - a.linesMatched || a.agentName.localeCompare(b.agentName)
  )

  const fallback = resolveDiffRoutingOptions({
    selectedLines: [],
    lineAttributions: undefined,
    threads: params.threads,
    agents: params.agents,
    currentThreadId: params.currentThreadId,
    managerAgentId: params.managerAgentId
  })
  for (const opt of fallback) if (!matched.has(opt.key)) options.push(opt)
  return options
}

function authorMeta(route?: DiffRoutingOption) {
  return {
    authorAgentId: route?.isAuthorMatch ? route.agentId : null,
    authorAgentName: route?.isAuthorMatch ? route.agentName : null,
    originThreadId: route?.threadId ?? null,
    originThreadTitle: route?.threadTitle ?? null
  }
}

export function buildFileDiffQuote(params: {
  readonly repoId: string
  readonly repoName: string
  readonly path: string
  readonly section: GitStatusFile['section']
  readonly additions: number
  readonly deletions: number
  readonly patch?: string
  readonly primaryRoute?: DiffRoutingOption
}): DiffQuoteReference {
  return {
    id: `file:${params.repoId}:${params.section}:${params.path}:${Date.now()}`,
    scope: 'file',
    label: params.path.split('/').pop() ?? params.path,
    repoId: params.repoId,
    repoName: params.repoName,
    path: params.path,
    section: params.section,
    side: 'mixed',
    startLine: 1,
    endLine: 1,
    additions: params.additions,
    deletions: params.deletions,
    snippet: (params.patch ?? '').slice(0, MAX_INLINE_FILE_PATCH_CHARS),
    ...authorMeta(params.primaryRoute)
  }
}

export function buildGroupDiffQuote(params: {
  readonly scope: 'folder' | 'repo' | 'agent'
  readonly label: string
  readonly files: readonly ScopedChangedFile[]
  readonly primaryRoute?: DiffRoutingOption
}): DiffQuoteReference | null {
  const first = params.files[0]
  if (!first) return null

  let additions = 0
  let deletions = 0
  const filePaths: string[] = []
  const seen = new Set<string>()
  const multiRepo = params.files.some((f) => f.repo.repoId !== first.repo.repoId)
  for (const { repo, file } of params.files) {
    additions += file.additions
    deletions += file.deletions
    const full = params.scope === 'agent' || multiRepo ? `${repo.repoName}/${file.path}` : file.path
    if (!seen.has(full)) {
      seen.add(full)
      filePaths.push(full)
    }
  }

  const summaryLines = params.files
    .slice(0, 60)
    .map(
      ({ repo, file }) =>
        `${file.status.toUpperCase()[0] ?? 'M'} ${repo.repoName}/${file.path} (+${file.additions} -${file.deletions})`
    )
    .join('\n')

  return {
    id: `${params.scope}:${first.repo.repoId}:${params.label}:${Date.now()}`,
    scope: params.scope,
    label: params.label,
    fileCount: filePaths.length,
    filePaths: filePaths.slice(0, 200),
    repoId: first.repo.repoId,
    repoName: first.repo.repoName,
    path: first.file.path,
    section: first.file.section,
    side: 'mixed',
    startLine: 1,
    endLine: 1,
    additions,
    deletions,
    snippet: summaryLines.slice(0, MAX_INLINE_FILE_PATCH_CHARS),
    ...authorMeta(params.primaryRoute)
  }
}

export async function buildMultiFileQuotes(params: {
  readonly daemon: DaemonRuntimeInfo | null
  readonly threadId: string
  readonly files: readonly ScopedChangedFile[]
  readonly primaryRoute?: DiffRoutingOption
}): Promise<DiffQuoteReference[]> {
  if (params.files.length === 0) return []
  const capped = params.files.slice(0, MAX_MULTI_FILE_QUOTES)
  const shouldFetchPatch = Boolean(params.daemon) && capped.length <= MAX_MULTI_PATCH_FETCH_FILES
  const perFileLimit = Math.min(
    MAX_INLINE_FILE_PATCH_CHARS,
    Math.floor(MAX_MULTI_PATCH_BUDGET_CHARS / capped.length)
  )

  return Promise.all(
    capped.map(async ({ repo, file }) => {
      let patch = ''
      if (shouldFetchPatch && params.daemon) {
        const qs = new URLSearchParams({
          repoId: repo.repoId,
          path: file.path,
          section: file.section
        })
        patch = await daemonFetch<ThreadGitFileDiffResponse>(
          params.daemon,
          `/api/threads/${encodeURIComponent(params.threadId)}/git/diff?${qs}`
        )
          .then((r) => r.patch.slice(0, perFileLimit))
          .catch(() => '')
      }
      return buildFileDiffQuote({
        repoId: repo.repoId,
        repoName: repo.repoName,
        path: file.path,
        section: file.section,
        additions: file.additions,
        deletions: file.deletions,
        patch,
        primaryRoute: params.primaryRoute
      })
    })
  )
}
