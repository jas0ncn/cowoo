import type { DaemonRuntimeInfo, Message } from '@cowoo/shared'
import { daemonFetch } from '@/lib/daemon-client'
import { quoteMessage, setComposerQuote } from '@/state/composer-quotes'

export interface InquiryActionContext {
  readonly daemon: DaemonRuntimeInfo | null
  readonly activeId: string | undefined
  readonly mountedRef: { current: boolean }
  readonly activeIdRef: { current: string | undefined }
  readonly busyRef: { current: boolean }
  readonly setBusy: (busy: boolean) => void
  readonly closeIfActive: (expectedId: string) => void
}

export async function runReplyAboutInquiry(
  ctx: InquiryActionContext & {
    readonly requestId: string | null | undefined
    readonly draftKey: string
  }
): Promise<void> {
  const { daemon, activeId, requestId, draftKey } = ctx
  if (!daemon || !requestId || !activeId || ctx.busyRef.current) return
  ctx.busyRef.current = true
  ctx.setBusy(true)
  try {
    const { message } = await daemonFetch<{ message: Message }>(
      daemon,
      `/api/woo/messages/${requestId}`
    )
    if (!ctx.mountedRef.current || ctx.activeIdRef.current !== activeId) return
    setComposerQuote(draftKey, quoteMessage(message))
    ctx.closeIfActive(activeId)
  } catch {
    // Leave dialog open on transient daemon errors.
  } finally {
    ctx.busyRef.current = false
    if (ctx.mountedRef.current) ctx.setBusy(false)
  }
}

export async function runCancelInquiry(
  ctx: InquiryActionContext & { readonly refresh: () => void }
): Promise<void> {
  const { daemon, activeId, refresh } = ctx
  if (!daemon || !activeId || ctx.busyRef.current) return
  ctx.busyRef.current = true
  ctx.setBusy(true)
  try {
    await daemonFetch(daemon, `/api/woo/private-inquiries/${activeId}/cancel`, {
      method: 'POST'
    })
    if (!ctx.mountedRef.current) return
    ctx.closeIfActive(activeId)
    refresh()
  } catch {
    // Leave dialog open on transient daemon errors.
  } finally {
    ctx.busyRef.current = false
    if (ctx.mountedRef.current) ctx.setBusy(false)
  }
}
