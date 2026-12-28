import { FoldContent } from '@/components/ui/fold-content'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/class-names'

export function GitChangeSectionBlock({
  title,
  count,
  open,
  onToggle,
  children
}: {
  readonly title: string
  readonly count: number
  readonly open: boolean
  onToggle(): void
  readonly children: React.ReactNode
}) {
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex h-7 w-full items-center justify-between rounded-md px-1.5 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground"
      >
        <span className="flex min-w-0 items-center gap-1">
          <ChevronRight
            className={cn(
              'size-3 shrink-0 text-muted-foreground motion-safe:transition-transform',
              open && 'rotate-90'
            )}
          />
          <span className="truncate">{title}</span>
        </span>
        <span className="ml-0.5 text-[11px] tabular-nums text-muted-foreground">{count}</span>
      </button>
      <FoldContent open={open}>
        <div className="ml-2 border-l border-border/80 pt-0.5 pl-1.5">{children}</div>
      </FoldContent>
    </div>
  )
}
