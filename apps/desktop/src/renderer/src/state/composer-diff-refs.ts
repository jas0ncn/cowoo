import type { DiffQuoteReference } from '@cowoo/shared'
import { create } from 'zustand'

export const EMPTY_DIFF_REFS: readonly DiffQuoteReference[] = []

interface ComposerDiffRefsState {
  refsByDraft: Record<string, DiffQuoteReference[]>
  focusTarget: { draftKey: string; seq: number } | null
  highlightedMessage: { threadId: string; messageId: string; seq: number } | null
  addDiffRef(draftKey: string, ref: DiffQuoteReference): void
  removeDiffRefs(draftKey: string, refIds: readonly string[]): void
  requestComposerFocus(draftKey: string): void
  jumpToMessage(threadId: string, messageId: string): void
}

function sameDiffRange(a: DiffQuoteReference, b: DiffQuoteReference): boolean {
  return (
    (a.scope ?? 'line') === (b.scope ?? 'line') &&
    (a.label ?? '') === (b.label ?? '') &&
    a.repoId === b.repoId &&
    a.path === b.path &&
    a.section === b.section &&
    a.side === b.side &&
    a.startLine === b.startLine &&
    a.endLine === b.endLine
  )
}

export const useComposerDiffRefsStore = create<ComposerDiffRefsState>((set) => ({
  refsByDraft: {},
  focusTarget: null,
  highlightedMessage: null,

  addDiffRef(draftKey, ref) {
    set((state) => {
      const prev = state.refsByDraft[draftKey] ?? []
      if (prev.some((item) => sameDiffRange(item, ref))) return state
      return {
        refsByDraft: { ...state.refsByDraft, [draftKey]: [...prev, ref].slice(-50) }
      }
    })
  },

  removeDiffRefs(draftKey, refIds) {
    if (refIds.length === 0) return
    set((state) => {
      const prev = state.refsByDraft[draftKey]
      if (!prev) return state
      return {
        refsByDraft: {
          ...state.refsByDraft,
          [draftKey]: prev.filter((item) => !refIds.includes(item.id))
        }
      }
    })
  },

  requestComposerFocus(draftKey) {
    set((state) => ({
      focusTarget: { draftKey, seq: (state.focusTarget?.seq ?? 0) + 1 }
    }))
  },

  jumpToMessage(threadId, messageId) {
    set((state) => ({
      highlightedMessage: {
        threadId,
        messageId,
        seq: (state.highlightedMessage?.seq ?? 0) + 1
      }
    }))
  }
}))
