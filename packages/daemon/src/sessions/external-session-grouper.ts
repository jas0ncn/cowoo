import { basename, parse, sep } from 'node:path'
import type {
  ExternalSessionGroupBadge,
  ExternalSessionGroupKey,
  ExternalSessionGroupSessionsResponse,
  ExternalSessionProjectGroup,
  ExternalSessionProjectGroupKind,
  ExternalSessionsGroupedResponse,
  Project,
  SessionSummary
} from '@cowoo/shared'
import { normalizeSessionPath, type SessionProjectMatcher } from './session-project-matcher.js'

const SOURCE_ORDER: readonly ExternalSessionGroupKey[] = [
  'codex',
  'cursor',
  'antigravity',
  'claude'
]
const DEFAULT_SESSIONS_PER_GROUP = 6
const DEFAULT_GROUP_LIMIT = 20
const MAX_GROUP_LIMIT = 100
const MAX_EXPANDED_SESSIONS = 200

export interface GroupableExternalSession {
  readonly summary: SessionSummary
  readonly candidatePaths: readonly string[]
  readonly matchedProjectIds?: readonly string[]
}

export type BuildGroupedExternalSessionsOptions = {
  group?: ExternalSessionGroupKey
  query?: string
  groupLimit?: number
  groupOffset?: number
  sessionsPerGroup?: number
  expandGroupId?: readonly string[]
  activeSessionKey?: string
}

export type ListSessionsForGroupOptions = {
  groupId: string
  group?: ExternalSessionGroupKey
  query?: string
  limit?: number
  offset?: number
}

type GroupSpec = {
  id: string
  kind: ExternalSessionProjectGroupKind
  label: string
  projectId: string | null
  canonicalPath: string | null
  paths: readonly string[]
  pathMissing: boolean
}
type BuiltGroup = { spec: GroupSpec; sessions: SessionSummary[]; disambiguator: string | null }

const badge = (spec: GroupSpec, d: string | null): ExternalSessionGroupBadge => ({
  id: spec.id,
  kind: spec.kind,
  label: spec.label,
  disambiguator: d,
  pathMissing: spec.pathMissing
})

export function resolveSessionGroupSpec(
  candidatePaths: readonly string[],
  matcher: SessionProjectMatcher,
  projectById: ReadonlyMap<string, Project>,
  homeDir: string
): GroupSpec {
  const home = normalizeSessionPath(homeDir) ?? homeDir
  const match = matcher.matchProject(candidatePaths)
  const project = match.projectId ? projectById.get(match.projectId) : undefined
  if (project) {
    const paths = project.repos.map((r) => r.path)
    return {
      id: `project:${project.id}`, kind: 'cowoo_project', label: project.name,
      projectId: project.id, canonicalPath: paths[0] ?? match.matchedCwd, paths, pathMissing: false
    }
  }
  const candidates: string[] = []
  for (const raw of candidatePaths) {
    const n = normalizeSessionPath(raw)
    if (n) candidates.push(n)
  }
  if (candidates.length === 0) {
    return {
      id: 'ungrouped', kind: 'ungrouped', label: 'Ungrouped',
      projectId: null, canonicalPath: null, paths: [], pathMissing: false
    }
  }
  for (const candidate of candidates) {
    const root = normalizeSessionPath(parse(candidate).root) ?? parse(candidate).root
    if (candidate === home || candidate === root) continue
    const gitInfo = matcher.inspectPath(candidate).gitInfo
    if (!gitInfo) continue
    return {
      id: `repo:${gitInfo.repoRoot}`, kind: 'git_repo', label: basename(gitInfo.repoRoot),
      projectId: null, canonicalPath: gitInfo.repoRoot, paths: [gitInfo.repoRoot], pathMissing: false
    }
  }
  const primary = candidates[0]!
  const root = normalizeSessionPath(parse(primary).root) ?? parse(primary).root
  return {
    id: `dir:${primary}`, kind: 'directory',
    label: primary === home ? '~' : primary === root ? root : basename(primary),
    projectId: null, canonicalPath: primary, paths: [primary],
    pathMissing: !matcher.inspectPath(primary).exists
  }
}

function parentSegments(canonicalPath: string | null, homeDir: string, label: string): string[] {
  if (!canonicalPath) return []
  const home = normalizeSessionPath(homeDir) ?? homeDir
  let path = canonicalPath
  if (path === home) path = '~'
  else if (path.startsWith(`${home}${sep}`)) path = `~${path.slice(home.length)}`
  const parts = path.split(sep).filter((p) => p.length > 0)
  if (parts.length > 0 && parts.at(-1)!.toLowerCase() === label.trim().toLowerCase()) {
    return parts.slice(0, -1)
  }
  return parts
}

