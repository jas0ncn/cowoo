import type { Agent } from '@cowoo/shared'
import { afterEach, expect, it, vi } from 'vitest'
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

vi.mock('@/state/composer-attachments-store', () => ({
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
      ensureDirectThread: async () => ({ id: 'thread-new' })
    })
  }
}))

const { useComposerSubmit } = await import('./use-composer-submit')

afterEach(() => {
  storeState.submittingByDraft = {}
  setSubmitting.mockClear()
  setNotice.mockClear()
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
        ? Response.json({ userMessage: null, agentMessage: null, queuedItems: [] }, { status: 201 })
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
