import { canDismissOnEscape } from '@/components/ui/dialog-dismissal'
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'

export const FLOATING_CHANGES_ID = 'floating-git-changes'
export const CHANGES_DRAWER_PINNED_KEY = 'cowoo.changesDrawer.pinned'
export const CHANGES_DRAWER_WIDTH_KEY = 'cowoo.changesDrawer.width'
export const MIN_PINNED_SIDEBAR_WIDTH = 560
export const MIN_DIFF_PANE_WIDTH = 300
export const MIN_DRAWER_WIDTH = 210

export function computeChangesDrawerLayout(
  asideWidth: number | null,
  pinnedPreference: boolean,
  preferredWidth: number
): {
  readonly canPin: boolean
  readonly effectivePinned: boolean
  readonly effectiveWidth: number
} {
  // Keep pinned preference intact, but fall back to floating when the sidebar is too narrow to dock.
  if (asideWidth === null || asideWidth <= 0) {
    return {
      canPin: true,
      effectivePinned: pinnedPreference,
      effectiveWidth: Math.max(MIN_DRAWER_WIDTH, preferredWidth)
    }
  }
  const canPin = asideWidth >= MIN_PINNED_SIDEBAR_WIDTH
  const effectivePinned = pinnedPreference && canPin
  const maxWidth = effectivePinned
    ? Math.max(MIN_DRAWER_WIDTH, Math.min(asideWidth * 0.65, asideWidth - MIN_DIFF_PANE_WIDTH))
    : Math.max(MIN_DRAWER_WIDTH, Math.min(asideWidth - 16, asideWidth * 0.85))
  const effectiveWidth = Math.max(
    Math.min(MIN_DRAWER_WIDTH, maxWidth),
    Math.min(preferredWidth, maxWidth)
  )
  return { canPin, effectivePinned, effectiveWidth }
}

export function useChangesDrawerLayout({
  visible,
  container,
  opener,
  trigger,
  onOpenChange
}: {
  readonly visible: boolean
  readonly container: RefObject<HTMLDivElement | null>
  readonly opener: RefObject<HTMLButtonElement | null>
  readonly trigger: RefObject<HTMLButtonElement | null>
  onOpenChange(open: boolean): void
}) {
  const [pinned, setPinned] = useState(
    () => localStorage.getItem(CHANGES_DRAWER_PINNED_KEY) === 'true'
  )
  const [width, setWidth] = useState(() =>
    Math.max(MIN_DRAWER_WIDTH, Number(localStorage.getItem(CHANGES_DRAWER_WIDTH_KEY)) || 276)
  )
  const [asideWidth, setAsideWidth] = useState<number | null>(null)

  useLayoutEffect(() => {
    const aside = container.current?.closest<HTMLElement>('aside')
    if (!aside) return
    const update = () => {
      const next = Math.round(aside.getBoundingClientRect().width)
      setAsideWidth((prev) => (prev === next ? prev : next))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(aside)
    return () => observer.disconnect()
  }, [container])

  const { canPin, effectivePinned, effectiveWidth } = computeChangesDrawerLayout(
    asideWidth,
    pinned,
    width
  )

  useLayoutEffect(() => {
    container.current
      ?.closest<HTMLElement>('aside')
      ?.style.setProperty('--changes-drawer-width', `${effectiveWidth}px`)
  }, [effectiveWidth, container])

  useEffect(() => {
    if (!visible || effectivePinned) return
    const outside = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (
        container.current?.contains(target) ||
        target.closest(`[aria-controls="${FLOATING_CHANGES_ID}"]`)
      ) {
        return
      }
      onOpenChange(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (canDismissOnEscape(event)) {
        event.preventDefault()
        onOpenChange(false)
        const target = opener.current
        if (target?.getClientRects().length) target.focus()
        else trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [visible, effectivePinned, onOpenChange, opener, trigger, container])

  function resize(requested: number) {
    const currentAsideWidth = container.current?.closest('aside')?.clientWidth ?? 420
    const max = effectivePinned
      ? Math.max(
          MIN_DRAWER_WIDTH,
          Math.min(currentAsideWidth * 0.65, currentAsideWidth - MIN_DIFF_PANE_WIDTH)
        )
      : Math.max(MIN_DRAWER_WIDTH, currentAsideWidth - 16)
    setWidth(Math.max(MIN_DRAWER_WIDTH, Math.min(max, requested)))
  }

  function togglePinned() {
    if (!canPin && !pinned) return
    const next = !pinned
    setPinned(next)
    localStorage.setItem(CHANGES_DRAWER_PINNED_KEY, String(next))
  }

  return { pinned, canPin, effectivePinned, width: effectiveWidth, resize, togglePinned }
}
