import { Popover as PopoverPrimitive } from 'radix-ui'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/class-names'
import { BrowserOcclusionGuard } from '@/state/browser-occlusion'

export const Popover = PopoverPrimitive.Root
export const PopoverAnchor = PopoverPrimitive.Anchor
export const PopoverTrigger = PopoverPrimitive.Trigger

// Popovers also have role="dialog". Route the shortcut through their own Radix context.
export function PopoverDismiss() {
  return (
    <PopoverPrimitive.Close
      data-slot="dialog-dismiss"
      hidden
      tabIndex={-1}
      onClick={(event) => event.stopPropagation()}
    />
  )
}

export function PopoverContent({
  className,
  align = 'end',
  sideOffset = 8,
  collisionPadding = 8,
  children,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          'z-50 w-72 rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-xl outline-none animate-in fade-in-0 zoom-in-95',
          className
        )}
        {...props}
      >
        <BrowserOcclusionGuard />
        <PopoverDismiss />
        {children}
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  )
}
