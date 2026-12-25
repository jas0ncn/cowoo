import { describe, expect, it } from 'vitest'
import {
  clampPdfPage,
  computePdfPageLayout,
  computePdfScale,
  findPageAtScrollOffset,
  nextPdfRotation,
  stepPdfZoom
} from './pdf-layout'

describe('pdf-layout', () => {
  it('computes fit-width and fit-page scales across 0/90/180/270 rotations', () => {
    const a4 = { width: 600, height: 800 }
    const container = { width: 636, height: 832 }

    expect(computePdfScale('fit-width', container, a4, 0, 1)).toBeCloseTo(1, 3)
    expect(computePdfScale('fit-width', container, a4, 180, 1)).toBeCloseTo(1, 3)
    // Rotated 90/270 swaps width and height (effective width 800 -> 600/800 = 0.75).
    expect(computePdfScale('fit-width', container, a4, 90, 1)).toBeCloseTo(0.75, 3)
    expect(computePdfScale('fit-width', container, a4, 270, 1)).toBeCloseTo(0.75, 3)

    expect(computePdfScale('fit-page', { width: 636, height: 432 }, a4, 0, 1)).toBeCloseTo(0.5, 3)
    expect(computePdfScale('fit-page', { width: 636, height: 432 }, a4, 90, 1)).toBeCloseTo(
      400 / 600,
      3
    )
    expect(computePdfScale('custom', container, a4, 0, 1.5)).toBe(1.5)
    expect(computePdfScale('custom', container, a4, 0, 10)).toBe(4)
    expect(computePdfScale('custom', container, a4, 0, 0.05)).toBe(0.25)
  })

  it('steps zoom ladder, rotates clockwise, and clamps page numbers on reload', () => {
    expect(stepPdfZoom(1, 'in')).toBe(1.1)
    expect(stepPdfZoom(1, 'out')).toBe(0.85)
    expect(stepPdfZoom(4, 'in')).toBe(4)
    expect(stepPdfZoom(0.25, 'out')).toBe(0.25)

    expect(nextPdfRotation(0)).toBe(90)
    expect(nextPdfRotation(90)).toBe(180)
    expect(nextPdfRotation(180)).toBe(270)
    expect(nextPdfRotation(270)).toBe(0)

    expect(clampPdfPage(12, 5)).toBe(5)
    expect(clampPdfPage(0, 5)).toBe(1)
    expect(clampPdfPage(3, 5)).toBe(3)
  })

  it('tracks active page and offset ratio from scroll top', () => {
    const { metrics } = computePdfPageLayout(
      [
        { width: 600, height: 800 },
        { width: 600, height: 800 },
        { width: 600, height: 800 }
      ],
      1,
      0
    )
    expect(metrics[0]?.top).toBe(16)
    expect(metrics[1]?.top).toBe(828)
    expect(findPageAtScrollOffset(metrics, 0, 600).page).toBe(1)
    expect(findPageAtScrollOffset(metrics, 840, 600).page).toBe(2)
    expect(findPageAtScrollOffset(metrics, 1700, 600).page).toBe(3)
  })
})
