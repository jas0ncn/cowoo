import type { Thread } from '@cowoo/shared'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'

export function SidebarThreadActionDialog({
  thread,
  action,
  title,
  dirtyCount = 0,
  busy,
  error,
  triggerRef,
  onTitleChange,
  onClose,
  onConfirm
}: {
  readonly thread: Thread
  readonly action: 'rename' | 'delete' | 'archive-dirty'
  readonly title: string
  readonly dirtyCount?: number
  readonly busy: boolean
  readonly error: string
  readonly triggerRef: RefObject<HTMLButtonElement | null>
  onTitleChange(value: string): void
  onClose(): void
  onConfirm(): void
}) {
  const { t } = useTranslation()
  const dialogTitle =
    action === 'rename'
      ? t('sidebar.renameThread')
      : action === 'archive-dirty'
        ? t('sidebar.archiveDirtyTitle', 'Unsaved file edits')
        : t('sidebar.deleteThread')
  const confirmLabel =
    action === 'rename'
      ? t('common.save')
      : action === 'archive-dirty'
        ? t('sidebar.archiveAnyway', 'Archive anyway')
        : t('sidebar.deleteThread')

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose()
      }}
    >
      <DialogContent
        className="max-w-sm"
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          triggerRef.current?.focus()
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            onConfirm()
          }}
        >
          <DialogTitle>{dialogTitle}</DialogTitle>
          {action === 'rename' ? (
            <>
              <DialogDescription className="sr-only">{t('sidebar.renameThread')}</DialogDescription>
              <Input
                className="mt-3"
                aria-label={t('sidebar.renameThread')}
                value={title}
                onFocus={(e) => e.target.select()}
                onChange={(e) => onTitleChange(e.target.value)}
                maxLength={120}
                required
              />
            </>
          ) : action === 'archive-dirty' ? (
            <DialogDescription className="mt-3">
              {t('sidebar.archiveDirtyHint', {
                title: thread.title,
                count: dirtyCount,
                defaultValue:
                  '"{{title}}" has {{count}} unsaved file tab(s) open. You can still view or unarchive it later. Archive anyway?'
              })}
            </DialogDescription>
          ) : (
            <DialogDescription className="mt-3 space-y-1.5">
              <span className="block">
                {t('sidebar.deleteThreadHint', { title: thread.title })}
              </span>
              {thread.localWorkspaceSubpath && (
                <span className="block text-muted-foreground">
                  {t('localWorkspace.deleteKeepsFolderHint', {
                    folder: thread.localWorkspaceSubpath,
                    defaultValue:
                      'The local folder "{{folder}}" inside your project will not be deleted.'
                  })}
                </span>
              )}
            </DialogDescription>
          )}
          {error && (
            <p role="alert" className="mt-2 text-xs text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="submit"
              variant={action === 'delete' ? 'destructive' : 'default'}
              disabled={busy || (action === 'rename' && !title.trim())}
            >
              {confirmLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
