import { useLayoutEffect, useState, useSyncExternalStore, type RefObject } from 'react'

export const WORKSPACE_DRAWER_WIDTH_KEY = 'cowoo.workspaceDrawer.width'
export const DEFAULT_WORKSPACE_DRAWER_WIDTH = 304
export const MIN_WORKSPACE_DRAWER_WIDTH = 240
export const MAX_WORKSPACE_DRAWER_WIDTH = 440
export const MIN_PINNED_SIDEBAR_WIDTH = 560
export const MIN_PINNED_CONTENT_WIDTH = 280

function clampPreferredWidth(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_WORKSPACE_DRAWER_WIDTH
  return Math.round(
    Math.max(MIN_WORKSPACE_DRAWER_WIDTH, Math.min(MAX_WORKSPACE_DRAWER_WIDTH, value))
  )
}

function readStoredWorkspaceDrawerWidth(): number {
  try {
    const raw = localStorage.getItem(WORKSPACE_DRAWER_WIDTH_KEY)
    if (raw === null) return DEFAULT_WORKSPACE_DRAWER_WIDTH
    return clampPreferredWidth(Number(raw))
  } catch {
    return DEFAULT_WORKSPACE_DRAWER_WIDTH
  }
}

let sharedPreferredWidth: number | null = null
const listeners = new Set<() => void>()

function getSharedPreferredWidth(): number {
  if (sharedPreferredWidth === null) {
    sharedPreferredWidth = readStoredWorkspaceDrawerWidth()
  }
  return sharedPreferredWidth
}

export function setSharedWorkspaceDrawerWidth(next: number): void {
  const clamped = clampPreferredWidth(next)
  sharedPreferredWidth = clamped
  try {
    localStorage.setItem(WORKSPACE_DRAWER_WIDTH_KEY, String(clamped))
  } catch {
    /* ignore restricted storage */
  }
  for (const listener of listeners) listener()
}

export function resetSharedWorkspaceDrawerWidthForTest(): void {
  sharedPreferredWidth = null
}

function subscribeSharedWidth(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function computeWorkspaceDrawerLayout(
  asideWidth: number | null,
  pinnedPreference: boolean,
  preferredWidth: number
): {
  readonly canPin: boolean
  readonly effectivePinned: boolean
  readonly effectiveWidth: number
} {
  if (asideWidth === null || asideWidth <= 0) {
    return {
      canPin: true,
      effectivePinned: pinnedPreference,
      effectiveWidth: clampPreferredWidth(preferredWidth)
    }
  }
  const canPin = asideWidth >= MIN_PINNED_SIDEBAR_WIDTH
  const effectivePinned = pinnedPreference && canPin
  const maxWidth = effectivePinned
    ? Math.min(MAX_WORKSPACE_DRAWER_WIDTH, asideWidth * 0.65, asideWidth - MIN_PINNED_CONTENT_WIDTH)
    : Math.min(MAX_WORKSPACE_DRAWER_WIDTH, asideWidth - 16)
  const minWidth = Math.min(MIN_WORKSPACE_DRAWER_WIDTH, Math.max(0, maxWidth))
  const effectiveWidth = Math.round(Math.max(minWidth, Math.min(preferredWidth, maxWidth)))
  return { canPin, effectivePinned, effectiveWidth }
}

export function useWorkspaceDrawerWidth(
  visible: boolean,
  elementRef: RefObject<HTMLElement | null>,
  pinnedPreference: boolean
) {
  const preferredWidth = useSyncExternalStore(
    subscribeSharedWidth,
    getSharedPreferredWidth,
    () => DEFAULT_WORKSPACE_DRAWER_WIDTH
  )
  const [asideWidth, setAsideWidth] = useState<number | null>(null)

  useLayoutEffect(() => {
    const aside = elementRef.current?.closest<HTMLElement>('aside')
    if (!aside) return
    const update = () => {
      const next = Math.round(aside.getBoundingClientRect().width)
      setAsideWidth((prev) => (prev === next ? prev : next))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(aside)
    return () => observer.disconnect()
  }, [visible, elementRef])

  const layout = computeWorkspaceDrawerLayout(asideWidth, pinnedPreference, preferredWidth)

  useLayoutEffect(() => {
    if (!visible) return
    const aside = elementRef.current?.closest<HTMLElement>('aside')
    if (!aside) return
    aside.style.setProperty('--workspace-drawer-width', `${layout.effectiveWidth}px`)
  }, [visible, layout.effectiveWidth, elementRef])

  function resize(requested: number) {
    const currentAside =
      elementRef.current?.closest<HTMLElement>('aside')?.clientWidth ?? asideWidth
    const next = computeWorkspaceDrawerLayout(
      currentAside,
      pinnedPreference,
      requested
    ).effectiveWidth
    setSharedWorkspaceDrawerWidth(next)
  }

  return { ...layout, resize }
}
