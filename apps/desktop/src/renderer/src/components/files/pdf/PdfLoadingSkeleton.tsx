import { useTranslation } from 'react-i18next'

export function PdfLoadingSkeleton() {
  const { t } = useTranslation()
  return (
    <div
      role="status"
      aria-label={t('files.loading', 'Loading…')}
      className="pdf-canvas-viewport relative flex min-h-0 flex-1 flex-col items-center overflow-hidden p-6"
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden bg-border/40">
        <div className="pdf-progress-bar h-full w-2/5 rounded-full bg-primary" />
      </div>
      <div className="mt-2 aspect-[210/297] w-full max-w-[460px] rounded-xs border border-border bg-card/90 p-6 shadow-xs">
        <div className="h-4 w-2/5 rounded bg-muted" />
        <div className="mt-4 space-y-2.5">
          <div className="h-2.5 w-full rounded bg-muted/85" />
          <div className="h-2.5 w-11/12 rounded bg-muted/85" />
          <div className="h-2.5 w-4/5 rounded bg-muted/85" />
        </div>
        <div className="mt-6 space-y-2.5">
          <div className="h-2.5 w-full rounded bg-muted/75" />
          <div className="h-2.5 w-5/6 rounded bg-muted/75" />
          <div className="h-2.5 w-2/3 rounded bg-muted/75" />
        </div>
      </div>
    </div>
  )
}
