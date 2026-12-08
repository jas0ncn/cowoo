import type { Agent } from '@cowoo/shared'
import { afterEach, expect, it, vi } from 'vitest'
import { readEditedComposerDraft, writeComposerDraft } from '@/state/composer-drafts'
import { useComposerSubmit } from './use-composer-submit'

const { setSubmitting } = vi.hoisted(() => ({ setSubmitting: vi.fn() }))
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => [initial, setSubmitting]
}))
vi.mock('@/lib/use-latest-callback', () => ({
  useLatestCallback: (callback: unknown) => callback
}))
vi.mock('@/state/workspace-store', () => ({
  useWorkspaceStore: {
    getState: () => ({
      daemon: { host: '127.0.0.1', port: 3141, token: 'test-token', pid: 1, startedAt: 1 }
    })
  }
}))

afterEach(() => {
  setSubmitting.mockClear()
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
    const clearImages = vi.fn()
    const { submit } = useComposerSubmit({
      projectId: 'project',
      threadId,
      draftKey,
      draft: 'My message',
      activeTarget: { id: 'agent' } as Agent,
      pickerAgents: [],
      images: [],
      canSend: true,
      uploadAll: async () => [],
      clearImages,
      onResetPicker: vi.fn(),
      onSelectFallbackAgent: vi.fn(),
      onError: vi.fn()
    })

    const sending = submit()
    await requested.promise
    expect(setSubmitting.mock.calls).toEqual([[true]])
    expect(readEditedComposerDraft(draftKey)).toBe('My message')

    response.resolve(
      accepted
        ? Response.json({ userMessage: null, agentMessage: null, queuedItems: [] }, { status: 201 })
        : Response.json({ error: 'Send failed' }, { status: 400 })
    )
    await sending

    expect(setSubmitting.mock.calls).toEqual([[true], [false]])
    expect(readEditedComposerDraft(draftKey)).toBe(accepted ? null : 'My message')
    expect(clearImages).toHaveBeenCalledTimes(accepted ? 1 : 0)
  }
)
