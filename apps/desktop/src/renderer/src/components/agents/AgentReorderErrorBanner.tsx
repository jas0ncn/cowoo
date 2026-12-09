import { AlertCircle, X } from 'lucide-react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'

const AUTO_DISMISS_MS = 5_000

interface AgentReorderErrorBannerProps {
  readonly message: string | null
  readonly onDismiss: () => void
  readonly className?: string
}

export function AgentReorderErrorBanner({
  message,
  onDismiss,
  className
}: AgentReorderErrorBannerProps) {
  const { t } = useTranslation()

  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(onDismiss, AUTO_DISMISS_MS)
    return () => window.clearTimeout(timer)
  }, [message, onDismiss])

  if (!message) return null

  return (
    <div
      role="alert"
      className={cn(
        'flex items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive',
        className
      )}
    >
      <span className="flex min-w-0 flex-1 items-center gap-1.5 leading-snug">
        <AlertCircle className="size-3.5 shrink-0" />
        <span className="min-w-0 break-words">{message}</span>
      </span>
      <button
        type="button"
        aria-label={t('common.close', 'Close')}
        onClick={onDismiss}
        className="shrink-0 rounded p-0.5 transition hover:bg-destructive/15 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <X className="size-3.5" />
      </button>
    </div>
  )
}
