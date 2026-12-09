import type { FileManagerOpenErrorCode } from '@cowoo/shared'
import { create } from 'zustand'

export interface FileManagerErrorToastState {
  readonly id: number
  readonly code: FileManagerOpenErrorCode
  readonly path: string
}

interface FileManagerToastStore {
  toast: FileManagerErrorToastState | null
  showError: (code: FileManagerOpenErrorCode, path: string) => void
  dismiss: () => void
}

const AUTO_DISMISS_MS = 3000

let nextToastId = 0
let dismissTimer: ReturnType<typeof setTimeout> | null = null

function clearDismissTimer(): void {
  if (dismissTimer !== null) {
    clearTimeout(dismissTimer)
    dismissTimer = null
  }
}

export const useFileManagerToastStore = create<FileManagerToastStore>((set) => ({
  toast: null,
  showError: (code, path) => {
    clearDismissTimer()
    const id = ++nextToastId
    set({ toast: { id, code, path } })
    dismissTimer = setTimeout(() => {
      dismissTimer = null
      set((state) => (state.toast?.id === id ? { toast: null } : state))
    }, AUTO_DISMISS_MS)
  },
  dismiss: () => {
    clearDismissTimer()
    set({ toast: null })
  }
}))
