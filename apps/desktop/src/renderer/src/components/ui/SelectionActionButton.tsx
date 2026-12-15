import type { LucideIcon } from 'lucide-react'
import { Button } from './button'

export function SelectionActionButton({
  icon: Icon,
  label,
  onClick
}: {
  icon: LucideIcon
  label: string
  onClick: () => void
}) {
  return (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      className="gap-1 rounded-full border border-border bg-popover px-2 text-foreground shadow-sm hover:bg-accent"
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      <Icon className="size-3 text-muted-foreground" aria-hidden="true" />
      {label}
    </Button>
  )
}

export function positionSelectionPanel(
  host: HTMLElement,
  viewport: HTMLElement,
  box: HTMLElement,
  range: Range,
  inset = 4
) {
  function place() {
    const rects = range.getClientRects()
    const rect = rects[rects.length - 1]
    if (!rect || !host.contains(range.commonAncestorContainer)) {
      box.style.visibility = 'hidden'
      return
    }
    const bounds = host.getBoundingClientRect()
    const visible = viewport.getBoundingClientRect()
    const bottom = Math.min(visible.bottom, bounds.bottom)
    box.style.visibility = rect.bottom < visible.top || rect.top > bottom ? 'hidden' : 'visible'
    const top =
      rect.bottom + box.offsetHeight + 4 <= bottom
        ? rect.bottom + 4
        : Math.max(visible.top, rect.top - box.offsetHeight - 4)
    box.style.top = `${top - bounds.top}px`
    box.style.left = `clamp(${inset}px, ${rect.right - bounds.left}px, calc(100% - ${box.offsetWidth + inset}px))`
  }
  place()
  const observer = new ResizeObserver(place)
  observer.observe(host)
  observer.observe(box)
  observer.observe(viewport)
  viewport.addEventListener('scroll', place)
  return () => {
    observer.disconnect()
    viewport.removeEventListener('scroll', place)
  }
}
