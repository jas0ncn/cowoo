import { create } from 'zustand'

export type ComposerNoticeLevel = 'info' | 'warning' | 'error'

export interface ComposerNotice {
  readonly level: ComposerNoticeLevel
  readonly summary: string
  readonly details?: readonly string[]
}

export interface PendingComposerFileAttachment {
  readonly localId: string
  readonly kind: 'image' | 'file'
  readonly file: Blob
  readonly previewUrl: string | null
  readonly name: string
  readonly mimeType: string
  readonly size: number
  readonly dedupKey: string
  readonly sourceHint?: string
  readonly localPath?: string
  readonly parentDir?: string
}

export interface PendingComposerFolderAttachment {
  readonly localId: string
  readonly kind: 'folder'
  readonly name: string
  readonly path: string
  readonly size: 0
  readonly previewUrl: null
  readonly dedupKey: string
  readonly entryCount?: number
  readonly entryCountTruncated?: boolean
  readonly parentDir?: string
  readonly sourceHint?: string
  readonly isSymlink?: boolean
  readonly resolvedPath?: string
  readonly invalid?: boolean
}

export type PendingComposerAttachment =
  | PendingComposerFileAttachment
  | PendingComposerFolderAttachment

export function isPendingFolderAttachment(
  item: PendingComposerAttachment
): item is PendingComposerFolderAttachment {
  return item.kind === 'folder'
}

interface ComposerAttachmentsState {
  readonly itemsByDraft: Record<string, PendingComposerAttachment[]>
  readonly noticeByDraft: Record<string, ComposerNotice | null>
  readonly submittingByDraft: Record<string, boolean>
  setItems(draftKey: string, items: PendingComposerAttachment[]): void
  setNotice(draftKey: string, notice: ComposerNotice | null): void
  setSubmitting(draftKey: string, submitting: boolean): void
}

export const EMPTY_ATTACHMENTS: readonly PendingComposerAttachment[] = []

export const useComposerAttachmentsStore = create<ComposerAttachmentsState>((set) => ({
  itemsByDraft: {},
  noticeByDraft: {},
  submittingByDraft: {},
  setItems: (draftKey, items) =>
    set((state) => ({ itemsByDraft: { ...state.itemsByDraft, [draftKey]: items } })),
  setNotice: (draftKey, notice) =>
    set((state) => ({ noticeByDraft: { ...state.noticeByDraft, [draftKey]: notice } })),
  setSubmitting: (draftKey, submitting) =>
    set((state) => ({
      submittingByDraft: { ...state.submittingByDraft, [draftKey]: submitting }
    }))
}))