function computeDisambiguators(groups: readonly BuiltGroup[], homeDir: string): void {
  const buckets = new Map<string, BuiltGroup[]>()
  for (const group of groups) {
    if (group.spec.kind === 'ungrouped') continue
    const key = group.spec.label.trim().toLowerCase()
    const list = buckets.get(key)
    if (list) list.push(group)
    else buckets.set(key, [group])
  }
  for (const bucket of buckets.values()) {
    if (bucket.length <= 1) {
      for (const g of bucket) g.disambiguator = null
      continue
    }
    const segsList = bucket.map((g) => parentSegments(g.spec.canonicalPath, homeDir, g.spec.label))
    for (let i = 0; i < bucket.length; i++) {
      const segs = segsList[i]!
      let chosen: string | null = null
      for (let depth = 1; depth <= Math.max(segs.length, 1); depth++) {
        const candidate =
          segs.length === 0 ? '' : segs.slice(Math.max(0, segs.length - depth)).join('/')
        const conflict = segsList.some((other, j) => {
          if (j === i) return false
          const o =
            other.length === 0 ? '' : other.slice(Math.max(0, other.length - depth)).join('/')
          return o === candidate
        })
        if (!conflict || depth >= segs.length) {
          chosen = candidate || null
          break
        }
      }
      bucket[i]!.disambiguator = chosen
    }
  }
}

function toProjectGroup(group: BuiltGroup): ExternalSessionProjectGroup {
  const sessions = group.sessions
    .toSorted((a, b) =>
      b.updatedAt !== a.updatedAt
        ? b.updatedAt - a.updatedAt
        : a.sessionKey.localeCompare(b.sessionKey)
    )
    .map((s) => ({ ...s, projectGroup: badge(group.spec, group.disambiguator) }))
  return {
    id: group.spec.id, kind: group.spec.kind, label: group.spec.label,
    disambiguator: group.disambiguator, projectId: group.spec.projectId,
    canonicalPath: group.spec.canonicalPath, paths: [...group.spec.paths],
    pathMissing: group.spec.pathMissing, total: sessions.length, hasMore: false,
    latestUpdatedAt: sessions[0]?.updatedAt ?? 0, sessions
  }
}

function attribute(
  sessions: readonly GroupableExternalSession[],
  matcher: SessionProjectMatcher,
  projectById: ReadonlyMap<string, Project>,
  homeDir: string
): BuiltGroup[] {
  const byId = new Map<string, BuiltGroup>()
  for (const entry of sessions) {
    const spec = resolveSessionGroupSpec(entry.candidatePaths, matcher, projectById, homeDir)
    let group = byId.get(spec.id)
    if (!group) {
      group = { spec, sessions: [], disambiguator: null }
      byId.set(spec.id, group)
    }
    group.sessions.push(entry.summary)
  }
  return [...byId.values()]
}

function filterAndGroup(
  sessions: readonly GroupableExternalSession[],
  matcher: SessionProjectMatcher,
  projectById: ReadonlyMap<string, Project>,
  homeDir: string,
  options: { group?: ExternalSessionGroupKey; query?: string }
): BuiltGroup[] {
  const sourced = options.group
    ? sessions.filter((s) => s.summary.group === options.group)
    : [...sessions]
  let groups = attribute(sourced, matcher, projectById, homeDir)
  const regularOf = (gs: BuiltGroup[]) =>
    gs.filter((g) => g.spec.kind !== 'ungrouped' && g.sessions.length > 0)
  computeDisambiguators(regularOf(groups), homeDir)
  const q = (options.query ?? '').trim().toLowerCase()
  if (!q) return groups
  const hit = (s: SessionSummary, spec: GroupSpec, d: string | null) =>
    s.title.toLowerCase().includes(q) ||
    s.preview.toLowerCase().includes(q) ||
    (s.cwd?.toLowerCase().includes(q) ?? false) ||
    s.group.includes(q) ||
    s.sessionId.toLowerCase().startsWith(q) ||
    spec.label.toLowerCase().includes(q) ||
    (d?.toLowerCase().includes(q) ?? false)
  groups = groups
    .map((g) => ({ ...g, sessions: g.sessions.filter((s) => hit(s, g.spec, g.disambiguator)) }))
    .filter((g) => g.sessions.length > 0)
  computeDisambiguators(regularOf(groups), homeDir)
  return groups
}

function sliceSessions(
  group: ExternalSessionProjectGroup,
  perGroup: number,
  expandIds: ReadonlySet<string>,
  activeKey?: string
): ExternalSessionProjectGroup {
  let cap = perGroup
  if (expandIds.has(group.id)) cap = Math.min(group.sessions.length, MAX_EXPANDED_SESSIONS)
  else if (activeKey) {
    const idx = group.sessions.findIndex((s) => s.sessionKey === activeKey)
    if (idx >= perGroup) cap = Math.min(group.sessions.length, MAX_EXPANDED_SESSIONS)
  }
  const sessions = group.sessions.slice(0, cap)
  return { ...group, sessions, hasMore: sessions.length < group.total }
}

