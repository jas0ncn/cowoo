import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import type { DiffLineSelection } from './diff-selection-routing'

export function DiffSelectionPopover({
  viewport,
  selection,
  editing,
  children
}: {
  viewport: RefObject<HTMLDivElement | null>
  selection: DiffLineSelection
  editing: boolean
  children: ReactNode
}) {
  const panel = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const scroll = viewport.current
    const box = panel.current
    const index = Math.max(selection.startIdx, selection.endIdx)
    const row = scroll?.querySelector<HTMLElement>(
      `[data-diff-hunk="${selection.hunkIndex}"][data-diff-side="${selection.side}"][data-diff-idx="${index}"]`
    )
    if (!scroll || !box || !row) {
      return
    }

    function place() {
      const bounds = scroll!.getBoundingClientRect()
      const anchor = row!.getBoundingClientRect()
      const below = anchor.bottom - bounds.top + 4
      const above = anchor.top - bounds.top - box!.offsetHeight - 4
      const top =
        !editing && below + box!.offsetHeight > bounds.height && above >= 0 ? above : below
      box!.style.top = `${top}px`
      box!.style.visibility =
        top + box!.offsetHeight < 0 || top >= bounds.height ? 'hidden' : 'visible'
    }

    if (editing) {
      const overflow =
        row.getBoundingClientRect().bottom +
        box.offsetHeight +
        8 -
        scroll.getBoundingClientRect().bottom
      if (overflow > 0) {
        scroll.scrollTop += overflow
      }
    }

    place()
    const observer = new ResizeObserver(place)
    observer.observe(scroll)
    observer.observe(box)
    observer.observe(row)
    scroll.addEventListener('scroll', place, { passive: true })
    return () => {
      observer.disconnect()
      scroll.removeEventListener('scroll', place)
    }
  }, [viewport, selection, editing])

  return (
    <div
      ref={panel}
      className="pointer-events-none invisible absolute inset-x-3 z-20 flex justify-center"
    >
      {children}
    </div>
  )
}
