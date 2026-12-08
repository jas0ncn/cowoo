import type {
  DaemonRuntimeInfo,
  ExternalSessionGroupSessionsResponse,
  ExternalSessionSettingsResponse,
  ExternalSessionsGroupedResponse,
  ExternalSessionsListResponse
} from '@cowoo/shared'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  mergeExternalSessionsPage,
  mergeGroupedExternalSessionsPage,
  type fetchExternalGroupSessions,
  type fetchExternalSessionSettings,
  type fetchExternalSessions,
  type fetchGroupedExternalSessions,
  type patchExternalSessionSettings
} from './external-sessions-client'
import { resetExternalListRequestStateForTests } from './external-sessions-list-slice'
import { useExternalSessionsStore } from './external-sessions-store'

const { patchSettings, fetchSessions, fetchGrouped, fetchGroupSessions, fetchSettings } =
  vi.hoisted(() => ({
    patchSettings: vi.fn<typeof patchExternalSessionSettings>(),
    fetchSessions: vi.fn<typeof fetchExternalSessions>(),
    fetchGrouped: vi.fn<typeof fetchGroupedExternalSessions>(),
    fetchGroupSessions: vi.fn<typeof fetchExternalGroupSessions>(),
    fetchSettings: vi.fn<typeof fetchExternalSessionSettings>()
  }))

vi.mock('./external-sessions-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./external-sessions-client')>()),
  readBoolFlag: () => false,
  readBoolRecord: () => ({}),
  fetchExternalSessions: fetchSessions,
  fetchGroupedExternalSessions: fetchGrouped,
  fetchExternalGroupSessions: fetchGroupSessions,
  fetchExternalSessionSettings: fetchSettings,
  patchExternalSessionSettings: patchSettings
}))
vi.mock('@/lib/daemon-client', () => ({ daemonFetch: vi.fn() }))
vi.mock('./ui-shell-store', () => ({
  useUiShellStore: { getState: () => ({ setWorkspaceView: vi.fn() }) }
}))
vi.mock('./workspace-store', () => ({
  useWorkspaceStore: { getState: () => ({ projects: [{ id: 'p1' }, { id: 'p2' }] }) }
}))

const daemon: DaemonRuntimeInfo = {
  host: '127.0.0.1',
  port: 3000,
  pid: 1,
  token: 'test-daemon-token',
  startedAt: 0
}
const original: ExternalSessionSettingsResponse = {
  settings: {
    accessPolicy: 'referenced_only',
    enabledGroups: { claude: true, codex: true, cursor: true, antigravity: true }
  },
  sources: []
}
const projectSearch = {
  settings: { ...original.settings, accessPolicy: 'project_search' }
} as const
const { getState, setState } = useExternalSessionsStore

function makeSessionSummary(id: string, updatedAt: number) {
  return {
    sessionKey: `codex:${id}`,
    source: 'codex' as const,
    group: 'codex' as const,
    sessionId: id,
    title: id,
    preview: '',
    cwd: null,
    projectId: null,
    updatedAt,
    createdAt: updatedAt,
    turnCount: 1,
    hasArtifacts: false,
    available: true
  }
}

function makeGroup(
  id: string,
  sessions: ReturnType<typeof makeSessionSummary>[],
  total = sessions.length
): ExternalSessionsGroupedResponse['groups'][number] {
  return {
    id,
    kind: 'directory',
    label: id,
    disambiguator: null,
    projectId: null,
    canonicalPath: `/tmp/${id}`,
    paths: [`/tmp/${id}`],
    pathMissing: false,
    total,
    hasMore: total > sessions.length,
    latestUpdatedAt: sessions[0]?.updatedAt ?? 0,
    sessions
  }
}

function makeGrouped(
  groups: ExternalSessionsGroupedResponse['groups'],
  extras: Partial<ExternalSessionsGroupedResponse> = {}
): ExternalSessionsGroupedResponse {
  return {
    totalSessions: groups.reduce((sum, g) => sum + g.total, 0),
    totalRegularGroups: groups.length,
    hasMoreGroups: false,
    remainingRegularGroups: 0,
    availableSourceGroups: ['codex'],
    groups,
    ungrouped: null,
    activeGroupId: null,
    ...extras
  }
}

