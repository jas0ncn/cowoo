import { AlertCircle, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useFileManagerToastStore } from '@/state/file-manager-toast-store'
import { fileManagerErrorMessage } from './file-manager-labels'
import { htmlBrowserErrorMessage } from './html-browser-labels'

export function FileManagerErrorToast() {
  const { t } = useTranslation()
  const toast = useFileManagerToastStore((s) => s.toast)
  const dismiss = useFileManagerToastStore((s) => s.dismiss)

  if (!toast) return null

  const isDirtyNotice = toast.kind === 'html_browser_dirty'
  const message =
    toast.kind === 'html_browser_dirty'
      ? t('htmlPreview.openedSavedToast', 'Unsaved changes exist; opened saved version on disk')
      : toast.kind === 'html_browser_error'
        ? htmlBrowserErrorMessage(t, toast.code)
        : fileManagerErrorMessage(t, toast.code)

  return (
    <div
      role={isDirtyNotice ? 'status' : 'alert'}
      aria-live={isDirtyNotice ? 'polite' : 'assertive'}
      data-slot="file-manager-error-toast"
      className="pointer-events-none fixed right-4 bottom-8 z-50 max-w-sm"
    >
      <div
        className={cn(
          'pointer-events-auto flex items-start gap-2.5 rounded-xl border bg-popover/95 px-3 py-2.5 text-popover-foreground shadow-xl backdrop-blur-md',
          isDirtyNotice ? 'border-status-attention/35' : 'border-destructive/35'
        )}
      >
        <AlertCircle
          className={cn(
            'mt-0.5 size-4 shrink-0',
            isDirtyNotice ? 'text-status-attention' : 'text-destructive'
          )}
          aria-hidden
        />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-foreground">{message}</p>
          <p
            className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground"
            title={toast.path}
          >
            {toast.path}
          </p>
        </div>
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
