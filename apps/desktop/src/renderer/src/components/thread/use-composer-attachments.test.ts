import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useComposerAttachmentsStore } from '@/state/composer-attachments-store'
import { appendComposerAttachmentFiles } from './use-composer-attachments'

const mockInspectPaths = vi.fn()

vi.mock('@/state/composer-draft-attachments', () => ({
  readStoredDraftAttachments: vi.fn(async () => []),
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

describe('appendComposerAttachmentFiles', () => {
  beforeEach(() => {
    mockInspectPaths.mockReset()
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

    // User clears or removes the previous attachment while inspectPaths is in flight.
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

    const names = (useComposerAttachmentsStore.getState().itemsByDraft[draftKey] ?? []).map(
      (item) => item.name
    )
    expect(names).toEqual(['new.txt'])
  })
})