beforeEach(() => {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
    clear: () => data.clear()
  })
  patchSettings.mockReset()
  fetchSessions.mockReset()
  fetchGrouped.mockReset()
  fetchGroupSessions.mockReset()
  fetchSettings.mockReset()
  resetExternalListRequestStateForTests()
  setState({
    settingsResponse: original,
    pendingAccessPolicy: null,
    settingsSaveFailed: false,
    viewMode: 'by_project',
    groupedSessions: null,
    externalSessions: null,
    externalLoading: false,
    externalRefreshing: false,
    loadingMoreGroups: false,
    loadingGroupIds: new Set(),
    persistedGroupExpanded: null,
    searchGroupOverrides: {},
    expandedAllGroupIds: new Set(),
    searchExpandedAllGroupIds: new Set(),
    externalQuery: '',
    selectedGroup: 'all',
    availableGroups: [],
    activeExternalSession: null
  })
})

it('shows the latest selection immediately and saves rapid changes in order', async () => {
  const firstResponse = Promise.withResolvers<typeof projectSearch>()
  const secondResponse = Promise.withResolvers<Pick<ExternalSessionSettingsResponse, 'settings'>>()
  patchSettings
    .mockReturnValueOnce(firstResponse.promise)
    .mockReturnValueOnce(secondResponse.promise)

  const first = getState().updateSettings(daemon, { accessPolicy: 'project_search' })
  expect(getState().pendingAccessPolicy).toBe('project_search')
  const second = getState().updateSettings(daemon, { accessPolicy: 'referenced_only' })
  expect(getState().pendingAccessPolicy).toBe('referenced_only')
  await Promise.resolve()
  expect(patchSettings).toHaveBeenCalledTimes(1)

  firstResponse.resolve(projectSearch)
  expect(await first).toBe(true)
  expect(getState().pendingAccessPolicy).toBe('referenced_only')
  expect(patchSettings).toHaveBeenNthCalledWith(2, daemon, { accessPolicy: 'referenced_only' })

  secondResponse.resolve({ settings: original.settings })
  expect(await second).toBe(true)
  expect(getState().pendingAccessPolicy).toBeNull()
  expect(getState().settingsResponse).toEqual(original)
})

it('restores the confirmed selection if the save fails', async () => {
  patchSettings.mockRejectedValueOnce(new Error('Save failed'))

  const request = getState().updateSettings(daemon, { accessPolicy: 'project_search' })
  expect(getState().pendingAccessPolicy).toBe('project_search')
  expect(await request).toBe(false)
  expect(getState().pendingAccessPolicy).toBeNull()
  expect(getState().settingsResponse).toEqual(original)
  expect(getState().settingsSaveFailed).toBe(true)
})

it('reuses a pending or recently prefetched list and still loads a different filter', async () => {
  setState({ viewMode: 'by_time' })
  const pending = Promise.withResolvers<ExternalSessionsListResponse>()
  const page = { sessions: [makeSessionSummary('s1', 300)], groups: [], total: 1, hasMore: false }
  fetchSessions.mockReturnValueOnce(pending.promise).mockResolvedValue(page)
  const { loadExternalSessions } = getState()
  const prefetch = loadExternalSessions(daemon, { refresh: true, reuse: true })
  await loadExternalSessions(daemon, { refresh: true, reuse: true })
  expect(fetchSessions).toHaveBeenCalledTimes(1)
  pending.resolve(page)
  await prefetch
  await loadExternalSessions(daemon, { refresh: true, reuse: true })
  expect(fetchSessions).toHaveBeenCalledTimes(1)
  expect(getState().externalSessions).toEqual(page)
  await loadExternalSessions(daemon, { group: 'codex', reuse: true })
  expect(fetchSessions).toHaveBeenCalledTimes(2)
  expect(fetchSessions).toHaveBeenLastCalledWith(
    daemon,
    expect.objectContaining({ group: 'codex', projectOrder: 'p1,p2' })
  )
})

it('deduplicates flat external session pages and updates pagination metadata', () => {
  const page1: ExternalSessionsListResponse = {
    total: 3,
    groups: [],
    sessions: [makeSessionSummary('s1', 300), makeSessionSummary('s2', 200)],
    hasMore: true
  }
  const page2: ExternalSessionsListResponse = {
    total: 3,
    groups: [],
    sessions: [makeSessionSummary('s2', 200), makeSessionSummary('s3', 100)],
    hasMore: false
  }
  const merged = mergeExternalSessionsPage(page1, page2)
  expect(merged.sessions.map((s) => s.sessionId)).toEqual(['s1', 's2', 's3'])
  expect(merged.hasMore).toBe(false)
  expect(merged.total).toBe(3)
})

