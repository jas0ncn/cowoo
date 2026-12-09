import { create } from 'zustand'
import { useWorkspaceStore } from './workspace-store'

export interface ThreadArchiveToastState {
  readonly id: number
  readonly projectId: string
  readonly threadId: string
  readonly title: string
  readonly previousPinned: boolean
  readonly wasActive: boolean
  readonly undoing: boolean
}

interface ThreadArchiveToastStore {
  toast: ThreadArchiveToastState | null
  showArchived: (entry: Omit<ThreadArchiveToastState, 'id' | 'undoing'>) => void
  undo: () => Promise<void>
  dismiss: () => void
  dismissIfThread: (threadId: string) => void
}

const AUTO_DISMISS_MS = 5000

let nextToastId = 0
let dismissTimer: ReturnType<typeof setTimeout> | null = null

function clearDismissTimer(): void {
  if (dismissTimer !== null) {
    clearTimeout(dismissTimer)
    dismissTimer = null
  }
}

export const useThreadArchiveToastStore = create<ThreadArchiveToastStore>((set, get) => ({
  toast: null,

  showArchived(entry) {
    clearDismissTimer()
    const id = ++nextToastId
    set({ toast: { ...entry, id, undoing: false } })
    dismissTimer = setTimeout(() => {
      dismissTimer = null
      set((state) => (state.toast?.id === id ? { toast: null } : state))
    }, AUTO_DISMISS_MS)
  },

  async undo() {
    const current = get().toast
    if (!current || current.undoing) return
    clearDismissTimer()
    set({ toast: { ...current, undoing: true } })
    try {
      await useWorkspaceStore
        .getState()
        .unarchiveThread(
          { id: current.threadId, projectId: current.projectId },
          { restorePinned: current.previousPinned, select: current.wasActive }
        )
      set((state) => (state.toast?.id === current.id ? { toast: null } : state))
    } catch {
      set((state) =>
        state.toast?.id === current.id ? { toast: { ...state.toast, undoing: false } } : state
      )
    }
  },

  dismiss() {
    clearDismissTimer()
    set({ toast: null })
  },

  dismissIfThread(threadId) {
    if (get().toast?.threadId !== threadId) return
    clearDismissTimer()
    set({ toast: null })
  }
}))
