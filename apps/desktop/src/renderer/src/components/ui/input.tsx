import type { ComponentProps } from 'react'
import { cn } from '@/lib/class-names'

const fieldStyle =
  'w-full rounded-md border border-transparent bg-muted px-2.5 text-[13px] text-foreground transition placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(fieldStyle, 'block resize-y py-1.5', className)}
      {...props}
    />
  )
}

export function Input({ className, type, ...props }: ComponentProps<'input'>) {
  return (
    <input
      data-slot="input"
      type={type}
      className={cn(fieldStyle, 'flex h-7.5 py-0.5', className)}
      {...props}
    />
  )
}
