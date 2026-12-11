import type {
  DaemonRuntimeInfo,
  ExternalSessionSettingsResponse,
  ExternalSessionsListResponse
} from '@cowoo/shared'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  mergeExternalSessionsPage,
  type fetchExternalSessions,
  type patchExternalSessionSettings
} from './external-sessions-client'
import { useExternalSessionsStore } from './external-sessions-store'

const { patchSettings, fetchSessions } = vi.hoisted(() => ({
  patchSettings: vi.fn<typeof patchExternalSessionSettings>(),
  fetchSessions: vi.fn<typeof fetchExternalSessions>()
}))
vi.mock('./external-sessions-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./external-sessions-client')>()),
  readBoolFlag: () => false,
  readBoolRecord: () => ({}),
  fetchExternalSessions: fetchSessions,
  patchExternalSessionSettings: patchSettings
}))
vi.mock('@/lib/daemon-client', () => ({ daemonFetch: vi.fn() }))
vi.mock('./ui-shell-store', () => ({ useUiShellStore: {} }))

const daemon: DaemonRuntimeInfo = {
  host: '127.0.0.1',
  port: 3000,
  pid: 1,
  token: 'test-daemon-token',
  startedAt: 0,
  appVersion: '0.14.1'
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

beforeEach(() => {
  patchSettings.mockReset()
  setState({ settingsResponse: original, pendingAccessPolicy: null, settingsSaveFailed: false })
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
    available: true,
    archived: false
  }
}

it('reuses a pending or recently prefetched list and still loads a different filter', async () => {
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
    expect.objectContaining({ group: 'codex' })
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
