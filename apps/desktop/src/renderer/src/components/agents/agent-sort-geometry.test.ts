import { describe, expect, it } from 'vitest'
import {
  buildFullActiveOrder,
  computeAutoScrollDelta,
  isPointInSortBounds,
  reorderVisibleIds,
  resolveHorizontalGridDropIndex,
  resolveVerticalListDropIndex,
  type SortRect
} from './agent-sort-geometry'

function rect(left: number, top: number, width: number, height: number): SortRect {
  return { left, top, right: left + width, bottom: top + height, width, height }
}

describe('agent-sort-geometry', () => {
  it('resolves 1D horizontal drop indices and clamps past pinned tail buttons', () => {
    const row = [rect(0, 0, 28, 28), rect(34, 0, 28, 28), rect(68, 0, 28, 28)]
    expect(resolveHorizontalGridDropIndex({ x: -10, y: 14 }, row)).toBe(0)
    expect(resolveHorizontalGridDropIndex({ x: 14, y: 14 }, row)).toBe(0)
    expect(resolveHorizontalGridDropIndex({ x: 48, y: 14 }, row)).toBe(1)
    expect(resolveHorizontalGridDropIndex({ x: 82, y: 14 }, row)).toBe(2)
    // Pointer over pinned +N / + buttons past the last agent clamps to last draggable slot.
    expect(resolveHorizontalGridDropIndex({ x: 160, y: 14 }, row)).toBe(2)
  })

  it('resolves 2D wrapped flex-grid drop indices across multiple rows', () => {
    const grid = [
      rect(0, 0, 28, 28),
      rect(34, 0, 28, 28),
      rect(68, 0, 28, 28),
      rect(102, 0, 28, 28),
      rect(0, 34, 28, 28),
      rect(34, 34, 28, 28)
    ]
    expect(resolveHorizontalGridDropIndex({ x: 75, y: 10 }, grid)).toBe(2)
    expect(resolveHorizontalGridDropIndex({ x: 12, y: 45 }, grid)).toBe(4)
    expect(resolveHorizontalGridDropIndex({ x: 48, y: 45 }, grid)).toBe(5)
    // Right side of shorter second row clamps to last item in row 2 (index 5), never jumping to row 1.
    expect(resolveHorizontalGridDropIndex({ x: 120, y: 45 }, grid)).toBe(5)
  })

  it('resolves 1D vertical list drop indices and clamps at top and bottom', () => {
    const cards = [rect(0, 0, 240, 48), rect(0, 52, 240, 48), rect(0, 104, 240, 48)]
    expect(resolveVerticalListDropIndex({ x: 100, y: -20 }, cards)).toBe(0)
    expect(resolveVerticalListDropIndex({ x: 100, y: 20 }, cards)).toBe(0)
    expect(resolveVerticalListDropIndex({ x: 100, y: 76 }, cards)).toBe(1)
    expect(resolveVerticalListDropIndex({ x: 100, y: 130 }, cards)).toBe(2)
    expect(resolveVerticalListDropIndex({ x: 100, y: 400 }, cards)).toBe(2)
  })

  it('detects sort bounds with 24px tolerance padding', () => {
    const box = rect(100, 200, 180, 60)
    expect(isPointInSortBounds({ x: 150, y: 220 }, box)).toBe(true)
    expect(isPointInSortBounds({ x: 76, y: 176 }, box)).toBe(true)
    expect(isPointInSortBounds({ x: 304, y: 284 }, box)).toBe(true)
    expect(isPointInSortBounds({ x: 75, y: 220 }, box)).toBe(false)
    expect(isPointInSortBounds({ x: 150, y: 285 }, box)).toBe(false)
  })

  it('computes proportional auto-scroll delta inside the 36px top/bottom edge bands', () => {
    const viewport = rect(0, 100, 280, 400)
    expect(computeAutoScrollDelta(300, viewport)).toBe(0)
    expect(computeAutoScrollDelta(136, viewport)).toBe(0)
    expect(computeAutoScrollDelta(464, viewport)).toBe(0)

    const nearTop = computeAutoScrollDelta(120, viewport)
    const atTop = computeAutoScrollDelta(100, viewport)
    expect(nearTop).toBeLessThan(0)
    expect(atTop).toBe(-14)
    expect(atTop).toBeLessThan(nearTop)

    const nearBottom = computeAutoScrollDelta(480, viewport)
    const atBottom = computeAutoScrollDelta(500, viewport)
    expect(nearBottom).toBeGreaterThan(0)
    expect(atBottom).toBe(14)
    expect(atBottom).toBeGreaterThan(nearBottom)
  })

  it('reconstructs full active order from collapsed visible slice without disturbing hidden tail', () => {
    const full = ['lead', 'ar', 'dev', 'pm', 'qa', 'ui']
    const visible = ['lead', 'ar', 'dev']
    expect(reorderVisibleIds(visible, 'dev', 0)).toEqual(['dev', 'lead', 'ar'])
    expect(buildFullActiveOrder(full, visible, 'dev', 0)).toEqual([
      'dev',
      'lead',
      'ar',
      'pm',
      'qa',
      'ui'
    ])
    // Gracefully ignores concurrently removed agents in stale visible slice.
    expect(buildFullActiveOrder(['lead', 'dev', 'pm'], ['lead', 'ar', 'dev'], 'dev', 0)).toEqual([
      'dev',
      'lead',
      'pm'
    ])
  })
})
