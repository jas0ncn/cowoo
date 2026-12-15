import type { HTMLAttributes } from 'react'
import { cn } from '../../lib/class-names.js'

export function SectionLabel({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      data-slot="section-label"
      className={cn('text-xs font-semibold tracking-wide text-muted-foreground', className)}
      {...props}
    />
  )
}
