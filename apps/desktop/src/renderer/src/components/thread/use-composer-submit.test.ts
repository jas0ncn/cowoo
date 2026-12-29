import { WOO_THREAD_ID, type Agent } from '@cowoo/shared'
import { afterEach, expect, it, vi } from 'vitest'
import { addMarkdownComment, useMarkdownComments } from '@/state/markdown-comments'
import { readEditedComposerDraft, writeComposerDraft } from '@/state/composer-drafts'

const storeState = {
  itemsByDraft: {} as Record<string, unknown[]>,
  noticeByDraft: {} as Record<string, unknown>,
  submittingByDraft: {} as Record<string, boolean>
}

const setSubmitting = vi.fn((draftKey: string, value: boolean) => {
  storeState.submittingByDraft[draftKey] = value
})
const setNotice = vi.fn()
const ensureTaskDraftThread = vi.fn(async () => ({ id: 'task-new', projectId: 'project' }))
const finishTaskThreadDraft = vi.fn()
const discardEmptyTaskDraftThread = vi.fn(async () => undefined)

vi.mock('@/state/composer-attachments-store', () => ({
  isPendingFolderAttachment: (item: { kind?: string }) => item.kind === 'folder',
  useComposerAttachmentsStore: Object.assign(
    (selector: (state: typeof storeState) => unknown) => selector(storeState),
    {
      getState: () => ({
        ...storeState,
        setSubmitting,
        setNotice
      })
    }
  )
}))

vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useRef: (current: unknown) => ({ current })
}))
vi.mock('@/lib/use-latest-callback', () => ({
  useLatestCallback: (callback: unknown) => callback
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallback: string) => fallback
  })
}))
vi.mock('@/state/workspace-store', () => ({
  useWorkspaceStore: {
    getState: () => ({
      daemon: { host: '127.0.0.1', port: 3141, token: 'test-token', pid: 1, startedAt: 1 },
      ensureDirectThread: async () => ({ id: 'thread-new' }),
      taskThreadDrafts: {},
      ensureTaskDraftThread,
      finishTaskThreadDraft,
      discardEmptyTaskDraftThread
    })
  }
}))

const { useComposerSubmit } = await import('./use-composer-submit')

afterEach(() => {
  storeState.submittingByDraft = {}
  setSubmitting.mockClear()
  setNotice.mockClear()
  ensureTaskDraftThread.mockClear()
  finishTaskThreadDraft.mockClear()
  discardEmptyTaskDraftThread.mockClear()
  vi.unstubAllGlobals()
})

it.each([true, false])(
  'hides the composer before the POST settles (accepted: %s)',
  async (accepted) => {
    const draftKey = `draft-${accepted}`
    const threadId = `thread-${accepted}`
    vi.stubGlobal('localStorage', { setItem: vi.fn(), removeItem: vi.fn() })
    writeComposerDraft(draftKey, 'My message')
    const response = Promise.withResolvers<Response>()
    const requested = Promise.withResolvers<void>()
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        requested.resolve()
        return response.promise
      })
    )
    const clearAttachments = vi.fn()
    const { submit } = useComposerSubmit({
      projectId: 'project',
      threadId,
      draftKey,
      draft: 'My message',
      recipients: [{ id: 'agent' } as Agent],
      attachments: [],
      canSend: true,
      uploadAll: async () => [],
      clearAttachments,
      onResetPicker: vi.fn(),
      onError: vi.fn()
    })

    const sending = submit()
    await requested.promise
    expect(setSubmitting.mock.calls).toEqual([[draftKey, true]])
    expect(readEditedComposerDraft(draftKey)).toBe('My message')

    response.resolve(
      accepted
        ? Response.json(
            { userMessage: { id: 'sent' }, agentMessage: null, queuedItems: [] },
            { status: 201 }
          )
        : Response.json({ error: 'Send failed' }, { status: 400 })
    )
    await sending

    expect(setSubmitting.mock.calls).toEqual([
      [draftKey, true],
      [draftKey, false]
    ])
    expect(readEditedComposerDraft(draftKey)).toBe(accepted ? null : 'My message')
    expect(clearAttachments).toHaveBeenCalledTimes(accepted ? 1 : 0)
  }
)

