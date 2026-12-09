import type { FileManagerOpenErrorCode, LocalHtmlBrowserOpenErrorCode } from '@cowoo/shared'
import { create } from 'zustand'

export type FileManagerToastPayload =
  | {
      readonly id: number
      readonly kind: 'file_manager_error'
      readonly code: FileManagerOpenErrorCode
      readonly path: string
    }
  | {
      readonly id: number
      readonly kind: 'html_browser_error'
      readonly code: LocalHtmlBrowserOpenErrorCode
      readonly path: string
    }
  | {
      readonly id: number
      readonly kind: 'html_browser_dirty'
      readonly path: string
    }

interface FileManagerToastStore {
  toast: FileManagerToastPayload | null
  showError: (code: FileManagerOpenErrorCode, path: string) => void
  showHtmlBrowserError: (code: LocalHtmlBrowserOpenErrorCode, path: string) => void
  showHtmlBrowserDirty: (path: string) => void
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

export const useFileManagerToastStore = create<FileManagerToastStore>((set) => {
  function pushToast(build: (id: number) => FileManagerToastPayload) {
    clearDismissTimer()
    const id = ++nextToastId
    set({ toast: build(id) })
    dismissTimer = setTimeout(() => {
      dismissTimer = null
      set((state) => (state.toast?.id === id ? { toast: null } : state))
    }, AUTO_DISMISS_MS)
  }

  return {
    toast: null,
    showError: (code, path) => pushToast((id) => ({ id, kind: 'file_manager_error', code, path })),
    showHtmlBrowserError: (code, path) =>
      pushToast((id) => ({ id, kind: 'html_browser_error', code, path })),
    showHtmlBrowserDirty: (path) => pushToast((id) => ({ id, kind: 'html_browser_dirty', path })),
    dismiss: () => {
      clearDismissTimer()
      set({ toast: null })
    }
  }
})
