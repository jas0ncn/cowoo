import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerAttachmentsStore } from '@/state/composer-attachments-store'
import { appendComposerFolderPaths } from './composer-draft-attachment-sync'
import {
  appendComposerAttachmentFiles,
  hydrateComposerDraftAttachments
} from './use-composer-attachments'

const mockInspectPaths = vi.fn()
const mockReadStoredDraftAttachments = vi.fn(async (_draftKey: string) => [] as unknown[])

vi.mock('./close-draft-pdf-tabs', () => ({
  closeDraftPdfTabs: vi.fn()
}))

vi.mock('@/state/composer-draft-attachments', () => ({
  readStoredDraftAttachments: (draftKey: string) => mockReadStoredDraftAttachments(draftKey),
  writeStoredDraftAttachments: vi.fn(async () => undefined)
}))

vi.mock('./composer-attachment-ingest', async () => {
  const actual = await vi.importActual<typeof import('./composer-attachment-ingest')>(
    './composer-attachment-ingest'
  )
  return {
    ...actual,
    inspectPaths: (...args: unknown[]) => mockInspectPaths(...args)
  }
})

const translate = (_key: string, fallback: string) => fallback

describe('composer attachment races', () => {
  beforeEach(() => {
    mockInspectPaths.mockReset()
    mockReadStoredDraftAttachments.mockReset()
    mockReadStoredDraftAttachments.mockResolvedValue([])
    useComposerAttachmentsStore.setState({
      itemsByDraft: {},
      noticeByDraft: {},
      submittingByDraft: {}
    })
  })

  it('re-reads current store state after await inspectPaths so concurrent removals are not resurrected', async () => {
    const draftKey = 'draft-race'
    const existing = {
      localId: 'old-1',
      kind: 'file' as const,
      name: 'old.txt',
      mimeType: 'text/plain',
      size: 10,
      previewUrl: null,
      dedupKey: 'old.txt:10',
      file: new File(['old'], 'old.txt', { type: 'text/plain' })
    }
    useComposerAttachmentsStore.getState().setItems(draftKey, [existing])

    const deferred = Promise.withResolvers<Map<string, unknown>>()
    mockInspectPaths.mockReturnValue(deferred.promise)

    const appending = appendComposerAttachmentFiles(
      draftKey,
      [
        {
          file: new File(['new'], 'new.txt', { type: 'text/plain' }),
          localPath: '/tmp/new.txt',
          isDirectoryEntry: false
        }
      ],
      translate
    )

    useComposerAttachmentsStore.getState().setItems(draftKey, [])
    deferred.resolve(
      new Map([
        [
          '/tmp/new.txt',
          { path: '/tmp/new.txt', exists: true, kind: 'file', size: 3, parentDir: 'tmp' }
        ]
      ])
    )
    await appending

    expect(
      (useComposerAttachmentsStore.getState().itemsByDraft[draftKey] ?? []).map((item) => item.name)
    ).toEqual(['new.txt'])
  })

  it('re-reads current store state after await inspectPaths in appendComposerFolderPaths', async () => {
    const draftKey = 'draft-folder-race'
    const existing = {
      localId: 'old-1',
      kind: 'file' as const,
      name: 'old.txt',
      mimeType: 'text/plain',
      size: 10,
      previewUrl: null,
      dedupKey: 'old.txt:10',
      file: new File(['old'], 'old.txt', { type: 'text/plain' })
    }
    useComposerAttachmentsStore.getState().setItems(draftKey, [existing])

    const deferred = Promise.withResolvers<Map<string, unknown>>()
    mockInspectPaths.mockReturnValue(deferred.promise)

    const appending = appendComposerFolderPaths(draftKey, ['/tmp/docs'], translate, () => {})
    useComposerAttachmentsStore.getState().setItems(draftKey, [])
    deferred.resolve(
      new Map([
        [
          '/tmp/docs',
          {
            kind: 'directory',
            normalizedPath: '/tmp/docs',
            name: 'docs',
            entryCount: 2,
            entryCountTruncated: false,
            parentDir: 'tmp'
          }
        ]
      ])
    )
    await appending

    expect(
      (useComposerAttachmentsStore.getState().itemsByDraft[draftKey] ?? []).map((item) => item.name)
    ).toEqual(['docs'])
  })

  it('retries draft hydration when an earlier hydration was cancelled before resolving', async () => {
    const draftKey = 'draft-hydrate-cancel-retry'
    const storedAttachment = {
      localId: 'restored-1',
      kind: 'file' as const,
      name: 'notes.txt',
      mimeType: 'text/plain',
      size: 5,
      file: new File(['notes'], 'notes.txt', { type: 'text/plain' })
    }
    const firstDeferred = Promise.withResolvers<unknown[]>()
    const secondDeferred = Promise.withResolvers<unknown[]>()
    mockReadStoredDraftAttachments
      .mockReturnValueOnce(firstDeferred.promise)
      .mockReturnValueOnce(secondDeferred.promise)

    let firstCancelled = false
    const first = hydrateComposerDraftAttachments(
      draftKey,
      () => translate,
      () => firstCancelled
    )
    firstCancelled = true
    firstDeferred.resolve([storedAttachment])
    await first

    expect(useComposerAttachmentsStore.getState().itemsByDraft[draftKey]).toBeUndefined()

    const second = hydrateComposerDraftAttachments(
      draftKey,
      () => translate,
      () => false
    )
    secondDeferred.resolve([storedAttachment])
    await second

    expect(
      (useComposerAttachmentsStore.getState().itemsByDraft[draftKey] ?? []).map((item) => item.name)
    ).toEqual(['notes.txt'])
  })

  it('skips overwriting the store when a concurrent hydration resolves second', async () => {
    const draftKey = 'draft-hydrate-concurrent'
    const firstAttachment = {
      localId: 'restored-first',
      kind: 'file' as const,
      name: 'first.txt',
      mimeType: 'text/plain',
      size: 5,
      file: new File(['first'], 'first.txt', { type: 'text/plain' })
    }
    const secondAttachment = {
      localId: 'restored-second',
      kind: 'file' as const,
      name: 'second.txt',
      mimeType: 'text/plain',
      size: 6,
      file: new File(['second'], 'second.txt', { type: 'text/plain' })
    }
    const firstDeferred = Promise.withResolvers<unknown[]>()
    const secondDeferred = Promise.withResolvers<unknown[]>()
    mockReadStoredDraftAttachments
      .mockReturnValueOnce(firstDeferred.promise)
      .mockReturnValueOnce(secondDeferred.promise)

    const setItemsSpy = vi.spyOn(useComposerAttachmentsStore.getState(), 'setItems')
    const first = hydrateComposerDraftAttachments(
      draftKey,
      () => translate,
      () => false
    )
    const second = hydrateComposerDraftAttachments(
      draftKey,
      () => translate,
      () => false
    )

    firstDeferred.resolve([firstAttachment])
    await first
    secondDeferred.resolve([secondAttachment])
    await second

    expect(setItemsSpy).toHaveBeenCalledTimes(1)
    expect(
      (useComposerAttachmentsStore.getState().itemsByDraft[draftKey] ?? []).map((item) => item.name)
    ).toEqual(['first.txt'])
    setItemsSpy.mockRestore()
  })
})
