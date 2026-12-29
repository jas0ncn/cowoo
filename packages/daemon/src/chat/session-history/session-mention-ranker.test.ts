import type { Project, SessionSummary } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { groupExternalSessions, rankSessionMentions } from './session-mention-ranker.js'

function makeSession(
  id: string,
  group: 'cowoo' | 'codex' | 'cursor' | 'antigravity' | 'claude',
  updatedAt: number,
  title = `Session ${id}`,
  overrides: Partial<SessionSummary> = {}
): SessionSummary {
  const source = group === 'antigravity' ? 'antigravity-ide' : group
  return {
    sessionKey: `${source}:${id}`,
    source,
    group,
    sessionId: id,
    title,
    preview: `Preview for ${title}`,
    cwd: group === 'cowoo' ? null : '/tmp/repo',
    projectId: null,
    updatedAt,
    createdAt: updatedAt - 1000,
    turnCount: 2,
    hasArtifacts: false,
    available: true,
    archived: false,
    ...overrides
  }
}

describe('groupExternalSessions', () => {
  const sample: readonly SessionSummary[] = [
    makeSession('c1', 'codex', 1000, 'Fix sidebar layout'),
    makeSession('u1', 'cursor', 3000, 'Refactor API client'),
    makeSession('a1', 'antigravity', 2000, 'Investigate sqlite lock'),
    makeSession('c2', 'codex', 4000, 'Add flat timeline')
  ]

  it('returns flat sessions sorted by updatedAt descending with pagination flags', () => {
    const first = groupExternalSessions(sample, { limit: 2, offset: 0 })
    expect(first.total).toBe(4)
    expect(first.hasMore).toBe(true)
    expect(first.sessions.map((s) => s.sessionId)).toEqual(['c2', 'u1'])
    expect(first.groups.map((g) => g.group)).toEqual(['codex', 'cursor', 'antigravity'])

    const second = groupExternalSessions(sample, { limit: 2, offset: 2 })
    expect(second.total).toBe(4)
    expect(second.hasMore).toBe(false)
    expect(second.sessions.map((s) => s.sessionId)).toEqual(['a1', 'c1'])
  })

  it('scopes total, flat sessions, and groups when filtering by source group and query', () => {
    const byGroup = groupExternalSessions(sample, { group: 'codex', limit: 10 })
    expect(byGroup.total).toBe(2)
    expect(byGroup.hasMore).toBe(false)
    expect(byGroup.sessions.map((s) => s.sessionId)).toEqual(['c2', 'c1'])
    expect(byGroup.groups.map((g) => g.group)).toEqual(['codex'])

    const byQuery = groupExternalSessions(sample, { query: 'sqlite', limit: 10 })
    expect(byQuery.total).toBe(1)
    expect(byQuery.sessions.map((s) => s.sessionId)).toEqual(['a1'])
  })
})

describe('rankSessionMentions archive semantics', () => {
  const projects: Project[] = [
    {
      id: 'proj-1',
      name: 'Cowoo',
      repos: [],
      defaultWorkspaceMode: 'local',
      createdAt: 1,
      updatedAt: 1
    }
  ]

  it('hides unreferenced archived sessions on empty query while retaining referenced ones', () => {
    const active = makeSession('t-active', 'cowoo', 1000, 'Architecture review', {
      projectId: 'proj-1',
      archived: false
    })
    const archivedHidden = makeSession('t-arch-hidden', 'cowoo', 5000, 'Architecture legacy', {
      projectId: 'proj-1',
      archived: true
    })
    const archivedReferenced = makeSession('t-arch-ref', 'cowoo', 2000, 'Architecture baseline', {
      projectId: 'proj-1',
      archived: true
    })

    const res = rankSessionMentions({
      combined: [active, archivedHidden, archivedReferenced],
      projectId: 'proj-1',
      projects,
      rawQuery: '',
      referencedMap: new Map([['cowoo:t-arch-ref', 9000]]),
      ftsMatches: new Set()
    })

    expect(res.hiddenArchivedCount).toBe(1)
    expect(res.items.map((item) => item.sessionId)).toEqual(['t-arch-ref', 't-active'])
    expect(res.items[0]?.archived).toBe(true)
    expect(res.items[0]?.referencedInThread).toBe(true)
  })

  it('ranks sessions across all projects for Woo mentions with workspace labels', () => {
    const allProjects: Project[] = [
      ...projects,
      {
        id: 'proj-2',
        name: 'Docs',
        repos: [],
        defaultWorkspaceMode: 'local',
        createdAt: 1,
        updatedAt: 1
      }
    ]
    const cowooSession = makeSession('t-cowoo', 'cowoo', 2000, 'Release plan', {
      projectId: 'proj-1'
    })
    const externalSession = makeSession('t-codex', 'codex', 3000, 'Auth refactor', {
      projectId: null,
      cwd: '/work/auth-service'
    })
    const archived = makeSession('t-archived', 'cowoo', 5000, 'Old release', {
      projectId: 'proj-2',
      archived: true
    })

    const empty = rankSessionMentions({
      combined: [cowooSession, externalSession, archived],
      projectId: null,
      projects: allProjects,
      rawQuery: '',
      referencedMap: new Map(),
      ftsMatches: new Set()
    })
    expect(empty.items.map((item) => item.sessionId)).toEqual(['t-codex', 't-cowoo'])
    expect(empty.items[0]).toMatchObject({ crossProject: true, workspaceLabel: 'auth-service' })
    expect(empty.items[1]).toMatchObject({ crossProject: true, workspaceLabel: 'Cowoo' })
    expect(empty.hiddenArchivedCount).toBe(1)

    const filtered = rankSessionMentions({
      combined: [cowooSession, externalSession, archived],
      projectId: null,
      projects: allProjects,
      rawQuery: 'release',
      referencedMap: new Map(),
      ftsMatches: new Set()
    })
    expect(filtered.items.map((item) => item.sessionId)).toEqual(['t-cowoo', 't-archived'])
    expect(filtered.items[0]).toMatchObject({ crossProject: true, workspaceLabel: 'Cowoo' })
    expect(filtered.hiddenArchivedCount).toBe(0)
  })

  it('surfaces archived sessions on keyword search and ranks active ahead of archived on equal score', () => {
    const activeOlder = makeSession('t-active', 'cowoo', 1000, 'Architecture notes', {
      projectId: 'proj-1',
      archived: false
    })
    const archivedNewer = makeSession('t-arch', 'cowoo', 9000, 'Architecture design', {
      projectId: 'proj-1',
      archived: true
    })

    const res = rankSessionMentions({
      combined: [archivedNewer, activeOlder],
      projectId: 'proj-1',
      projects,
      rawQuery: 'architecture',
      referencedMap: new Map(),
      ftsMatches: new Set()
    })

    expect(res.hiddenArchivedCount).toBe(0)
    expect(res.items.map((item) => item.sessionId)).toEqual(['t-active', 't-arch'])
    expect(res.items[1]?.archived).toBe(true)
  })
})
