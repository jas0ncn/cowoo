import { expect, it } from 'vitest'
import { computeExpandedPanelBounds, computeLockedPanelBounds } from './screen-snap-geometry.js'

const area = { x: -1000, y: -80, width: 1000, height: 800 }
const size = { width: 340, height: 120 }

it.each([
  [
    { x: -600, y: 120, width: 300, height: 120 },
    { x: -420, y: 130 },
    { x: -408, y: 252 }
  ],
  [
    { x: -600, y: 580, width: 300, height: 120 },
    { x: -420, y: 650 },
    { x: -408, y: 448 }
  ],
  [
    { x: -940, y: -50, width: 580, height: 760 },
    { x: -380, y: 130 },
    { x: -356, y: 142 }
  ],
  [
    { x: -490, y: -50, width: 455, height: 760 },
    { x: -380, y: 130 },
    { x: -842, y: 142 }
  ],
  [
    { x: -990, y: -50, width: 980, height: 760 },
    { x: -380, y: 660 },
    { x: -368, y: 574 }
  ]
])(
  'fits the locked capsule on a display with negative coordinates',
  (selection, cursor, expected) => {
    expect(computeLockedPanelBounds(selection, cursor, size, area)).toEqual({
      ...size,
      ...expected
    })
  }
)

it('clamps the expanded chat back inside the safe work area', () => {
  expect(computeExpandedPanelBounds({ x: -40, y: 700 }, { width: 396, height: 520 }, area)).toEqual(
    { x: -412, y: 184, width: 396, height: 520 }
  )
})
