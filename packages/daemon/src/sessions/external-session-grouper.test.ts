import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import type { Project, SessionSummary } from '@cowoo/shared'
import { afterEach, describe, expect, it } from 'vitest'
import {
  attachProjectGroupBadges,
  buildGroupedExternalSessions,
  listSessionsForGroup,
  type GroupableExternalSession
} from './external-session-grouper.js'
import { normalizeSessionPath, SessionProjectMatcher } from './session-project-matcher.js'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function makeProject(id: string, name: string, repoPaths: string[]): Project {
  const now = Date.now()
  return {
    id,
    name,
    repos: repoPaths.map((p, idx) => ({ name: `repo-${idx}`, path: p, isGit: true })),
    defaultWorkspaceMode: 'local',
    createdAt: now,
    updatedAt: now
  }
}

function makeSummary(
  overrides: Partial<SessionSummary> & Pick<SessionSummary, 'sessionId' | 'updatedAt'>
): SessionSummary {
  const sessionId = overrides.sessionId
  const source = overrides.source ?? 'codex'
  return {
    source,
    group: overrides.group ?? 'codex',
    sessionId,
    sessionKey: overrides.sessionKey ?? `${source}:${sessionId}`,
    title: overrides.title ?? `Title ${sessionId}`,
    preview: overrides.preview ?? '',
    cwd: overrides.cwd ?? null,
    projectId: overrides.projectId ?? null,
    updatedAt: overrides.updatedAt,
    createdAt: overrides.createdAt ?? overrides.updatedAt,
    turnCount: overrides.turnCount ?? 1,
    hasArtifacts: overrides.hasArtifacts ?? false,
    available: overrides.available ?? true
  }
}

function entry(
  summary: SessionSummary,
  candidatePaths: readonly string[],
  matchedProjectIds?: readonly string[]
): GroupableExternalSession {
  return { summary, candidatePaths, matchedProjectIds }
}

