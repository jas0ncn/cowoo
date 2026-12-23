import type { DaemonRuntimeInfo, Message } from '@cowoo/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { daemonFetch } from '@/lib/daemon-client'
import { setComposerQuote } from '@/state/composer-quotes'
import { runCancelInquiry, runReplyAboutInquiry } from './woo-private-inquiry-actions'

vi.mock('@/lib/daemon-client', () => ({ daemonFetch: vi.fn() }))
vi.mock('@/state/composer-quotes', () => ({
  quoteMessage: (message: Message) => ({
    messageId: message.id,
    senderName: 'Owner',
    content: message.content
  }),
  setComposerQuote: vi.fn()
}))

const daemon: DaemonRuntimeInfo = {
  pid: 1,
  host: '127.0.0.1',
  port: 41234,
  token: 'test-token-123456',
  startedAt: 1,
  appVersion: '0.17.2'
}

const sampleMessage = {
  id: 'msg-1',
  content: 'Original inquiry request'
} as Message

describe('woo-private-inquiry-actions', () => {
  beforeEach(() => {
    vi.mocked(daemonFetch).mockReset()
    vi.mocked(setComposerQuote).mockReset()
  })

  it('skips setting composer quote and closing when dialog closes or switches while replying', async () => {
    const deferred = Promise.withResolvers<{ message: Message }>()
    vi.mocked(daemonFetch).mockReturnValueOnce(deferred.promise as never)
    const mountedRef = { current: true }
    const activeIdRef = { current: 'inq-1' as string | undefined }
    const busyRef = { current: false }
    const setBusy = vi.fn()
    const closeIfActive = vi.fn()

    const pending = runReplyAboutInquiry({
      daemon,
      activeId: 'inq-1',
      requestId: 'req-1',
      draftKey: 'woo-draft',
      mountedRef,
      activeIdRef,
      busyRef,
      setBusy,
      closeIfActive
    })
    activeIdRef.current = 'inq-2'
    deferred.resolve({ message: sampleMessage })
    await pending

    expect(setComposerQuote).not.toHaveBeenCalled()
    expect(closeIfActive).not.toHaveBeenCalled()
    expect(busyRef.current).toBe(false)
    expect(setBusy).toHaveBeenLastCalledWith(false)
  })

  it('skips setting composer quote and updating state when unmounted while replying', async () => {
    const deferred = Promise.withResolvers<{ message: Message }>()
    vi.mocked(daemonFetch).mockReturnValueOnce(deferred.promise as never)
    const mountedRef = { current: true }
    const activeIdRef = { current: 'inq-1' as string | undefined }
    const busyRef = { current: false }
    const setBusy = vi.fn()
    const closeIfActive = vi.fn()

    const pending = runReplyAboutInquiry({
      daemon,
      activeId: 'inq-1',
      requestId: 'req-1',
      draftKey: 'woo-draft',
      mountedRef,
      activeIdRef,
      busyRef,
      setBusy,
      closeIfActive
    })
    mountedRef.current = false
    deferred.resolve({ message: sampleMessage })
    await pending

    expect(setComposerQuote).not.toHaveBeenCalled()
    expect(closeIfActive).not.toHaveBeenCalled()
    expect(busyRef.current).toBe(false)
    expect(setBusy).toHaveBeenCalledTimes(1)
    expect(setBusy).toHaveBeenCalledWith(true)
  })

  it('blocks duplicate concurrent reply and cancel clicks until the in-flight request settles', async () => {
    const replyDeferred = Promise.withResolvers<{ message: Message }>()
    vi.mocked(daemonFetch).mockReturnValueOnce(replyDeferred.promise as never)
    const mountedRef = { current: true }
    const activeIdRef = { current: 'inq-1' as string | undefined }
    const busyRef = { current: false }
    const setBusy = vi.fn()
    const closeIfActive = vi.fn()
    const refresh = vi.fn()

    const first = runReplyAboutInquiry({
      daemon,
      activeId: 'inq-1',
      requestId: 'req-1',
      draftKey: 'woo-draft',
      mountedRef,
      activeIdRef,
      busyRef,
      setBusy,
      closeIfActive
    })
    const duplicateReply = runReplyAboutInquiry({
      daemon,
      activeId: 'inq-1',
      requestId: 'req-1',
      draftKey: 'woo-draft',
      mountedRef,
      activeIdRef,
      busyRef,
      setBusy,
      closeIfActive
    })
    const duplicateCancel = runCancelInquiry({
      daemon,
      activeId: 'inq-1',
      mountedRef,
      activeIdRef,
      busyRef,
      setBusy,
      closeIfActive,
      refresh
    })

    replyDeferred.resolve({ message: sampleMessage })
    await Promise.all([first, duplicateReply, duplicateCancel])

    expect(daemonFetch).toHaveBeenCalledTimes(1)
    expect(setComposerQuote).toHaveBeenCalledTimes(1)
    expect(closeIfActive).toHaveBeenCalledWith('inq-1')
    expect(refresh).not.toHaveBeenCalled()
  })
})
