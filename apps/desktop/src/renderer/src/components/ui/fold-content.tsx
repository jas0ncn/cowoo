import { Collapsible } from 'radix-ui'
import type { ReactNode } from 'react'

export function FoldContent({
  id,
  open,
  children
}: {
  id?: string
  open: boolean
  children: ReactNode
}) {
  return (
    <Collapsible.Root id={id} open={open}>
      <Collapsible.Content inert={!open} className="fold-content">
        {children}
      </Collapsible.Content>
    </Collapsible.Root>
  )
}
