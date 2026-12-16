import {
  overlayToScreen,
  type ScreenSnapCandidate,
  type ScreenSnapHover,
  type ScreenSnapRect,
  type ScreenSnapPoint
} from '@cowoo/shared'

export function isSwitchCandidate(a: ScreenSnapRect, b: ScreenSnapRect) {
  return (
    Math.max(
      Math.abs(a.x - b.x),
      Math.abs(a.y - b.y),
      Math.abs(a.width - b.width),
      Math.abs(a.height - b.height)
    ) > 6
  )
}

type HoverSelection = { hover: ScreenSnapHover; depth: number; point: ScreenSnapPoint }

function sameCandidate(a: ScreenSnapCandidate | undefined, b: ScreenSnapCandidate | undefined) {
  return Boolean(
    a &&
    b &&
    a.windowId === b.windowId &&
    a.mode === b.mode &&
    Math.abs(a.rect.x - b.rect.x) <= 2 &&
    Math.abs(a.rect.y - b.rect.y) <= 2 &&
    Math.abs(a.rect.width - b.rect.width) <= 2 &&
    Math.abs(a.rect.height - b.rect.height) <= 2
  )
}

export function preferredHoverDepth(
  previous: HoverSelection | null,
  next: ScreenSnapHover,
  point: ScreenSnapPoint
) {
  const fallback = Math.max(0, Math.min(next.candidates.length - 1, next.defaultIndex ?? 0))
  if (!previous || next.blockedSelf || previous.hover.blockedSelf) return fallback
  const old = previous.hover.candidates[previous.depth]
  const index = next.candidates.findIndex((candidate) => sameCandidate(old, candidate))
  if (index < 0 || !old) return fallback
  if (
    previous.hover.candidates.length === next.candidates.length &&
    previous.hover.candidates.every((candidate, at) =>
      sameCandidate(candidate, next.candidates[at])
    )
  )
    return index
  const distance = Math.hypot(point.x - previous.point.x, point.y - previous.point.y)
  const absolute = overlayToScreen(point, next.bounds)
  const inside =
    absolute.x >= old.rect.x &&
    absolute.y >= old.rect.y &&
    absolute.x < old.rect.x + old.rect.width &&
    absolute.y < old.rect.y + old.rect.height
  const scoreGain = (next.scores?.[fallback] ?? 0) - (next.scores?.[index] ?? 0)
  return distance < 6 && inside && scoreGain < 15 ? index : fallback
}
