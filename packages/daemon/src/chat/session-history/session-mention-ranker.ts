import { basename } from 'node:path'
import type {
  ExternalSessionGroupKey,
  ExternalSessionGroupSummary,
  ExternalSessionsListResponse,
  Project,
  SessionMentionItem,
  SessionMentionsResponse,
  SessionSourceKind,
  SessionSummary
} from '@cowoo/shared'

const DEFAULT_SIDEBAR_PAGE_SIZE = 20
const EXTERNAL_GROUP_ORDER: readonly ExternalSessionGroupKey[] = [
  'codex',
  'cursor',
  'antigravity',
  'claude'
]

export function groupExternalSessions(
  sessions: readonly SessionSummary[],
  options: {
    readonly group?: ExternalSessionGroupKey
    readonly query?: string
    readonly limit?: number
    readonly offset?: number
  } = {}
): ExternalSessionsListResponse {
  const q = (options.query ?? '').trim().toLowerCase()
  const filtered = q
    ? sessions.filter(
        (item) =>
          item.title.toLowerCase().includes(q) ||
          item.preview.toLowerCase().includes(q) ||
          (item.cwd?.toLowerCase().includes(q) ?? false) ||
          item.group.includes(q) ||
          item.sessionId.toLowerCase().startsWith(q)
      )
    : sessions
  const limit = Math.max(1, Math.min(options.limit ?? DEFAULT_SIDEBAR_PAGE_SIZE, 100))
  const offset = Math.max(0, options.offset ?? 0)
  const groups: ExternalSessionGroupSummary[] = []
  for (const groupKey of EXTERNAL_GROUP_ORDER) {
    if (options.group && options.group !== groupKey) continue
    const items = filtered.filter((item) => item.group === groupKey)
    if (items.length === 0) continue
    const slice = items.slice(offset, offset + limit)
    groups.push({
      group: groupKey,
      total: items.length,
      hasMore: offset + slice.length < items.length,
      sessions: slice
    })
  }
  const scoped = (
    options.group ? filtered.filter((item) => item.group === options.group) : filtered
  ).toSorted((a, b) => b.updatedAt - a.updatedAt)
  const flatSlice = scoped.slice(offset, offset + limit)
  return {
    total: scoped.length,
    groups,
    sessions: flatSlice,
    hasMore: offset + flatSlice.length < scoped.length
  }
}

const EMPTY_QUERY_MENTION_LIMIT = 5
const FILTERED_MENTION_LIMIT = 10
const CROSS_PROJECT_FALLBACK_THRESHOLD = 3

const SOURCE_ALIASES: Record<string, readonly SessionSourceKind[]> = {
  cowoo: ['cowoo'],
  codex: ['codex'],
  cursor: ['cursor'],
  agy: ['antigravity-ide', 'antigravity-cli'],
  antigravity: ['antigravity-ide', 'antigravity-cli'],
  claude: ['claude']
}

