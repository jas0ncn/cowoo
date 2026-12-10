import { cva, type VariantProps } from 'class-variance-authority'
import type { HTMLAttributes } from 'react'
import { cn } from '../../lib/class-names.js'

const badgeVariants = cva('inline-flex shrink-0 items-center gap-1 font-medium', {
  variants: {
    variant: {
      neutral: 'rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground',
      brand: 'rounded-full bg-brand-soft px-2 py-0.5 text-[11px] text-brand-text',
      outline: 'rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground',
      ready: 'rounded-full bg-status-ready/15 px-2 py-0.5 text-[11px] text-status-ready',
      attention:
        'rounded-full bg-status-attention/15 px-2 py-0.5 text-[11px] text-status-attention',
      destructive: 'rounded-full bg-destructive/15 px-2 py-0.5 text-[11px] text-destructive'
    }
  },
  defaultVariants: {
    variant: 'neutral'
  }
})

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />
}
