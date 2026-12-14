import { AlertCircle, FileX2, LoaderCircle, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import type { ArtifactDiagnostic } from './artifact-diagnostic'

export function ArtifactLoading({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="grid h-full flex-1 place-items-center p-4">
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        <LoaderCircle aria-hidden className="size-4 animate-spin" />
        {children}
      </span>
    </div>
  )
}

export function ArtifactStatusCard({
  title,
  diagnostic,
  onSwitchToSource
}: {
  title: string
  diagnostic?: ArtifactDiagnostic
  onSwitchToSource(line?: number): void
}) {
  const { t } = useTranslation()
  const Icon = diagnostic ? AlertCircle : FileX2
  return (
    <div className="grid h-full min-h-0 flex-1 place-items-center overflow-auto p-4">
      <div className="w-full max-w-md space-y-3 rounded-lg border border-border bg-card p-4">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Icon
            aria-hidden
            className={cn('size-4', diagnostic ? 'text-destructive' : 'text-muted-foreground')}
          />
          <span role={diagnostic ? 'alert' : 'status'}>{title}</span>
        </div>
        {diagnostic?.line && (
          <p className="text-xs text-muted-foreground">
            {diagnostic.column
              ? t('artifactPreview.lineColumn', 'Line {{line}}, Col {{column}}', { ...diagnostic })
              : t('artifactPreview.line', 'Line {{line}}', { ...diagnostic })}
          </p>
        )}
        {diagnostic && (
          <pre className="max-h-32 select-text overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted/50 p-2 font-mono text-xs">
            {diagnostic.message.slice(0, 2000)}
          </pre>
        )}
        {diagnostic?.context && (
          <pre className="select-text overflow-auto rounded-md bg-muted/50 p-2 font-mono text-xs">
            {diagnostic.context.map(({ line, text }) => (
              <span
                key={line}
                className={cn('block', line === diagnostic.line && 'bg-destructive/10')}
              >
                {line} {'  '} {text}
              </span>
            ))}
          </pre>
        )}
        <Button size="sm" onClick={() => onSwitchToSource(diagnostic?.line)}>
          {diagnostic?.line
            ? t('artifactPreview.jumpToSource', 'Jump to Line {{line}} in Source', {
                ...diagnostic
              })
            : t('artifactPreview.switchToSource', 'Switch to Source')}
        </Button>
      </div>
    </div>
  )
}

export function ArtifactNoticeBar({
  children,
  warning,
  onDismiss,
  onSwitchToSource
}: {
  children: ReactNode
  warning?: boolean
  onDismiss?: () => void
  onSwitchToSource?: () => void
}) {
  const { t } = useTranslation()
  return (
    <div
      role="status"
      className={cn(
        'flex shrink-0 items-center gap-2 border-b border-border px-2 py-1 text-xs',
        warning ? 'bg-status-attention/10' : 'bg-muted/50'
      )}
    >
      <span className="min-w-0 flex-1">{children}</span>
      {onSwitchToSource && (
        <Button size="xs" variant="ghost" onClick={() => onSwitchToSource()}>
          {t('artifactPreview.switchToSource', 'Switch to Source')}
        </Button>
      )}
      {onDismiss && (
        <Button
          size="icon-xs"
          variant="ghost"
          title={t('artifactPreview.dismiss', 'Dismiss')}
          aria-label={t('artifactPreview.dismiss', 'Dismiss')}
          onClick={onDismiss}
        >
          <X />
        </Button>
      )}
    </div>
  )
}
