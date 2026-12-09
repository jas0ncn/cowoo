import type { Thread } from '@cowoo/shared'
import { Archive, ArchiveRestore, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SidebarThreadActionDialog } from '@/components/sidebar/SidebarThreadActionDialog'
import { Button } from '@/components/ui/button'
import { useWorkspaceStore } from '@/state/workspace-store'

export function ArchivedThreadFooterBar({ thread }: { readonly thread: Thread }) {
  const { t } = useTranslation()
  const deleteTriggerRef = useRef<HTMLButtonElement>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function handleUnarchive() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await useWorkspaceStore.getState().unarchiveThread(thread, { restorePinned: false })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  async function handleDelete() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await useWorkspaceStore.getState().deleteThread(thread)
      setConfirmDelete(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      data-slot="archived-thread-footer"
      className="shrink-0 border-t border-border bg-card/60 px-4 py-3"
    >
      <div className="thread-content-column flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <Archive className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-foreground">
              {t('thread.archivedBannerTitle', 'This thread is archived (read-only)')}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t(
                'thread.archivedBannerDescription',
                'Messages, attachments, and Git worktrees are preserved. Unarchive to resume chatting.'
              )}
            </p>
            {error && !confirmDelete && (
              <p role="alert" className="mt-1 text-xs text-destructive">
                {error}
              </p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button
            ref={deleteTriggerRef}
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              setError('')
              setConfirmDelete(true)
            }}
            className="gap-1.5 text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            {t('sidebar.deleteThread', 'Delete')}
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={busy}
            onClick={() => void handleUnarchive()}
            className="gap-1.5"
          >
            <ArchiveRestore className="size-3.5" aria-hidden="true" />
            {t('sidebar.unarchiveThread', 'Unarchive')}
          </Button>
        </div>
      </div>
      {confirmDelete && (
        <SidebarThreadActionDialog
          thread={thread}
          action="delete"
          title={thread.title}
          busy={busy}
          error={error}
          triggerRef={deleteTriggerRef}
          onTitleChange={() => undefined}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => void handleDelete()}
        />
      )}
    </div>
  )
}
