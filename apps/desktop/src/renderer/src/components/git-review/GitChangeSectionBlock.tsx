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
        className="flex h-[22px] w-full items-center justify-between px-1 text-left text-[11.5px] font-semibold text-foreground hover:bg-accent/60"
      >
        <span className="flex min-w-0 items-center gap-1">
          <ChevronRight
            className={cn('size-3 text-muted-foreground transition-transform', open && 'rotate-90')}
          />
          <span className="truncate">{title}</span>
        </span>
        <span className="ml-0.5 text-[11px] font-normal tabular-nums text-muted-foreground">
          {count}
        </span>
      </button>
      {open && children}
    </div>
  )
}
