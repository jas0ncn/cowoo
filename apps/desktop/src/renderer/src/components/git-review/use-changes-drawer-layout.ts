import { canDismissOnEscape } from '@/components/ui/dialog-dismissal'
import {
  computeWorkspaceDrawerLayout,
  MIN_PINNED_CONTENT_WIDTH,
  MIN_PINNED_SIDEBAR_WIDTH,
  MIN_WORKSPACE_DRAWER_WIDTH,
  useWorkspaceDrawerWidth,
  WORKSPACE_DRAWER_WIDTH_KEY
} from '@/components/ui/workspace-drawer-layout'
import { useEffect, useState, type RefObject } from 'react'

export const FLOATING_CHANGES_ID = 'floating-git-changes'
export const CHANGES_DRAWER_PINNED_KEY = 'cowoo.changesDrawer.pinned'
export const CHANGES_DRAWER_WIDTH_KEY = WORKSPACE_DRAWER_WIDTH_KEY
export { MIN_PINNED_SIDEBAR_WIDTH }
export const MIN_DIFF_PANE_WIDTH = MIN_PINNED_CONTENT_WIDTH
export const MIN_DRAWER_WIDTH = MIN_WORKSPACE_DRAWER_WIDTH

export function computeChangesDrawerLayout(
  asideWidth: number | null,
  pinnedPreference: boolean,
  preferredWidth: number
): {
  readonly canPin: boolean
  readonly effectivePinned: boolean
  readonly effectiveWidth: number
} {
  return computeWorkspaceDrawerLayout(asideWidth, pinnedPreference, preferredWidth)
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
  const { canPin, effectivePinned, effectiveWidth, resize } = useWorkspaceDrawerWidth(
    visible,
    container,
    pinned
  )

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

  function togglePinned() {
    if (!canPin && !pinned) return
    const next = !pinned
    setPinned(next)
    localStorage.setItem(CHANGES_DRAWER_PINNED_KEY, String(next))
  }

  return { pinned, canPin, effectivePinned, width: effectiveWidth, resize, togglePinned }
}
