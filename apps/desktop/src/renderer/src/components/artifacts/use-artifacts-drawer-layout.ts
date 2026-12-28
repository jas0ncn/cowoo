import { canDismissOnEscape } from '@/components/ui/dialog-dismissal'
import {
  computeWorkspaceDrawerLayout,
  useWorkspaceDrawerWidth
} from '@/components/ui/workspace-drawer-layout'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useEffect, useRef, useState, type RefObject } from 'react'

const pinnedKey = 'cowoo.artifactsDrawer.pinned'

export function computeArtifactsDrawerLayout(asideWidth: number | null, preferred: number) {
  const { canPin, effectiveWidth } = computeWorkspaceDrawerLayout(asideWidth, true, preferred)
  return { canPin, width: effectiveWidth }
}

export function useArtifactsDrawerLayout(open: boolean) {
  const drawer = useRef<HTMLElement>(null)
  const [wantsPin, setWantsPin] = useState(() => localStorage.getItem(pinnedKey) === 'true')
  const { canPin, effectivePinned, effectiveWidth, resize } = useWorkspaceDrawerWidth(
    open,
    drawer,
    wantsPin
  )
  return {
    drawer,
    width: effectiveWidth,
    canPin,
    pinned: effectivePinned,
    togglePin() {
      if (!canPin && !wantsPin) return
      const next = !wantsPin
      setWantsPin(next)
      localStorage.setItem(pinnedKey, String(next))
    },
    resize
  }
}

export function useArtifactsDrawerDismissal(
  open: boolean,
  pinned: boolean,
  drawer: RefObject<HTMLElement | null>,
  trigger: RefObject<HTMLButtonElement | null>,
  drawerId: string
) {
  const setDrawer = useUiShellStore((s) => s.setSidebarDrawer)
  useEffect(() => {
    const close = () => setDrawer(null)
    if (!open || pinned) return
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return
      if (
        drawer.current?.contains(event.target) ||
        event.target.closest(`[aria-controls="${drawerId}"], [data-artifacts-control]`)
      )
        return
      close()
    }
    const escape = (event: KeyboardEvent) => {
      if (canDismissOnEscape(event)) {
        event.preventDefault()
        close()
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open, pinned, drawer, drawerId, setDrawer, trigger])
}
