import { canDismissOnEscape } from '@/components/ui/dialog-dismissal'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

const pinnedKey = 'cowoo.artifactsDrawer.pinned'
const widthKey = 'cowoo.artifactsDrawer.width'

export function computeArtifactsDrawerLayout(asideWidth: number | null, preferred: number) {
  const canPin = asideWidth === null || asideWidth >= 560
  const limit = asideWidth === null ? 440 : asideWidth - (canPin ? 280 : 16)
  return { canPin, width: Math.max(260, Math.min(440, limit, preferred)) }
}

export function useArtifactsDrawerLayout(open: boolean) {
  const drawer = useRef<HTMLElement>(null)
  const [preferred, setPreferred] = useState(() => Number(localStorage.getItem(widthKey)) || 348)
  const [wantsPin, setWantsPin] = useState(() => localStorage.getItem(pinnedKey) === 'true')
  const [asideWidth, setAsideWidth] = useState<number | null>(null)
  const { canPin, width } = computeArtifactsDrawerLayout(asideWidth, preferred)
  useLayoutEffect(() => {
    if (!open) return
    const aside = drawer.current?.closest('aside')
    if (!aside) return
    const update = () => setAsideWidth(aside.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(aside)
    return () => observer.disconnect()
  }, [open])
  useLayoutEffect(() => {
    const aside = drawer.current?.closest('aside')
    if (!open || !aside) return
    aside.style.setProperty('--artifacts-drawer-width', width + 'px')
    return () => {
      aside.style.removeProperty('--artifacts-drawer-width')
    }
  }, [open, width])
  return {
    drawer,
    width,
    canPin,
    pinned: wantsPin && canPin,
    togglePin() {
      setWantsPin(!wantsPin)
      localStorage.setItem(pinnedKey, String(!wantsPin))
    },
    resize(requested: number) {
      const next = computeArtifactsDrawerLayout(asideWidth, requested).width
      setPreferred(next)
      localStorage.setItem(widthKey, String(next))
    }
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