export function rankSessionMentions(params: {
  readonly combined: readonly SessionSummary[]
  readonly projectId: string | null
  readonly projects: readonly Project[]
  readonly rawQuery: string
  readonly referencedMap: ReadonlyMap<string, number>
  readonly ftsMatches: ReadonlySet<string>
}): SessionMentionsResponse {
  const { combined, projectId, projects, rawQuery, referencedMap, ftsMatches } = params
  const global = projectId === null
  const projectSessions = global
    ? combined
    : combined.filter((item) => item.projectId === projectId)
  const projectNameById = new Map(projects.map((project) => [project.id, project.name]))
  const workspaceLabelFor = (item: SessionSummary) =>
    projectNameById.get(item.projectId ?? '') ?? (item.cwd ? basename(item.cwd) : null)

  const sortEmpty = (list: readonly SessionSummary[]) =>
    list.toSorted((a, b) => {
      const refA = referencedMap.get(a.sessionKey) ?? 0
      const refB = referencedMap.get(b.sessionKey) ?? 0
      if (refA > 0 && refB === 0) return -1
      if (refB > 0 && refA === 0) return 1
      if (refA > 0 && refB > 0) return b.updatedAt - a.updatedAt || refB - refA
      return b.updatedAt - a.updatedAt
    })

  if (!rawQuery) {
    const visibleProjectSessions = projectSessions.filter(
      (item) => !item.archived || referencedMap.has(item.sessionKey)
    )
    const hiddenArchivedCount = projectSessions.length - visibleProjectSessions.length
    const localSorted = sortEmpty(visibleProjectSessions)
    const localItems: SessionMentionItem[] = localSorted
      .slice(0, EMPTY_QUERY_MENTION_LIMIT)
      .map((item) => ({
        ...item,
        referencedInThread: referencedMap.has(item.sessionKey),
        crossProject: global,
        workspaceLabel: global
          ? workspaceLabelFor(item)
          : item.source !== 'cowoo' && item.cwd
            ? basename(item.cwd)
            : null
      }))
    if (global || localItems.length >= EMPTY_QUERY_MENTION_LIMIT) {
      return { items: localItems, totalInProject: combined.length, hiddenArchivedCount }
    }
    const localKeys = new Set(localItems.map((i) => i.sessionKey))
    const externalFill = sortEmpty(
      combined.filter((item) => item.source !== 'cowoo' && !localKeys.has(item.sessionKey))
    )
      .slice(0, EMPTY_QUERY_MENTION_LIMIT - localItems.length)
      .map((item) => ({
        ...item,
        referencedInThread: referencedMap.has(item.sessionKey),
        crossProject: true,
        workspaceLabel: item.cwd ? basename(item.cwd) : null
      }))
    return {
      items: [...localItems, ...externalFill],
      totalInProject: combined.length,
      hiddenArchivedCount
    }
  }

  const aliasSources = new Set<SessionSourceKind>()
  for (const [alias, sources] of Object.entries(SOURCE_ALIASES)) {
    if (alias.startsWith(rawQuery) || rawQuery === alias) {
      for (const source of sources) aliasSources.add(source)
    }
  }

  const scoreCandidate = (item: SessionSummary): number => {
    const titleLower = item.title.toLowerCase()
    const previewLower = item.preview.toLowerCase()
    const cwdLower = item.cwd?.toLowerCase() ?? ''
    const idLower = item.sessionId.toLowerCase()
    if (titleLower.startsWith(rawQuery)) return 100
    if (titleLower.includes(rawQuery)) return 80
    if (aliasSources.has(item.source)) return 75
    if (cwdLower.includes(rawQuery)) return 60
    if (previewLower.includes(rawQuery) || ftsMatches.has(item.sessionKey)) return 50
    if (idLower.startsWith(rawQuery)) return 40
    return 0
  }

  const rankList = (list: readonly SessionSummary[], crossProject: boolean): SessionMentionItem[] =>
    list
      .map((item) => ({ item, score: scoreCandidate(item) }))
      .filter((entry) => entry.score > 0)
      .toSorted(
        (a, b) =>
          b.score - a.score ||
          Number(Boolean(a.item.archived)) - Number(Boolean(b.item.archived)) ||
          b.item.updatedAt - a.item.updatedAt
      )
      .map(({ item }) => ({
        ...item,
        referencedInThread: referencedMap.has(item.sessionKey),
        crossProject,
        workspaceLabel: crossProject
          ? ((item.projectId ? projectNameById.get(item.projectId) : undefined) ??
            (item.cwd ? basename(item.cwd) : null))
          : null
      }))

  const inProject = rankList(projectSessions, global).slice(0, FILTERED_MENTION_LIMIT)
  if (global) {
    return { items: inProject, totalInProject: combined.length, hiddenArchivedCount: 0 }
  }
  if (inProject.length >= CROSS_PROJECT_FALLBACK_THRESHOLD) {
    return { items: inProject, totalInProject: projectSessions.length, hiddenArchivedCount: 0 }
  }

  const otherSessions = combined.filter((item) => item.projectId !== projectId)
  const remaining = FILTERED_MENTION_LIMIT - inProject.length
  const crossHits = rankList(otherSessions, true).slice(0, remaining)
  return {
    items: [...inProject, ...crossHits],
    totalInProject: projectSessions.length,
    hiddenArchivedCount: 0
  }
}
