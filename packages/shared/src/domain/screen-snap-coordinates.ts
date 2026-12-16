import type { ScreenSnapPoint } from './screen-snap-bridge.js'

export function overlayToScreen<T extends ScreenSnapPoint>(value: T, origin: ScreenSnapPoint): T {
  return { ...value, x: value.x + origin.x, y: value.y + origin.y }
}

export function screenToOverlay<T extends ScreenSnapPoint>(value: T, origin: ScreenSnapPoint): T {
  return { ...value, x: value.x - origin.x, y: value.y - origin.y }
}
