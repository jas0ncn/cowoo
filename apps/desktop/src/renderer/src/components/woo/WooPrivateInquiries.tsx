import type { Message, PrivateInquiryRecord, PrivateInquirySummary } from '@cowoo/shared'
import { WOO_THREAD_ID, formatThreadLink } from '@cowoo/shared'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConversationThreadLink } from '@/components/thread/ConversationThreadLink'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { daemonFetch } from '@/lib/daemon-client'
import { composerDraftKey } from '@/state/composer-drafts'
import { setComposerQuote, quoteMessage } from '@/state/composer-quotes'
import { useThreadMessagesStore } from '@/state/thread-messages-store'
import { useWorkspaceStore } from '@/state/workspace-store'

const draftKey = composerDraftKey('', WOO_THREAD_ID)

export function WooPrivateInquiries() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [items, setItems] = useState<PrivateInquirySummary[]>([])
  const [record, setRecord] = useState<PrivateInquiryRecord>()
  const lastReply = useThreadMessagesStore(
    (s) =>
      s.messagesByThread[WOO_THREAD_ID]?.findLast(
        (message) => message.senderType === 'agent' && message.status === 'done'
      )?.id
  )
  const requestId = items.find(
    (item) => item.coordinationId === record?.coordinationId
  )?.requestMessageId

  const refresh = useCallback(
    (isCancelled?: () => boolean) => {
      if (!daemon) return
      void daemonFetch<{ inquiries: PrivateInquirySummary[] }>(daemon, '/api/woo/private-inquiries')
        .then((r) => {
          if (!isCancelled?.()) setItems(r.inquiries)
        })
        .catch(() => {
          if (!isCancelled?.()) setItems([])
        })
    },
    [daemon]
  )
  useEffect(() => {
    let cancelled = false
    refresh(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [refresh, lastReply])

  if (items.length === 0) return null

  const open = (item: PrivateInquirySummary) => {
    if (!daemon) return
    void daemonFetch<PrivateInquiryRecord>(
      daemon,
      `/api/woo/private-inquiries/${item.coordinationId}`
    )
      .then(setRecord)
      .catch(() => undefined)
  }

  // Replies go only to Woo: quote the original request in the Woo composer.
  const replyAboutThis = async () => {
    if (!daemon || !requestId) return
    try {
      const { message } = await daemonFetch<{ message: Message }>(
        daemon,
        `/api/woo/messages/${requestId}`
      )
      setComposerQuote(draftKey, quoteMessage(message))
      setRecord(undefined)
    } catch {
      // Leave dialog open on transient daemon errors.
    }
  }

  const cancel = async () => {
    if (!daemon || !record) return
    try {
      await daemonFetch(daemon, `/api/woo/private-inquiries/${record.coordinationId}/cancel`, {
        method: 'POST'
      })
      setRecord(undefined)
      refresh()
    } catch {
      // Leave dialog open on transient daemon errors.
    }
  }

  return (
    <div className="flex min-h-0 flex-col gap-1 overflow-y-auto p-3 pt-0">
      <span className="text-xs text-muted-foreground">
        {t('woo.inquiries.title', 'Verification records')}
      </span>
      {items.map((item) => (
        <Button
          key={item.coordinationId}
          size="xs"
          variant="ghost"
          className="justify-between"
          onClick={() => open(item)}
        >
          <span>{new Date(item.createdAt).toLocaleDateString()}</span>
          <span className="text-muted-foreground">
            {t(`woo.inquiries.state.${item.state}`, item.state)}
          </span>
        </Button>
      ))}
      <Dialog open={Boolean(record)} onOpenChange={(next) => !next && setRecord(undefined)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('woo.inquiries.title', 'Verification records')}</DialogTitle>
            <DialogDescription>
              {t(
                'woo.inquiries.visibility',
                'Visible only to you and Woo. Not shared with project threads or groups.'
              )}
            </DialogDescription>
          </DialogHeader>
          <ol className="flex max-h-96 flex-col gap-3 overflow-y-auto text-sm">
            {record?.entries.map((entry) => (
              <li key={entry.messageId} className="rounded-md border border-border p-2">
                <div className="text-xs text-muted-foreground">
                  {new Date(entry.createdAt).toLocaleString()} · {entry.senderName} →{' '}
                  {entry.recipientName} ·{' '}
                  {t(`woo.inquiries.exchange.${entry.exchangeState}`, entry.exchangeState)}
                  {entry.late ? ` · ${t('woo.inquiries.late', 'late, not delivered')}` : ''}
                </div>
                <p className="mt-1 whitespace-pre-wrap">{entry.content}</p>
                {entry.reason && (
                  <p className="mt-1 text-xs text-muted-foreground">{entry.reason}</p>
                )}
                {entry.sourceThreadIds.length > 0 && (
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-muted-foreground">
                      {t('woo.inquiries.sources', 'Sources')}
                    </span>
                    {entry.sourceThreadIds.map((threadId) => (
                      <ConversationThreadLink
                        key={threadId}
                        href={formatThreadLink(entry.projectId, threadId)}
                      >
                        {threadId.slice(0, 8)}
                      </ConversationThreadLink>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ol>
          <div className="flex justify-end gap-2">
            {record?.state === 'active' && (
              <Button variant="outline" onClick={() => void cancel()}>
                {t('woo.inquiries.cancel', 'Cancel inquiry')}
              </Button>
            )}
            {requestId && (
              <Button onClick={() => void replyAboutThis()}>
                {t('woo.inquiries.reply', 'Reply about this')}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