it('loads by_project first page and paginates more project groups', async () => {
  const first = makeGrouped([makeGroup('g1', [makeSessionSummary('a', 2)])], {
    hasMoreGroups: true,
    remainingRegularGroups: 1,
    totalRegularGroups: 2
  })
  const second = makeGrouped([makeGroup('g2', [makeSessionSummary('b', 1)])], {
    hasMoreGroups: false,
    remainingRegularGroups: 0,
    totalRegularGroups: 2
  })
  fetchGrouped.mockResolvedValueOnce(first).mockResolvedValueOnce(second)
  await getState().loadExternalSessions(daemon, { refresh: true })
  expect(getState().groupedSessions?.groups.map((g) => g.id)).toEqual(['g1'])
  expect(getState().availableGroups).toEqual(['codex'])
  expect(getState().externalLoading).toBe(false)
  await getState().loadMoreProjectGroups(daemon)
  expect(getState().groupedSessions?.groups.map((g) => g.id)).toEqual(['g1', 'g2'])
  expect(mergeGroupedExternalSessionsPage(first, second).groups.map((g) => g.id)).toEqual([
    'g1',
    'g2'
  ])
})

it('expands and collapses all sessions inside a project group', async () => {
  const preview = [makeSessionSummary('a', 6), makeSessionSummary('b', 5)]
  const full = [...preview, makeSessionSummary('c', 4)]
  const grouped = makeGrouped([makeGroup('g1', preview, 3)])
  setState({ groupedSessions: grouped, viewMode: 'by_project' })
  const payload: ExternalSessionGroupSessionsResponse = {
    groupId: 'g1',
    total: 3,
    hasMore: false,
    sessions: full
  }
  fetchGroupSessions.mockResolvedValueOnce(payload)
  await getState().expandGroupAllSessions(daemon, 'g1')
  expect(getState().expandedAllGroupIds.has('g1')).toBe(true)
  expect(getState().groupedSessions?.groups[0]?.sessions).toHaveLength(3)
  getState().collapseGroupAllSessions('g1')
  expect(getState().expandedAllGroupIds.has('g1')).toBe(false)
})

it('silent refresh keeps loaded groups and expand-all without skeleton flash', async () => {
  const current = makeGrouped(
    [
      makeGroup('g1', [makeSessionSummary('a', 3)]),
      makeGroup('g2', [makeSessionSummary('b', 2)])
    ],
    { totalRegularGroups: 2 }
  )
  setState({
    groupedSessions: current,
    viewMode: 'by_project',
    expandedAllGroupIds: new Set(['g1'])
  })
  const refreshed = makeGrouped(
    [
      makeGroup('g1', [makeSessionSummary('a', 4), makeSessionSummary('a2', 3)], 2),
      makeGroup('g2', [makeSessionSummary('b', 2)])
    ],
    { totalRegularGroups: 2 }
  )
  fetchGrouped.mockResolvedValueOnce(refreshed)
  const pending = getState().loadExternalSessions(daemon, { silent: true, refresh: false })
  expect(getState().externalLoading).toBe(false)
  expect(getState().externalRefreshing).toBe(true)
  await pending
  expect(fetchGrouped).toHaveBeenCalledWith(
    daemon,
    expect.objectContaining({
      groupLimit: 20,
      expandGroupId: ['g1'],
      projectOrder: 'p1,p2'
    })
  )
  expect(getState().groupedSessions).toEqual(refreshed)
  expect(getState().externalLoading).toBe(false)
  expect(getState().externalRefreshing).toBe(false)
})

it('silently syncs the sidebar list after loadSettings when cache exists', async () => {
  setState({
    viewMode: 'by_project',
    groupedSessions: makeGrouped([makeGroup('g1', [makeSessionSummary('a', 1)])])
  })
  fetchSettings.mockResolvedValueOnce(original)
  fetchGrouped.mockResolvedValueOnce(
    makeGrouped([makeGroup('g1', [makeSessionSummary('a', 2)])])
  )
  await getState().loadSettings(daemon)
  await vi.waitFor(() =>
    expect(fetchGrouped).toHaveBeenCalledWith(
      daemon,
      expect.objectContaining({ refresh: false })
    )
  )
  expect(getState().externalLoading).toBe(false)
})

it('discards stale list responses when listRequestSeq advances', async () => {
  const slow = Promise.withResolvers<ExternalSessionsGroupedResponse>()
  const fast = makeGrouped([makeGroup('g-fast', [makeSessionSummary('f', 1)])])
  fetchGrouped.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(fast)
  const first = getState().loadExternalSessions(daemon, { refresh: true })
  await getState().loadExternalSessions(daemon, { group: 'codex', refresh: true })
  slow.resolve(makeGrouped([makeGroup('g-slow', [makeSessionSummary('s', 1)])]))
  await first
  expect(getState().groupedSessions?.groups[0]?.id).toBe('g-fast')
})
