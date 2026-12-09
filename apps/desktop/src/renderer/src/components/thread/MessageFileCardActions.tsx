import { FolderOpen, Globe } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatFileSize } from './file-attachment-meta'

const HOVER_ACTION_CLASS =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100 hover:bg-accent hover:text-foreground'

function handleKey(action: (event: React.KeyboardEvent) => void) {
  return (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      action(event)
    }
  }
}

export function MessageFileCardActions({
  name,
  size,
  previewable,
  isHtml,
  canOpenInBrowser,
  revealLabel,
  onOpenInBrowser,
  onRevealOnly
}: {
  readonly name: string
  readonly size: number
  readonly previewable: boolean
  readonly isHtml: boolean
  readonly canOpenInBrowser: boolean
  readonly revealLabel: string
  readonly onOpenInBrowser: (event: React.MouseEvent | React.KeyboardEvent) => void
  readonly onRevealOnly: (event: React.MouseEvent | React.KeyboardEvent) => void
}) {
  const { t } = useTranslation()
  const openBrowserLabel = t('htmlPreview.openInBrowser', 'Open in browser')

  if (previewable) {
    return (
      <div className="flex shrink-0 items-center gap-0.5">
        {canOpenInBrowser && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                role="button"
                tabIndex={0}
                aria-label={openBrowserLabel}
                onClick={onOpenInBrowser}
                onKeyDown={handleKey(onOpenInBrowser)}
                className={HOVER_ACTION_CLASS}
              >
                <Globe className="size-3.5" />
              </span>
            </TooltipTrigger>
            <TooltipContent side="top">{openBrowserLabel}</TooltipContent>
          </Tooltip>
        )}
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              role="button"
              tabIndex={0}
              aria-label={revealLabel}
              onClick={onRevealOnly}
              onKeyDown={handleKey(onRevealOnly)}
              className={HOVER_ACTION_CLASS}
            >
              <FolderOpen className="size-3.5" />
            </span>
          </TooltipTrigger>
          <TooltipContent side="top">{revealLabel}</TooltipContent>
        </Tooltip>
      </div>
    )
  }

  if (isHtml) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            role="button"
            tabIndex={0}
            aria-label={revealLabel}
            onClick={onRevealOnly}
            onKeyDown={handleKey(onRevealOnly)}
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 transition hover:bg-accent hover:text-foreground group-hover:text-foreground"
          >
            <FolderOpen className="size-3.5" />
          </span>
        </TooltipTrigger>
        <TooltipContent side="top">{revealLabel}</TooltipContent>
      </Tooltip>
    )
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="shrink-0 text-muted-foreground/70 transition group-hover:text-foreground">
          <FolderOpen className="size-3.5" />
        </span>
      </TooltipTrigger>
      <TooltipContent side="top">
        {`${name} · ${formatFileSize(size)} — ${revealLabel}`}
      </TooltipContent>
    </Tooltip>
  )
}
