import type {
  DaemonRuntimeInfo,
  ExternalSessionAccessPolicy,
  ExternalSessionSettingsResponse,
  SessionTranscriptPage,
  UpdateExternalSessionSettingsInput
} from '@cowoo/shared'
import { create } from 'zustand'
import {
  enqueueExternalSessionSettingsRequest,
  fetchExternalSessionSettings,
  fetchExternalTranscript,
  patchExternalSessionSettings,
  setExternalSessionWatch,
  type ActiveExternalSession
} from './external-sessions-client'
import {
  createExternalSessionsListSlice,
  type ExternalSessionsListSlice
} from './external-sessions-list-slice'
import { useUiShellStore } from './ui-shell-store'

export type { ActiveExternalSession }

export interface ExternalSessionsState extends ExternalSessionsListSlice {
  activeExternalSession: ActiveExternalSession | null
  transcript: SessionTranscriptPage | null
  transcriptLoading: boolean
  loadingOlder: boolean
  transcriptError: string | null
  hasUnseenUpdate: boolean
  settingsResponse: ExternalSessionSettingsResponse | null
  settingsScanStatus: 'idle' | 'scanning' | 'failed'
  pendingAccessPolicy: ExternalSessionAccessPolicy | null
  settingsSaveFailed: boolean
  openExternalSession(daemon: DaemonRuntimeInfo, target: ActiveExternalSession): Promise<void>
  closeExternalSession(daemon: DaemonRuntimeInfo | null): void
  refreshActiveTranscript(daemon: DaemonRuntimeInfo, silent?: boolean): Promise<void>
  loadOlderTurns(daemon: DaemonRuntimeInfo): Promise<void>
  markUpdateSeen(): void
  notifyExternalSessionUpdated(
    daemon: DaemonRuntimeInfo | null,
    source: ActiveExternalSession['source'],
    sessionId: string,
    atBottom: boolean
  ): void
  loadSettings(daemon: DaemonRuntimeInfo): Promise<void>
  updateSettings(
    daemon: DaemonRuntimeInfo,
    patch: UpdateExternalSessionSettingsInput
  ): Promise<boolean>
}

let policyRevision = 0

export const useExternalSessionsStore = create<ExternalSessionsState>((set, get, store) => ({
  ...createExternalSessionsListSlice(set, get, store),
  activeExternalSession: null,
  transcript: null,
  transcriptLoading: false,
  loadingOlder: false,
  transcriptError: null,
  hasUnseenUpdate: false,
  settingsResponse: null,
  settingsScanStatus: 'idle',
  pendingAccessPolicy: null,
  settingsSaveFailed: false,

  async openExternalSession(daemon, target) {
    useUiShellStore.getState().setWorkspaceView('chat')
    const prev = get().activeExternalSession
    if (prev && (prev.source !== target.source || prev.sessionId !== target.sessionId)) {
      setExternalSessionWatch(daemon, prev.source, prev.sessionId, false)
    }
    set({
      activeExternalSession: target,
      transcript: null,
      transcriptLoading: true,
      transcriptError: null,
      hasUnseenUpdate: false
    })
    try {
      const page = await fetchExternalTranscript(daemon, target.source, target.sessionId)
      if (get().activeExternalSession?.sessionId === target.sessionId) {
        set({
          transcript: page,
          transcriptLoading: false,
          activeExternalSession: { ...target, title: page.summary.title }
        })
        setExternalSessionWatch(daemon, target.source, target.sessionId, true)
        globalThis.window?.cowooDesktop?.recordUsage({
          name: 'external_session_opened',
          source: target.source
        } as const)
      }
    } catch (error) {
      set({
        transcriptLoading: false,
        transcriptError: error instanceof Error ? error.message : String(error)
      })
    }
  },

  closeExternalSession(daemon) {
    const prev = get().activeExternalSession
    if (prev && daemon) setExternalSessionWatch(daemon, prev.source, prev.sessionId, false)
    set({
      activeExternalSession: null,
      transcript: null,
      transcriptLoading: false,
      transcriptError: null,
      hasUnseenUpdate: false
    })
  },

  async refreshActiveTranscript(daemon, silent = false) {
    const active = get().activeExternalSession
    if (!active) return
    if (!silent) set({ transcriptLoading: true, transcriptError: null })
    try {
      const page = await fetchExternalTranscript(daemon, active.source, active.sessionId)
      if (get().activeExternalSession?.sessionId === active.sessionId) {
        set({ transcript: page, transcriptLoading: false, hasUnseenUpdate: false })
      }
    } catch (error) {
      if (!silent) {
        set({
          transcriptLoading: false,
          transcriptError: error instanceof Error ? error.message : String(error)
        })
      }
    }
  },

  async loadOlderTurns(daemon) {
    const active = get().activeExternalSession
    const current = get().transcript
    if (!active || !current?.hasMoreOlder || current.oldestTurnIndex === null) return
    set({ loadingOlder: true })
    try {
      const older = await fetchExternalTranscript(daemon, active.source, active.sessionId, {
        beforeTurn: current.oldestTurnIndex
      })
      if (get().activeExternalSession?.sessionId === active.sessionId) {
        set({
          transcript: {
            ...current,
            turns: [...older.turns, ...current.turns],
            hasMoreOlder: older.hasMoreOlder,
            oldestTurnIndex: older.oldestTurnIndex
          },
          loadingOlder: false
        })
      }
    } catch {
      set({ loadingOlder: false })
    }
  },

  markUpdateSeen: () => set({ hasUnseenUpdate: false }),

  notifyExternalSessionUpdated(daemon, source, sessionId, atBottom) {
    const active = get().activeExternalSession
    if (!active || active.source !== source || active.sessionId !== sessionId) return
    if (atBottom && daemon) void get().refreshActiveTranscript(daemon, true)
    else set({ hasUnseenUpdate: true })
  },

  loadSettings(daemon) {
    set({ settingsScanStatus: 'scanning' })
    return enqueueExternalSessionSettingsRequest(() =>
      fetchExternalSessionSettings(daemon).then(
        (settingsResponse) => {
          set({ settingsResponse, settingsScanStatus: 'idle' })
          const state = get()
          const hasCache =
            state.viewMode === 'by_project'
              ? state.groupedSessions != null
              : state.externalSessions != null
          if (hasCache) void state.loadExternalSessions(daemon, { refresh: false, silent: true })
        },
        () => set({ settingsScanStatus: 'failed' })
      )
    )
  },

  updateSettings(daemon, patch) {
    const revision = patch.accessPolicy ? ++policyRevision : null
    const request = enqueueExternalSessionSettingsRequest(async () => {
      try {
        const updated = await patchExternalSessionSettings(daemon, patch)
        set((state) => {
          const sources = updated.sources ?? state.settingsResponse?.sources
          return {
            settingsResponse: sources ? { settings: updated.settings, sources } : null,
            ...(revision === policyRevision ? { pendingAccessPolicy: null } : {})
          }
        })
        return true
      } catch {
        if (revision !== null && revision !== policyRevision) return false
        set({
          settingsSaveFailed: true,
          ...(revision !== null ? { pendingAccessPolicy: null } : {})
        })
        return false
      }
    })
    set({
      settingsSaveFailed: false,
      ...(patch.accessPolicy ? { pendingAccessPolicy: patch.accessPolicy } : {})
    })
    return request
  }
}))
