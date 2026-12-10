import { Folder } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'

interface ThreadSubfolderIndicatorProps {
  readonly subpath: string
  readonly active: boolean
}

export function ThreadSubfolderIndicator({ subpath, active }: ThreadSubfolderIndicatorProps) {
  const { t } = useTranslation()

  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>
        <span
          className={cn(
            'inline-flex shrink-0 items-center transition-colors',
            active ? 'text-brand-text' : 'text-muted-foreground hover:text-foreground'
          )}
        >
          <Folder aria-hidden="true" className="size-3 shrink-0" />
        </span>
      </TooltipTrigger>
      <TooltipContent
        side="right"
        sideOffset={8}
        collisionPadding={8}
        className="max-w-[320px] rounded-lg border border-border bg-popover px-2.5 py-2 text-left text-popover-foreground shadow-lg"
      >
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <Folder aria-hidden="true" className="size-3 shrink-0" />
          <span>{t('localWorkspace.workingFolderLabel', 'Working folder')}</span>
        </div>
        <div className="mt-1 break-all font-mono text-[11.5px] leading-snug text-foreground">
          {subpath}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}
