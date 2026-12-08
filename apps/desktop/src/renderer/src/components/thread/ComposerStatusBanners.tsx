import { AlertCircle, AlertTriangle, Info, X } from 'lucide-react'
import { memo, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { ComposerNotice } from '@/state/composer-attachments-store'

export const ComposerStatusBanners = memo(function ComposerStatusBanners({
  escapeAbortArmed,
  notice,
  error,
  onDismiss
}: {
  readonly escapeAbortArmed: boolean
  readonly notice: ComposerNotice | null
  readonly error: string | null
  onDismiss(): void
}) {
  const { t } = useTranslation()
  const active = notice ?? (error ? ({ level: 'error', summary: error } as const) : null)

  useEffect(() => {
    if (active?.level !== 'info') return
    const timer = window.setTimeout(() => onDismiss(), 4000)
    return () => window.clearTimeout(timer)
  }, [active, onDismiss])

  return (
    <>
      {escapeAbortArmed && (
        <div role="status" aria-live="polite" className="mb-2 flex justify-center">
          <span className="rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground shadow-sm">
            {t('workspace.pressEscAgainToStop', 'Press Esc again to stop')}
          </span>
        </div>
      )}
      {active && <NoticeBanner notice={active} onDismiss={onDismiss} />}
    </>
  )
})

const NoticeBanner = memo(function NoticeBanner({
  notice,
  onDismiss
}: {
  readonly notice: ComposerNotice
  onDismiss(): void
}) {
  const { t } = useTranslation()
  const details = notice.details ?? []
  const shown = details.slice(0, 3)
  const rest = details.length - shown.length
  const tone =
    notice.level === 'error'
      ? 'border-destructive/40 bg-destructive/10 text-destructive'
      : notice.level === 'warning'
        ? 'border-status-attention/35 bg-status-attention/10 text-foreground'
        : 'border-border bg-card text-muted-foreground shadow-xs'
  const Icon =
    notice.level === 'error' ? AlertCircle : notice.level === 'warning' ? AlertTriangle : Info
  const iconClass =
    notice.level === 'error'
      ? 'text-destructive'
      : notice.level === 'warning'
        ? 'text-status-attention'
        : 'text-muted-foreground'

  return (
    <div className={`mb-2 flex gap-2 rounded-lg border px-3 py-2 text-xs ${tone}`}>
      <Icon className={`mt-0.5 size-3.5 shrink-0 ${iconClass}`} />
      <div className="min-w-0 flex-1">
        <p className="break-words">{notice.summary}</p>
        {shown.length > 0 && (
          <ul className="mt-1 space-y-0.5 text-[11px] opacity-90">
            {shown.map((line) => (
              <li key={line} className="truncate">
                {line}
              </li>
            ))}
            {rest > 0 && <li>{t('attachments.andMore', 'and {{count}} more', { count: rest })}</li>}
          </ul>
        )}
      </div>
      <button
        type="button"
        aria-label={t('attachments.dismissNotice', 'Dismiss notice')}
        onClick={onDismiss}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-md text-current/70 transition hover:bg-accent hover:text-foreground"
      >
        <X className="size-3" />
      </button>
    </div>
  )
})
