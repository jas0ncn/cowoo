import type { ScreenSnapCandidate, ScreenSnapHover } from '@cowoo/shared'
import { expect, it } from 'vitest'
import { preferredHoverDepth, isSwitchCandidate } from './screen-snap-hover-selection'

const bounds = { x: 0, y: 37, width: 1400, height: 800 }
function candidate(x: number, width: number): ScreenSnapCandidate {
  return { mode: 'element', windowId: 1, appName: 'Fixture', rect: { x, y: 60, width, height: 40 } }
}
const link = candidate(100, 65)
const row = candidate(90, 400)
const previous: ScreenSnapHover = {
  id: 1,
  bounds,
  blockedSelf: false,
  defaultIndex: 1,
  candidates: [link, row]
}

it('starts on the recommended block and preserves locally stepped depth across identical samples', () => {
  const point = { x: 154, y: 37 }
  expect(preferredHoverDepth(null, previous, point)).toBe(1)
  expect(
    preferredHoverDepth({ point, hover: previous, depth: 0 }, { ...previous, id: 2 }, point)
  ).toBe(0)
})

it('holds the current block within six pixels unless a new candidate has a clear score gain', () => {
  const point = { x: 154, y: 37 }
  const onePixel = { x: 155, y: 37 }
  const current = { point, hover: previous, depth: 1 }
  const next = {
    ...previous,
    id: 2,
    defaultIndex: 0,
    candidates: [candidate(148, 120), row],
    scores: [108, 100]
  }
  expect(preferredHoverDepth(current, next, onePixel)).toBe(1)
  expect(preferredHoverDepth(current, { ...next, scores: [115, 100] }, onePixel)).toBe(0)
  expect(preferredHoverDepth(current, next, { x: 160, y: 37 })).toBe(0)
  expect(
    preferredHoverDepth(current, { ...next, blockedSelf: true, candidates: [] }, onePixel)
  ).toBe(0)
})

it('only shows the switch frame for a distinct rectangle beyond the six pixel tolerance', () => {
  expect(isSwitchCandidate(row.rect, { ...row.rect, y: 66 })).toBe(false)
  expect(isSwitchCandidate(row.rect, { ...row.rect, width: 407 })).toBe(true)
  expect(isSwitchCandidate(row.rect, link.rect)).toBe(true)
})
