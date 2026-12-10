import { Archive, Undo2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useThreadArchiveToastStore } from '@/state/thread-archive-toast-store'

export function ThreadArchiveToast() {
  const { t } = useTranslation()
  const toast = useThreadArchiveToastStore((s) => s.toast)
  const undo = useThreadArchiveToastStore((s) => s.undo)
  const dismiss = useThreadArchiveToastStore((s) => s.dismiss)

  if (!toast) return null

  return (
    <div
      role="status"
      aria-live="polite"
      data-slot="thread-archive-toast"
      className="pointer-events-none fixed bottom-8 left-1/2 z-50 w-max max-w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2"
    >
      <div className="pointer-events-auto flex items-center gap-2.5 rounded-xl border border-border bg-popover/95 px-3 py-2 text-popover-foreground shadow-xl backdrop-blur-md">
        <Archive className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <p
          className="min-w-0 flex-1 truncate text-xs font-medium text-foreground"
          title={toast.title}
        >
          {t('sidebar.archivedToast', {
            title: toast.title,
            defaultValue: 'Archived "{{title}}"'
          })}
        </p>
        <Button
          variant="secondary"
          size="xs"
          disabled={toast.undoing}
          onClick={() => void undo()}
          className="shrink-0 gap-1"
        >
          <Undo2 className="size-3" aria-hidden="true" />
          {t('sidebar.undoArchive', 'Undo')}
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={dismiss}
          aria-label={t('common.close', 'Close')}
          title={t('common.close', 'Close')}
          className="shrink-0 text-muted-foreground hover:text-foreground"
        >
          <X className="size-3.5" />
        </Button>
      </div>
    </div>
  )
}
