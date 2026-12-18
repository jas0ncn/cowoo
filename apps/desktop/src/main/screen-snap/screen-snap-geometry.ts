import type { Point, Rectangle, Size } from 'electron'
import type { ScreenSnapRect } from '@cowoo/shared'

const MARGIN = 16
const GAP = 12

export function containsScreenPoint(rect: Rectangle, point: Point) {
  return (
    point.x >= rect.x &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y &&
    point.y < rect.y + rect.height
  )
}

export function computeExpandedPanelBounds(anchor: Point, size: Size, area: Rectangle): Rectangle {
  const width = Math.round(Math.min(size.width, area.width - 2 * MARGIN))
  const height = Math.round(Math.min(size.height, area.height - 2 * MARGIN))
  const x = Math.round(
    Math.max(area.x + MARGIN, Math.min(anchor.x, area.x + area.width - width - MARGIN))
  )
  const y = Math.round(
    Math.max(area.y + MARGIN, Math.min(anchor.y, area.y + area.height - height - MARGIN))
  )
  return { x, y, width, height }
}

export function computeLockedPanelBounds(
  selection: ScreenSnapRect,
  cursor: Point,
  size: Size,
  area: Rectangle
): Rectangle {
  const right = selection.x + selection.width
  const bottom = selection.y + selection.height
  const positions = [
    { x: cursor.x + GAP, y: bottom + GAP },
    { x: cursor.x + GAP, y: selection.y - size.height - GAP },
    { x: right + GAP, y: cursor.y + GAP },
    { x: selection.x - size.width - GAP, y: cursor.y + GAP }
  ]
  for (const position of positions) {
    const result = computeExpandedPanelBounds(position, size, area)
    if (
      result.x + result.width <= selection.x ||
      result.x >= right ||
      result.y + result.height <= selection.y ||
      result.y >= bottom
    )
      return result
  }
  return computeExpandedPanelBounds(
    {
      x: cursor.x + GAP,
      y: Math.min(bottom - size.height - MARGIN, cursor.y + GAP)
    },
    size,
    area
  )
}

export function sameScreenRect(a: Rectangle | null | undefined, b: Rectangle | null | undefined) {
  return (
    a === b ||
    Boolean(a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height)
  )
}

export function clampScreenRect(
  rect: ScreenSnapRect,
  bounds: ScreenSnapRect
): ScreenSnapRect | null {
  const x = Math.max(rect.x, bounds.x)
  const y = Math.max(rect.y, bounds.y)
  const width = Math.min(rect.x + rect.width, bounds.x + bounds.width) - x
  const height = Math.min(rect.y + rect.height, bounds.y + bounds.height) - y
  return width > 0 && height > 0 ? { x, y, width, height } : null
}

export function findPanelOutsideSelection(
  bounds: Rectangle,
  selection: ScreenSnapRect,
  area: Rectangle
) {
  const toolbarArea = { ...selection, y: selection.y - 54, height: selection.height + 108 }
  if (!clampScreenRect(bounds, toolbarArea)) return bounds
  const inset = 12
  const placements = [
    { ...bounds, y: toolbarArea.y - bounds.height - inset },
    { ...bounds, y: toolbarArea.y + toolbarArea.height + inset },
    { ...bounds, x: toolbarArea.x - bounds.width - inset },
    { ...bounds, x: toolbarArea.x + toolbarArea.width + inset }
  ].map((position) => computeExpandedPanelBounds(position, bounds, area))
  return placements.find((position) => !clampScreenRect(position, toolbarArea))
}