it.each([true, false])(
  'submits multiple comments with an empty composer and keeps unsent comments (accepted: %s)',
  async (accepted) => {
    const draftKey = `comments-${accepted}`
    const item = {
      id: 'a',
      path: 'note.md',
      start: 3,
      end: 4,
      quote: '``` @Other',
      comment: 'Explain this'
    }
    addMarkdownComment(draftKey, item)
    addMarkdownComment(draftKey, { ...item, id: 'b', comment: 'Add an example' })
    const fetch = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json(
        accepted ? { userMessage: { id: 'sent' }, agentMessage: null } : { error: 'Failed' },
        { status: accepted ? 201 : 400 }
      )
    )
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('localStorage', { setItem: vi.fn(), removeItem: vi.fn() })
    const { submit } = useComposerSubmit({
      projectId: 'project',
      threadId: draftKey,
      draftKey,
      draft: '',
      proposedMention: '<mention>@Lead</mention> ',
      recipients: [{ id: 'lead' } as Agent],
      attachments: [],
      canSend: true,
      uploadAll: async () => {
        addMarkdownComment(draftKey, { ...item, id: 'late' })
        return []
      },
      clearAttachments: vi.fn(),
      onResetPicker: vi.fn(),
      onError: vi.fn()
    })
    await submit()
    const payload = JSON.parse(String(fetch.mock.calls[0]?.[1].body))
    expect(payload.content).toContain('<mention>@Lead</mention>')
    expect(payload.content).toContain('````cowoo-comment 10\nnote.md:3-4\n\n``` @Other')
    expect(payload.content).toContain('Comment: Explain this')
    expect(payload.content).toContain('Comment: Add an example')
    expect(useMarkdownComments.getState().drafts[draftKey]?.map(({ id }) => id)).toEqual(
      accepted ? ['late'] : ['a', 'b', 'late']
    )
  }
)

it.each(['sent', 'rejected', 'upload-failed'] as const)(
  'handles a task draft first send when %s',
  async (outcome) => {
    const draftKey = `task-draft-${outcome}`
    const requested = Promise.withResolvers<void>()
    const response = Promise.withResolvers<Response>()
    const fetch = vi.fn(() => {
      requested.resolve()
      return response.promise
    })
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('localStorage', { setItem: vi.fn(), removeItem: vi.fn() })
    const draft = '<mention>@Lead</mention> My first message'
    writeComposerDraft(draftKey, draft)
    const onError = vi.fn()
    const { submit } = useComposerSubmit({
      projectId: 'project',
      threadId: '',
      draftKey,
      draft,
      recipients: [{ id: 'agent' } as Agent],
      attachments: [],
      canSend: true,
      uploadAll: async () => {
        if (outcome === 'upload-failed') throw new Error('Upload failed')
        return []
      },
      clearAttachments: vi.fn(),
      onResetPicker: vi.fn(),
      onError
    })
    expect(ensureTaskDraftThread).not.toHaveBeenCalled()
    const sending = submit()
    if (outcome !== 'upload-failed') {
      await requested.promise
      expect(finishTaskThreadDraft).not.toHaveBeenCalled()
      expect(fetch.mock.calls).toHaveLength(1)
      response.resolve(
        outcome === 'sent'
          ? Response.json({ userMessage: { id: 'sent' }, agentMessage: null }, { status: 201 })
          : Response.json({ error: 'Rejected' }, { status: 400 })
      )
    }
    await sending

    expect(ensureTaskDraftThread).toHaveBeenCalledExactlyOnceWith('project')
    expect(finishTaskThreadDraft).toHaveBeenCalledTimes(outcome === 'sent' ? 1 : 0)
    expect(discardEmptyTaskDraftThread).toHaveBeenCalledTimes(outcome === 'upload-failed' ? 1 : 0)
    expect(readEditedComposerDraft(draftKey)).toBe(outcome === 'sent' ? null : draft)
  }
)

