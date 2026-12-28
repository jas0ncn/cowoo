import type { DiffQuoteReference } from '@cowoo/shared'
import { create } from 'zustand'

export const EMPTY_DIFF_REFS: readonly DiffQuoteReference[] = []

interface ComposerDiffRefsState {
  refsByDraft: Record<string, DiffQuoteReference[]>
  focusTarget: { draftKey: string; seq: number } | null
  pendingMessageJump: { threadId: string; messageId: string | null; offset?: number } | null
  addDiffRef(draftKey: string, ref: DiffQuoteReference): void
  removeDiffRefs(draftKey: string, refIds: readonly string[]): void
  requestComposerFocus(draftKey: string): void
  jumpToLatest(threadId: string): void
  jumpToMessage(threadId: string, messageId: string, offset?: number): void
  consumeMessageJump(jump: NonNullable<ComposerDiffRefsState['pendingMessageJump']>): boolean
}

function sameDiffRange(a: DiffQuoteReference, b: DiffQuoteReference): boolean {
  return (
    (a.scope ?? 'line') === (b.scope ?? 'line') &&
    (a.label ?? '') === (b.label ?? '') &&
    (a.commitSha ?? '') === (b.commitSha ?? '') &&
    a.repoId === b.repoId &&
    a.path === b.path &&
    a.section === b.section &&
    a.side === b.side &&
    a.startLine === b.startLine &&
    a.endLine === b.endLine
  )
}

export const useComposerDiffRefsStore = create<ComposerDiffRefsState>((set, get) => ({
  refsByDraft: {},
  focusTarget: null,
  pendingMessageJump: null,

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

  jumpToLatest(threadId) {
    set({ pendingMessageJump: { threadId, messageId: null } })
  },

  jumpToMessage(threadId, messageId, offset) {
    set({ pendingMessageJump: { threadId, messageId, offset } })
  },

  consumeMessageJump(jump) {
    if (get().pendingMessageJump !== jump) return false
    set({ pendingMessageJump: null })
    return true
  }
}))
