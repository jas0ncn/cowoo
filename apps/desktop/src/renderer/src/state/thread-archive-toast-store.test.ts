import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const unarchiveThreadMock = vi.fn()

vi.mock('./workspace-store', () => ({
  useWorkspaceStore: {
    getState: () => ({
      unarchiveThread: unarchiveThreadMock
    })
  }
}))

import { useThreadArchiveToastStore } from './thread-archive-toast-store'

const sampleEntry = {
  projectId: 'proj-1',
  threadId: 'thread-1',
  title: 'Test thread',
  previousPinned: false,
  wasActive: true
} as const

describe('thread-archive-toast-store', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    unarchiveThreadMock.mockReset()
    useThreadArchiveToastStore.getState().dismiss()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('auto-dismisses an untouched toast after 5 seconds', () => {
    useThreadArchiveToastStore.getState().showArchived(sampleEntry)
    expect(useThreadArchiveToastStore.getState().toast).toMatchObject({
      threadId: 'thread-1',
      undoing: false,
      error: null
    })

    vi.advanceTimersByTime(5000)
    expect(useThreadArchiveToastStore.getState().toast).toBeNull()
  })

  it('surfaces undo error, stays open for retry, and clears on retry success', async () => {
    unarchiveThreadMock
      .mockRejectedValueOnce(new Error('Daemon unavailable'))
      .mockResolvedValueOnce({} as never)

    useThreadArchiveToastStore.getState().showArchived(sampleEntry)
    await useThreadArchiveToastStore.getState().undo()

    const failedToast = useThreadArchiveToastStore.getState().toast
    expect(failedToast).toMatchObject({
      threadId: 'thread-1',
      undoing: false,
      error: 'Daemon unavailable'
    })

    // Remains visible past the 5s auto-dismiss window so user can read the error and retry.
    vi.advanceTimersByTime(6000)
    expect(useThreadArchiveToastStore.getState().toast?.error).toBe('Daemon unavailable')

    await useThreadArchiveToastStore.getState().undo()
    expect(unarchiveThreadMock).toHaveBeenCalledTimes(2)
    expect(useThreadArchiveToastStore.getState().toast).toBeNull()
  })
})
