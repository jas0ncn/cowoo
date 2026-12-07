import type { DiffQuoteReference } from '@cowoo/shared'
import { create } from 'zustand'
import type { DiffRoutingOption } from '@/components/git-review/diff-selection-routing'

export interface PendingScopeAsk {
  readonly projectId: string
  readonly threadId: string
  readonly quotes: DiffQuoteReference[]
  readonly routingOptions: DiffRoutingOption[]
}

interface GitReviewAskState {
  readonly pendingAsk: PendingScopeAsk | null
  readonly addedToast: string | null
  openScopeAsk(ask: PendingScopeAsk): void
  closeScopeAsk(): void
  showAddedToast(target: string): void
}

let toastTimer: ReturnType<typeof setTimeout> | null = null

export const useGitReviewAskStore = create<GitReviewAskState>((set) => ({
  pendingAsk: null,
  addedToast: null,

  openScopeAsk(ask) {
    set({ pendingAsk: ask })
  },

  closeScopeAsk() {
    set({ pendingAsk: null })
  },

  showAddedToast(target) {
    if (toastTimer) clearTimeout(toastTimer)
    set({ addedToast: target })
    toastTimer = setTimeout(() => {
      set((state) => (state.addedToast === target ? { addedToast: null } : state))
    }, 2200)
  }
}))
