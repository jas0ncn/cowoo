import type { ReleaseNotesDocument } from '@cowoo/shared'
import { create } from 'zustand'

export type ReleaseNotesDialogMode = 'startup' | 'manual'

export interface ReleaseNotesDialogState {
  readonly mode: ReleaseNotesDialogMode
  readonly notes: ReleaseNotesDocument
}

interface ReleaseNotesStoreState {
  status: 'idle' | 'loading' | 'ready'
  currentNotes: ReleaseNotesDocument | null
  pendingNotes: ReleaseNotesDocument | null
  dialog: ReleaseNotesDialogState | null
  hydrate(): Promise<void>
  markMainWindowReady(): Promise<void>
  openStartup(): boolean
  markStartupShown(): Promise<void>
  skipStartup(): Promise<void>
  openCurrent(): void
  closeDialog(): void
}

export const useReleaseNotesStore = create<ReleaseNotesStoreState>((set, get) => ({
  status: 'idle',
  currentNotes: null,
  pendingNotes: null,
  dialog: null,

  async hydrate() {
    if (get().status !== 'idle') return
    const bridge = window.cowooDesktop
    if (!bridge) {
      set({ status: 'ready' })
      return
    }
    set({ status: 'loading' })
    try {
      const state = await bridge.getReleaseNotesState()
      set({
        status: 'ready',
        currentNotes: state.current,
        pendingNotes: state.pending
      })
    } catch {
      set({ status: 'ready' })
    }
  },

  async markMainWindowReady() {
    await window.cowooDesktop?.markMainWindowReady().catch(() => undefined)
  },

  openStartup() {
    const { pendingNotes, dialog } = get()
    if (!pendingNotes || dialog) return false
    set({ dialog: { mode: 'startup', notes: pendingNotes } })
    return true
  },

  async markStartupShown() {
    const { dialog, pendingNotes } = get()
    if (!dialog || dialog.mode !== 'startup' || !pendingNotes) return
    set({ pendingNotes: null })
    await window.cowooDesktop?.markReleaseNotesShown().catch(() => false)
  },

  async skipStartup() {
    if (!get().pendingNotes) return
    set({ pendingNotes: null })
    await window.cowooDesktop?.skipPendingReleaseNotes().catch(() => undefined)
  },

  openCurrent() {
    const notes = get().currentNotes
    if (!notes) return
    set({ dialog: { mode: 'manual', notes } })
  },

  closeDialog() {
    set({ dialog: null })
  }
}))