it('blocks submission when an invalid folder attachment is present', async () => {
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  const uploadAll = vi.fn(async () => [])
  const { submit } = useComposerSubmit({
    projectId: 'project',
    threadId: 'thread-invalid',
    draftKey: 'draft-invalid',
    draft: 'hello',
    recipients: [{ id: 'agent' } as Agent],
    attachments: [
      {
        localId: 'dir-1',
        kind: 'folder',
        name: 'gone',
        path: '/tmp/gone',
        size: 0,
        previewUrl: null,
        dedupKey: 'folder:/tmp/gone',
        invalid: true
      }
    ],
    canSend: false,
    uploadAll,
    clearAttachments: vi.fn(),
    onResetPicker: vi.fn(),
    onError: vi.fn()
  })

  await submit()
  expect(uploadAll).not.toHaveBeenCalled()
  expect(fetchMock).not.toHaveBeenCalled()
  expect(setNotice).toHaveBeenCalledWith(
    'draft-invalid',
    expect.objectContaining({ level: 'error' })
  )
})

it('skips DELETE orphan cleanup for folder IDs and revalidates folders on 422 disk error', async () => {
  const calls: Array<{ url: string; method?: string }> = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method })
    if (init?.method === 'POST') {
      return Response.json(
        { error: 'Folder "logs" is no longer available on disk.' },
        { status: 422 }
      )
    }
    return Response.json({ ok: true }, { status: 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
  const revalidateFolders = vi.fn(async () => true)
  const { submit } = useComposerSubmit({
    projectId: 'project',
    threadId: 'thread-422',
    draftKey: 'draft-422',
    draft: '',
    recipients: [{ id: 'agent' } as Agent],
    attachments: [
      {
        localId: 'dir-1',
        kind: 'folder',
        name: 'logs',
        path: '/tmp/logs',
        size: 0,
        previewUrl: null,
        dedupKey: 'folder:/tmp/logs'
      }
    ],
    canSend: true,
    uploadAll: async () => [
      {
        id: 'folder-id-1',
        kind: 'folder',
        name: 'logs',
        path: '/tmp/logs'
      },
      {
        id: 'file-id-1',
        kind: 'file',
        name: 'a.txt',
        mimeType: 'text/plain',
        size: 5
      }
    ],
    clearAttachments: vi.fn(),
    revalidateFolders,
    onResetPicker: vi.fn(),
    onError: vi.fn()
  })

  await submit()
  const deleteCalls = calls.filter((call) => call.method === 'DELETE')
  expect(deleteCalls).toHaveLength(1)
  expect(deleteCalls[0]?.url).toContain('/attachments/file-id-1')
  expect(deleteCalls[0]?.url).not.toContain('folder-id-1')
  expect(revalidateFolders).toHaveBeenCalledTimes(1)
})

it('keeps Woo locked across remounts while uploading and sends once via the Woo route', async () => {
  const pending = Promise.withResolvers<[]>()
  const uploadAll = vi.fn(() => pending.promise)
  const onSent = vi.fn()
  const fetch = vi.fn(async () => Response.json({ userMessage: { id: 'sent' } }, { status: 201 }))
  vi.stubGlobal('fetch', fetch)
  vi.stubGlobal('localStorage', { setItem: vi.fn(), removeItem: vi.fn() })
  const mount = () =>
    useComposerSubmit({
      projectId: '',
      threadId: WOO_THREAD_ID,
      draftKey: 'woo-upload',
      draft: 'Review',
      recipients: [],
      attachments: [],
      canSend: true,
      uploadAll,
      clearAttachments: vi.fn(),
      onResetPicker: vi.fn(),
      onError: vi.fn(),
      onSent
    })
  const sending = mount().submit()
  const remounted = mount()
  expect(remounted.isSubmitting).toBe(true)
  const duplicate = remounted.submit()
  pending.resolve([])
  await Promise.all([sending, duplicate])
  expect(uploadAll).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledOnce()
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining('/api/woo/messages'),
    expect.anything()
  )
  expect(onSent).toHaveBeenCalledWith('sent')
  expect(mount().isSubmitting).toBe(false)
})
