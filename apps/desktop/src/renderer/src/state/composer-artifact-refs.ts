import type { ArtifactSelectionRef } from '@cowoo/shared'
import { create } from 'zustand'

export interface PendingArtifactSelection {
  readonly ref: ArtifactSelectionRef
  readonly previewBlob?: Blob
  readonly previewUrl?: string
  readonly maskBlob?: Blob
  readonly endFrameBlob?: Blob
}

const MAX_SELECTIONS_PER_DRAFT = 15
export const EMPTY_ARTIFACT_SELECTIONS: readonly PendingArtifactSelection[] = Object.freeze([])

function selectionDedupKey(ref: ArtifactSelectionRef): string {
  switch (ref.kind) {
    case 'image-region':
      return `${ref.kind}:${ref.artifactPath}:${ref.shape}:${ref.bboxPx.x},${ref.bboxPx.y},${ref.bboxPx.w},${ref.bboxPx.h}`
    case 'video-range': {
      const bbox = ref.bboxPx
        ? `:${ref.bboxPx.x},${ref.bboxPx.y},${ref.bboxPx.w},${ref.bboxPx.h}`
        : ''
      const frame = ref.frameTimeSec !== undefined ? `@${ref.frameTimeSec.toFixed(2)}` : ''
      return `${ref.kind}:${ref.artifactPath}:${ref.mode}:${ref.startSec.toFixed(2)}-${ref.endSec?.toFixed(2) ?? ''}${frame}${bbox}`
    }
    case 'table-range':
      return `${ref.kind}:${ref.artifactPath}:${ref.rangeLabel}`
    case 'text-range':
      return `${ref.kind}:${ref.artifactPath}:${ref.startLine}-${ref.endLine}`
    case 'html-element':
      return `${ref.kind}:${ref.artifactPath}:${ref.selector}`
    case 'file':
      return `${ref.kind}:${ref.artifactPath}`
  }
}

function revokePreview(item: PendingArtifactSelection): void {
  if (item.previewUrl?.startsWith('blob:')) {
    URL.revokeObjectURL(item.previewUrl)
  }
}

interface ComposerArtifactRefsState {
  refsByDraft: Record<string, PendingArtifactSelection[]>
  addSelection(draftKey: string, item: Omit<PendingArtifactSelection, 'previewUrl'>): void
  removeSelections(draftKey: string, ids: readonly string[]): void
  clearSelections(draftKey: string): void
}

export const useComposerArtifactRefsStore = create<ComposerArtifactRefsState>((set) => ({
  refsByDraft: {},

  addSelection(draftKey, item) {
    const previewUrl = item.previewBlob ? URL.createObjectURL(item.previewBlob) : undefined
    const entry: PendingArtifactSelection = { ...item, ...(previewUrl ? { previewUrl } : {}) }
    const dedup = selectionDedupKey(entry.ref)

    set((state) => {
      const current = state.refsByDraft[draftKey] ?? []
      const existingIndex = current.findIndex((x) => selectionDedupKey(x.ref) === dedup)
      if (existingIndex !== -1) {
        revokePreview(current[existingIndex]!)
        const replaced = current.map((x, idx) => (idx === existingIndex ? entry : x))
        return { refsByDraft: { ...state.refsByDraft, [draftKey]: replaced } }
      }
      const next = [...current, entry]
      while (next.length > MAX_SELECTIONS_PER_DRAFT) {
        const evicted = next.shift()
        if (evicted) revokePreview(evicted)
      }
      return { refsByDraft: { ...state.refsByDraft, [draftKey]: next } }
    })
  },

  removeSelections(draftKey, ids) {
    if (ids.length === 0) return
    const drop = new Set(ids)
    set((state) => {
      const current = state.refsByDraft[draftKey]
      if (!current?.length) return state
      const remaining: PendingArtifactSelection[] = []
      for (const item of current) {
        if (drop.has(item.ref.id)) revokePreview(item)
        else remaining.push(item)
      }
      if (remaining.length === 0) {
        const { [draftKey]: _removed, ...rest } = state.refsByDraft
        return { refsByDraft: rest }
      }
      return { refsByDraft: { ...state.refsByDraft, [draftKey]: remaining } }
    })
  },

  clearSelections(draftKey) {
    set((state) => {
      const current = state.refsByDraft[draftKey]
      if (!current?.length) return state
      for (const item of current) revokePreview(item)
      const { [draftKey]: _removed, ...rest } = state.refsByDraft
      return { refsByDraft: rest }
    })
  }
}))