export function buildGroupedExternalSessions(
  sessions: readonly GroupableExternalSession[],
  matcher: SessionProjectMatcher,
  projectById: ReadonlyMap<string, Project>,
  homeDir: string,
  options: BuildGroupedExternalSessionsOptions = {}
): ExternalSessionsGroupedResponse {
  const availableSourceGroups = SOURCE_ORDER.filter((key) =>
    sessions.some((s) => s.summary.group === key)
  )
  const built = filterAndGroup(sessions, matcher, projectById, homeDir, options)
  const regular = built
    .filter((g) => g.spec.kind !== 'ungrouped')
    .map(toProjectGroup)
    .toSorted((a, b) => {
      if (b.latestUpdatedAt !== a.latestUpdatedAt) return b.latestUpdatedAt - a.latestUpdatedAt
      const byLabel = a.label.localeCompare(b.label)
      return byLabel !== 0 ? byLabel : a.id.localeCompare(b.id)
    })
  const ungroupedSrc = built.find((x) => x.spec.kind === 'ungrouped')
  const ungroupedFull = ungroupedSrc ? toProjectGroup(ungroupedSrc) : null
  const groupOffset = Math.max(0, options.groupOffset ?? 0)
  const groupLimit = Math.max(1, Math.min(options.groupLimit ?? DEFAULT_GROUP_LIMIT, MAX_GROUP_LIMIT))
  const perGroup = Math.max(
    1,
    Math.min(options.sessionsPerGroup ?? DEFAULT_SESSIONS_PER_GROUP, MAX_EXPANDED_SESSIONS)
  )
  const expandIds = new Set(options.expandGroupId ?? [])
  const activeKey = options.activeSessionKey
  let activeGroupId: string | null = null
  if (activeKey) {
    activeGroupId =
      [...regular, ...(ungroupedFull ? [ungroupedFull] : [])].find((g) =>
        g.sessions.some((s) => s.sessionKey === activeKey)
      )?.id ?? null
  }
  let effectiveLimit = groupLimit
  if (activeGroupId && groupOffset === 0) {
    const idx = regular.findIndex((g) => g.id === activeGroupId)
    if (idx >= groupLimit) effectiveLimit = Math.min(idx + 1, MAX_GROUP_LIMIT)
  }
  const page = regular
    .slice(groupOffset, groupOffset + effectiveLimit)
    .map((g) => sliceSessions(g, perGroup, expandIds, activeKey))
  const ungrouped = ungroupedFull
    ? sliceSessions(ungroupedFull, perGroup, expandIds, activeKey)
    : null
  const totalRegularGroups = regular.length
  const returnedEnd = groupOffset + page.length
  return {
    totalSessions: built.reduce((n, g) => n + g.sessions.length, 0),
    totalRegularGroups, hasMoreGroups: returnedEnd < totalRegularGroups,
    remainingRegularGroups: Math.max(0, totalRegularGroups - returnedEnd),
    availableSourceGroups, groups: page, ungrouped, activeGroupId
  }
}

export function listSessionsForGroup(
  sessions: readonly GroupableExternalSession[],
  matcher: SessionProjectMatcher,
  projectById: ReadonlyMap<string, Project>,
  homeDir: string,
  options: ListSessionsForGroupOptions
): ExternalSessionGroupSessionsResponse {
  const built = filterAndGroup(sessions, matcher, projectById, homeDir, options).find(
    (g) => g.spec.id === options.groupId
  )
  if (!built) return { groupId: options.groupId, total: 0, hasMore: false, sessions: [] }
  const full = toProjectGroup(built)
  const limit = Math.max(1, Math.min(options.limit ?? MAX_EXPANDED_SESSIONS, 1000))
  const offset = Math.max(0, options.offset ?? 0)
  const slice = full.sessions.slice(offset, offset + limit)
  return {
    groupId: options.groupId, total: full.total,
    hasMore: offset + slice.length < full.total, sessions: slice
  }
}

export function attachProjectGroupBadges(
  sessions: readonly GroupableExternalSession[],
  matcher: SessionProjectMatcher,
  projectById: ReadonlyMap<string, Project>,
  homeDir: string
): SessionSummary[] {
  const groups = attribute(sessions, matcher, projectById, homeDir)
  computeDisambiguators(
    groups.filter((g) => g.spec.kind !== 'ungrouped'),
    homeDir
  )
  const byKey = new Map<string, ExternalSessionGroupBadge>()
  for (const group of groups) {
    const b = badge(group.spec, group.disambiguator)
    for (const s of group.sessions) byKey.set(s.sessionKey, b)
  }
  return sessions.map((entry) => {
    const b = byKey.get(entry.summary.sessionKey)
    return b ? { ...entry.summary, projectGroup: b } : entry.summary
  })
}
