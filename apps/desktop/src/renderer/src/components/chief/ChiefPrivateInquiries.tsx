import type { Message, PrivateInquiryRecord, PrivateInquirySummary } from '@cowoo/shared'
import { CHIEF_THREAD_ID, formatThreadLink } from '@cowoo/shared'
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

const draftKey = composerDraftKey('', CHIEF_THREAD_ID)

export function ChiefPrivateInquiries() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [items, setItems] = useState<PrivateInquirySummary[]>([])
  const [record, setRecord] = useState<PrivateInquiryRecord>()
  const lastReply = useThreadMessagesStore(
    (s) =>
      s.messagesByThread[CHIEF_THREAD_ID]?.findLast(
        (message) => message.senderType === 'agent' && message.status === 'done'
      )?.id
  )
  const requestId = items.find(
    (item) => item.coordinationId === record?.coordinationId
  )?.requestMessageId

  const refresh = useCallback(() => {
    if (!daemon) return
    void daemonFetch<{ inquiries: PrivateInquirySummary[] }>(daemon, '/api/chief/private-inquiries')
      .then((r) => setItems(r.inquiries))
      .catch(() => setItems([]))
  }, [daemon])
  useEffect(() => {
    refresh()
  }, [refresh, lastReply])

  if (items.length === 0) return null

  const open = (item: PrivateInquirySummary) => {
    if (!daemon) return
    void daemonFetch<PrivateInquiryRecord>(
      daemon,
      `/api/chief/private-inquiries/${item.coordinationId}`
    ).then(setRecord)
  }

  // Replies go only to Chief: quote the original request in the Chief composer.
  const replyAboutThis = async () => {
    if (!daemon || !requestId) return
    const { message } = await daemonFetch<{ message: Message }>(
      daemon,
      `/api/chief/messages/${requestId}`
    )
    setComposerQuote(draftKey, quoteMessage(message))
    setRecord(undefined)
  }

  const cancel = async () => {
    if (!daemon || !record) return
    await daemonFetch(daemon, `/api/chief/private-inquiries/${record.coordinationId}/cancel`, {
      method: 'POST'
    })
    setRecord(undefined)
    refresh()
  }

  return (
    <div className="flex min-h-0 flex-col gap-1 overflow-y-auto p-3 pt-0">
      <span className="text-xs text-muted-foreground">
        {t('chief.inquiries.title', 'Verification records')}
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
            {t(`chief.inquiries.state.${item.state}`, item.state)}
          </span>
        </Button>
      ))}
      <Dialog open={Boolean(record)} onOpenChange={(next) => !next && setRecord(undefined)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{t('chief.inquiries.title', 'Verification records')}</DialogTitle>
            <DialogDescription>
              {t(
                'chief.inquiries.visibility',
                'Visible only to you and Chief. Not shared with project threads or groups.'
              )}
            </DialogDescription>
          </DialogHeader>
          <ol className="flex max-h-96 flex-col gap-3 overflow-y-auto text-sm">
            {record?.entries.map((entry) => (
              <li key={entry.messageId} className="rounded-md border border-border p-2">
                <div className="text-xs text-muted-foreground">
                  {new Date(entry.createdAt).toLocaleString()} · {entry.senderName} →{' '}
                  {entry.recipientName} ·{' '}
                  {t(`chief.inquiries.exchange.${entry.exchangeState}`, entry.exchangeState)}
                  {entry.late ? ` · ${t('chief.inquiries.late', 'late, not delivered')}` : ''}
                </div>
                <p className="mt-1 whitespace-pre-wrap">{entry.content}</p>
                {entry.reason && (
                  <p className="mt-1 text-xs text-muted-foreground">{entry.reason}</p>
                )}
                {entry.sourceThreadIds.length > 0 && (
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-muted-foreground">
                      {t('chief.inquiries.sources', 'Sources')}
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
                {entry.reason && (
                  <p className="mt-1 text-xs text-muted-foreground">{entry.reason}</p>
                )}
                {entry.sourceThreadIds.length > 0 && (
                  <p className="mt-1 break-all text-xs text-muted-foreground">
                    {t('files.source')} · {entry.sourceThreadIds.join(', ')}
                  </p>
                )}
              </li>
            ))}
          </ol>
          <div className="flex justify-end gap-2">
            {record?.state === 'active' && (
              <Button variant="outline" onClick={() => void cancel()}>
                {t('chief.inquiries.cancel', 'Cancel inquiry')}
              </Button>
            )}
            {requestId && (
              <Button onClick={() => void replyAboutThis()}>
                {t('chief.inquiries.reply', 'Reply about this')}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