describe('external-session-grouper', () => {
  it('Tier 1 attributes to cowoo projects including multi-repo and projectOrder ties', () => {
    const root = makeTempDir('cowoo-group-t1-')
    const repoA = join(root, 'repo-a')
    const repoB = join(root, 'repo-b')
    const shared = join(root, 'shared')
    mkdirSync(join(repoA, 'src'), { recursive: true })
    mkdirSync(join(repoB, '.git'), { recursive: true })
    mkdirSync(shared, { recursive: true })

    const projects = [
      makeProject('p-shared-first', 'Shared First', [shared]),
      makeProject('p-shared-second', 'Shared Second', [shared]),
      makeProject('p-multi', 'Multi', [repoA, repoB])
    ]
    const matcher = new SessionProjectMatcher(projects)
    const projectById = new Map(projects.map((p) => [p.id, p]))
    const home = root

    const sessions = [
      entry(makeSummary({ sessionId: 's1', updatedAt: 100, cwd: join(repoA, 'src') }), [
        join(repoA, 'src')
      ]),
      entry(makeSummary({ sessionId: 's2', updatedAt: 90 }), [shared])
    ]
    const result = buildGroupedExternalSessions(sessions, matcher, projectById, home)
    expect(result.groups.map((g) => g.id)).toEqual(['project:p-multi', 'project:p-shared-first'])
    expect(result.groups[0]?.paths).toEqual([repoA, repoB])
    expect(result.groups[1]?.projectId).toBe('p-shared-first')
  })

  it('Tier 2 merges worktrees to git repo root; Tier 3 marks missing paths; Tier 4 ungrouped', () => {
    const root = makeTempDir('cowoo-group-t234-')
    const mainRepo = join(root, 'app')
    const mainGit = join(mainRepo, '.git')
    const wtMeta = join(mainGit, 'worktrees', 'feat')
    const worktree = join(root, 'wt-feat')
    mkdirSync(wtMeta, { recursive: true })
    mkdirSync(join(worktree, 'src'), { recursive: true })
    writeFileSync(join(wtMeta, 'commondir'), '../..\n', 'utf8')
    writeFileSync(join(worktree, '.git'), `gitdir: ${wtMeta}\n`, 'utf8')

    const plain = join(root, 'notes')
    mkdirSync(plain, { recursive: true })
    const missing = join(root, 'gone-dir')

    const matcher = new SessionProjectMatcher([])
    const projectById = new Map<string, Project>()
    const sessions = [
      entry(makeSummary({ sessionId: 'wt', updatedAt: 50 }), [join(worktree, 'src')]),
      entry(makeSummary({ sessionId: 'dir', updatedAt: 40 }), [plain]),
      entry(makeSummary({ sessionId: 'miss', updatedAt: 30 }), [missing]),
      entry(makeSummary({ sessionId: 'none', updatedAt: 20 }), [])
    ]
    const result = buildGroupedExternalSessions(sessions, matcher, projectById, root)
    expect(result.groups.map((g) => g.kind)).toEqual(['git_repo', 'directory', 'directory'])
    expect(result.groups[0]?.id).toBe(`repo:${normalizeSessionPath(mainRepo)}`)
    expect(result.groups[0]?.label).toBe(basename(mainRepo))
    expect(result.groups.find((g) => g.id.startsWith('dir:') && g.pathMissing)?.pathMissing).toBe(
      true
    )
    expect(result.ungrouped?.id).toBe('ungrouped')
    expect(result.ungrouped?.total).toBe(1)
    expect(result.totalRegularGroups).toBe(3)
  })

  it('computes shortest disambiguators and clears them when source filter removes collisions', () => {
    const root = makeTempDir('cowoo-group-disamb-')
    const a = join(root, 'team-a', 'web')
    const b = join(root, 'team-b', 'web')
    mkdirSync(a, { recursive: true })
    mkdirSync(b, { recursive: true })
    const matcher = new SessionProjectMatcher([])
    const projectById = new Map<string, Project>()
    const sessions = [
      entry(makeSummary({ sessionId: 'a', updatedAt: 20, group: 'codex', source: 'codex' }), [a]),
      entry(makeSummary({ sessionId: 'b', updatedAt: 10, group: 'cursor', source: 'cursor' }), [b])
    ]
    const all = buildGroupedExternalSessions(sessions, matcher, projectById, root)
    const labels = all.groups.map((g) => ({ label: g.label, d: g.disambiguator }))
    expect(labels.every((x) => x.label === 'web')).toBe(true)
    expect(new Set(labels.map((x) => x.d))).toEqual(new Set(['team-a', 'team-b']))

    const filtered = buildGroupedExternalSessions(sessions, matcher, projectById, root, {
      group: 'codex'
    })
    expect(filtered.groups).toHaveLength(1)
    expect(filtered.groups[0]?.disambiguator).toBeNull()
    expect(filtered.availableSourceGroups).toEqual(['codex', 'cursor'])
  })

  it('paginates regular groups, keeps ungrouped aside, and expands group sessions', () => {
    const root = makeTempDir('cowoo-group-page-')
    const dirs = Array.from({ length: 25 }, (_, i) => {
      const dir = join(root, `proj-${String(i).padStart(2, '0')}`)
      mkdirSync(dir, { recursive: true })
      return dir
    })
    const matcher = new SessionProjectMatcher([])
    const projectById = new Map<string, Project>()
    const sessions: GroupableExternalSession[] = dirs.flatMap((dir, i) => {
      const count = i === 0 ? 12 : 1
      return Array.from({ length: count }, (_, j) =>
        entry(
          makeSummary({
            sessionId: `g${i}-s${j}`,
            updatedAt: 1000 - i * 10 - j,
            title: `Session ${i}-${j}`
          }),
          [dir]
        )
      )
    })
    sessions.push(entry(makeSummary({ sessionId: 'orphan', updatedAt: 1 }), []))

    const page1 = buildGroupedExternalSessions(sessions, matcher, projectById, root, {
      groupLimit: 20,
      sessionsPerGroup: 6
    })
    expect(page1.groups).toHaveLength(20)
    expect(page1.hasMoreGroups).toBe(true)
    expect(page1.remainingRegularGroups).toBe(5)
    expect(page1.ungrouped?.total).toBe(1)
    expect(page1.groups[0]?.total).toBe(12)
    expect(page1.groups[0]?.sessions).toHaveLength(6)
    expect(page1.groups[0]?.hasMore).toBe(true)

    const expanded = listSessionsForGroup(sessions, matcher, projectById, root, {
      groupId: page1.groups[0]!.id
    })
    expect(expanded.total).toBe(12)
    expect(expanded.sessions).toHaveLength(12)

    const page2 = buildGroupedExternalSessions(sessions, matcher, projectById, root, {
      groupLimit: 20,
      groupOffset: 20
    })
    expect(page2.groups).toHaveLength(5)
    expect(page2.hasMoreGroups).toBe(false)
  })

  it('searches by group label/disambiguator and expands activeSessionKey beyond first page', () => {
    const root = makeTempDir('cowoo-group-active-')
    const dirs = Array.from({ length: 25 }, (_, i) => {
      const dir = join(root, `bucket-${String(i).padStart(2, '0')}`)
      mkdirSync(dir, { recursive: true })
      return dir
    })
    const matcher = new SessionProjectMatcher([])
    const projectById = new Map<string, Project>()
    const sessions = dirs.flatMap((dir, i) =>
      Array.from({ length: i === 24 ? 9 : 1 }, (_, j) =>
        entry(
          makeSummary({
            sessionId: `n${i}-${j}`,
            updatedAt: 5000 - i * 10 - j,
            title: `Item ${i}`
          }),
          [dir]
        )
      )
    )
    const activeKey = 'codex:n24-8'
    const result = buildGroupedExternalSessions(sessions, matcher, projectById, root, {
      groupLimit: 20,
      sessionsPerGroup: 6,
      activeSessionKey: activeKey
    })
    expect(result.activeGroupId).toBeTruthy()
    expect(result.groups.some((g) => g.id === result.activeGroupId)).toBe(true)
    const activeGroup = result.groups.find((g) => g.id === result.activeGroupId)
    expect(activeGroup?.sessions.some((s) => s.sessionKey === activeKey)).toBe(true)
    expect(activeGroup!.sessions.length).toBeGreaterThan(6)

    const twinA = join(root, 'org-a', 'api')
    const twinB = join(root, 'org-b', 'api')
    mkdirSync(twinA, { recursive: true })
    mkdirSync(twinB, { recursive: true })
    const searchSessions = [
      entry(makeSummary({ sessionId: 'sa', updatedAt: 9, title: 'Alpha' }), [twinA]),
      entry(makeSummary({ sessionId: 'sb', updatedAt: 8, title: 'Beta' }), [twinB])
    ]
    const byDisamb = buildGroupedExternalSessions(searchSessions, matcher, projectById, root, {
      query: 'org-a'
    })
    expect(byDisamb.groups).toHaveLength(1)
    expect(byDisamb.groups[0]?.disambiguator).toBeNull()
    expect(byDisamb.totalSessions).toBe(1)
  })

  it('attachProjectGroupBadges adds badges for flat by_time lists', () => {
    const root = makeTempDir('cowoo-group-badge-')
    const repo = join(root, 'lib')
    mkdirSync(join(repo, '.git'), { recursive: true })
    const project = makeProject('p1', 'Lib Project', [repo])
    const matcher = new SessionProjectMatcher([project])
    const projectById = new Map([[project.id, project]])
    const sessions = [
      entry(makeSummary({ sessionId: 'x', updatedAt: 1, cwd: repo }), [repo])
    ]
    const badged = attachProjectGroupBadges(sessions, matcher, projectById, root)
    expect(badged[0]?.projectGroup).toMatchObject({
      id: 'project:p1',
      kind: 'cowoo_project',
      label: 'Lib Project',
      disambiguator: null
    })
  })
})
