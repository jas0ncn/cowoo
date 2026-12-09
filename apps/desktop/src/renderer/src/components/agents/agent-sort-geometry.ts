export interface SortPoint {
  readonly x: number
  readonly y: number
}

export interface SortRect {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
  readonly width: number
  readonly height: number
}

export const DRAG_THRESHOLD_PX = 6
export const OUTSIDE_BOUNDS_PADDING_PX = 24
export const AUTO_SCROLL_EDGE_PX = 36
export const HOVER_EXPAND_DELAY_MS = 400

export function isPointInRect(point: SortPoint, rect: SortRect): boolean {
  return (
    point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom
  )
}

export function isPointInSortBounds(
  point: SortPoint,
  containerRect: SortRect,
  padding = OUTSIDE_BOUNDS_PADDING_PX
): boolean {
  return (
    point.x >= containerRect.left - padding &&
    point.x <= containerRect.right + padding &&
    point.y >= containerRect.top - padding &&
    point.y <= containerRect.bottom + padding
  )
}

interface VisualRowItem {
  readonly index: number
  readonly centerX: number
  readonly centerY: number
  readonly rect: SortRect
}

interface VisualRow {
  top: number
  bottom: number
  refCenterY: number
  refHeight: number
  readonly items: VisualRowItem[]
}

export function resolveHorizontalGridDropIndex(
  point: SortPoint,
  itemRects: readonly SortRect[]
): number {
  if (itemRects.length <= 1) return 0

  const rows: VisualRow[] = []
  for (let index = 0; index < itemRects.length; index += 1) {
    const rect = itemRects[index]!
    const item: VisualRowItem = {
      index,
      centerX: rect.left + rect.width / 2,
      centerY: rect.top + rect.height / 2,
      rect
    }
    const lastRow = rows[rows.length - 1]
    if (
      lastRow &&
      Math.abs(item.centerY - lastRow.refCenterY) <= Math.max(rect.height, lastRow.refHeight) * 0.55
    ) {
      lastRow.items.push(item)
      lastRow.top = Math.min(lastRow.top, rect.top)
      lastRow.bottom = Math.max(lastRow.bottom, rect.bottom)
    } else {
      rows.push({
        top: rect.top,
        bottom: rect.bottom,
        refCenterY: item.centerY,
        refHeight: rect.height,
        items: [item]
      })
    }
  }

  let selectedRow = rows[0]!
  if (point.y >= rows[rows.length - 1]!.top) {
    selectedRow = rows[rows.length - 1]!
  } else if (point.y > rows[0]!.bottom) {
    let bestDistance = Number.POSITIVE_INFINITY
    for (const row of rows) {
      if (point.y >= row.top && point.y <= row.bottom) {
        selectedRow = row
        break
      }
      const dist = Math.abs(point.y - (row.top + row.bottom) / 2)
      if (dist < bestDistance) {
        bestDistance = dist
        selectedRow = row
      }
    }
  }

  let bestIndex = selectedRow.items[0]!.index
  let bestDistance = Number.POSITIVE_INFINITY
  for (const item of selectedRow.items) {
    const dist = Math.abs(point.x - item.centerX)
    if (dist < bestDistance) {
      bestDistance = dist
      bestIndex = item.index
    }
  }
  return Math.max(0, Math.min(itemRects.length - 1, bestIndex))
}

export function resolveVerticalListDropIndex(
  point: SortPoint,
  itemRects: readonly SortRect[]
): number {
  if (itemRects.length <= 1) return 0
  let bestIndex = 0
  let bestDistance = Number.POSITIVE_INFINITY
  for (let index = 0; index < itemRects.length; index += 1) {
    const rect = itemRects[index]!
    const centerY = rect.top + rect.height / 2
    const dist = Math.abs(point.y - centerY)
    if (dist < bestDistance) {
      bestDistance = dist
      bestIndex = index
    }
  }
  return Math.max(0, Math.min(itemRects.length - 1, bestIndex))
}

export function computeAutoScrollDelta(
  clientY: number,
  scrollRect: SortRect,
  edgePx = AUTO_SCROLL_EDGE_PX
): number {
  if (scrollRect.height <= 0 || edgePx <= 0) return 0
  if (clientY < scrollRect.top + edgePx) {
    const ratio = Math.min(1, Math.max(0, (scrollRect.top + edgePx - clientY) / edgePx))
    return -Math.round(4 + ratio * 10)
  }
  if (clientY > scrollRect.bottom - edgePx) {
    const ratio = Math.min(1, Math.max(0, (clientY - (scrollRect.bottom - edgePx)) / edgePx))
    return Math.round(4 + ratio * 10)
  }
  return 0
}

export function reorderVisibleIds(
  visibleIds: readonly string[],
  draggedId: string,
  targetIndex: number
): string[] {
  const sourceIndex = visibleIds.indexOf(draggedId)
  if (sourceIndex === -1) return [...visibleIds]
  const clamped = Math.max(0, Math.min(visibleIds.length - 1, targetIndex))
  if (clamped === sourceIndex) return [...visibleIds]
  const next = [...visibleIds]
  const [moved] = next.splice(sourceIndex, 1)
  next.splice(clamped, 0, moved!)
  return next
}

export function buildFullActiveOrder(
  fullActiveIds: readonly string[],
  visibleIds: readonly string[],
  draggedId: string,
  targetVisibleIndex: number
): string[] {
  const fullSet = new Set(fullActiveIds)
  const liveVisible = visibleIds.filter((id) => fullSet.has(id))
  if (!liveVisible.includes(draggedId)) return [...fullActiveIds]
  const reorderedVisible = reorderVisibleIds(liveVisible, draggedId, targetVisibleIndex)
  const visibleSet = new Set(reorderedVisible)
  const tail = fullActiveIds.filter((id) => !visibleSet.has(id))
  return [...reorderedVisible, ...tail]
}
