import { AlertCircle, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useFileManagerToastStore } from '@/state/file-manager-toast-store'
import { fileManagerErrorMessage } from './file-manager-labels'

export function FileManagerErrorToast() {
  const { t } = useTranslation()
  const toast = useFileManagerToastStore((s) => s.toast)
  const dismiss = useFileManagerToastStore((s) => s.dismiss)

  if (!toast) return null

  return (
    <div
      role="alert"
      aria-live="assertive"
      data-slot="file-manager-error-toast"
      className="pointer-events-none fixed right-4 bottom-8 z-50 max-w-sm"
    >
      <div className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-destructive/35 bg-popover/95 px-3 py-2.5 text-popover-foreground shadow-xl backdrop-blur-md">
        <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-foreground">
            {fileManagerErrorMessage(t, toast.code)}
          </p>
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
