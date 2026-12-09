import type { GitFileAttributionSummary, GitStatusFile, RepoGitStatus } from '@cowoo/shared'

export type ChangesGroupMode = 'repo' | 'agent'

export interface AgentChangeFileEntry {
  readonly repo: RepoGitStatus
  readonly file: GitStatusFile
  readonly attribution: GitFileAttributionSummary | null
  readonly sharedFile: boolean
}

export interface AgentChangeGroup {
  readonly key: string
  readonly kind: 'agent' | 'human' | 'unattributed'
  readonly agentId: string | null
  readonly label: string
  readonly additions: number
  readonly deletions: number
  readonly latestUpdatedAt: number
  readonly entries: AgentChangeFileEntry[]
}

export interface GroupChangesByAgentOptions {
  readonly preferredAgentId?: string | null
}

export function hasAgentAttribution(
  repos: readonly RepoGitStatus[],
  agentId: string | null | undefined
): boolean {
  if (!agentId) return false
  for (const repo of repos) {
    for (const file of repo.staged) {
      if (file.attributions?.some((a) => a.authorKind === 'agent' && a.agentId === agentId)) {
        return true
      }
    }
    for (const file of repo.unstaged) {
      if (file.attributions?.some((a) => a.authorKind === 'agent' && a.agentId === agentId)) {
        return true
      }
    }
  }
  return false
}

export function groupChangesByAgent(
  repos: readonly RepoGitStatus[],
  options?: GroupChangesByAgentOptions
): AgentChangeGroup[] {
  const map = new Map<string, AgentChangeGroup>()

  const getOrCreate = (
    key: string,
    kind: AgentChangeGroup['kind'],
    agentId: string | null,
    label: string
  ): AgentChangeGroup => {
    const existing = map.get(key)
    if (existing) return existing
    const created: AgentChangeGroup = {
      key,
      kind,
      agentId,
      label,
      additions: 0,
      deletions: 0,
      latestUpdatedAt: 0,
      entries: []
    }
    map.set(key, created)
    return created
  }

  for (const repo of repos) {
    for (const file of [...repo.staged, ...repo.unstaged]) {
      const attrs = file.attributions ?? []
      if (attrs.length === 0) {
        const group = getOrCreate('unattributed', 'unattributed', null, '')
        group.entries.push({ repo, file, attribution: null, sharedFile: false })
        continue
      }

      // Deduplicate per author within the same file section (pick the latest thread entry).
      const byAuthor = new Map<string, GitFileAttributionSummary>()
      for (const attr of attrs) {
        const key = attr.authorKind === 'agent' && attr.agentId ? `agent:${attr.agentId}` : 'human'
        const prev = byAuthor.get(key)
        if (!prev || attr.updatedAt > prev.updatedAt) byAuthor.set(key, attr)
      }

      const sharedFile = byAuthor.size > 1
      for (const [key, attr] of byAuthor) {
        const isAgent = attr.authorKind === 'agent' && attr.agentId !== null
        const group = getOrCreate(
          key,
          isAgent ? 'agent' : 'human',
          isAgent ? attr.agentId : null,
          isAgent ? (attr.agentName ?? attr.agentId!) : ''
        )
        group.entries.push({ repo, file, attribution: attr, sharedFile })
      }
    }
  }

  const groups = Array.from(map.values()).map((group) => {
    let additions = 0
    let deletions = 0
    let latestUpdatedAt = 0
    for (const entry of group.entries) {
      additions += entry.file.additions
      deletions += entry.file.deletions
      if (entry.attribution && entry.attribution.updatedAt > latestUpdatedAt) {
        latestUpdatedAt = entry.attribution.updatedAt
      }
    }
    return { ...group, additions, deletions, latestUpdatedAt }
  })

  const preferredAgentId = options?.preferredAgentId ?? null
  const isPreferred = (group: AgentChangeGroup) =>
    preferredAgentId !== null && group.kind === 'agent' && group.agentId === preferredAgentId

  const orderRank = (kind: AgentChangeGroup['kind']) =>
    kind === 'agent' ? 0 : kind === 'human' ? 1 : 2

  return groups.toSorted(
    (a, b) =>
      Number(isPreferred(b)) - Number(isPreferred(a)) ||
      orderRank(a.kind) - orderRank(b.kind) ||
      b.latestUpdatedAt - a.latestUpdatedAt ||
      a.label.localeCompare(b.label)
  )
}
