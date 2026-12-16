import { expect, it } from 'vitest'
import type { ScreenSnapRect } from '@cowoo/shared'
import { scrollPreviewBounds } from './screen-snap-preview-bounds'

const screen = { width: 1440, height: 960 }
const selection = { x: 120, y: 110, width: 720, height: 640 }
const thumbnail = { width: 400, height: 480, jpeg: '' }
const toolbar = { x: 580, y: 758, width: 260, height: 56 }

function overlaps(a: ScreenSnapRect, b: ScreenSnapRect) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

it('grows the accepted image upward beside the selection without changing its aspect ratio', () => {
  const first = scrollPreviewBounds(selection, thumbnail, screen, toolbar)!
  const second = scrollPreviewBounds(selection, { ...thumbnail, height: 960 }, screen, toolbar)!
  expect(first.x).toBe(selection.x + selection.width + 10)
  expect(second.x).toBe(first.x)
  expect(second.width).toBe(first.width)
  expect(second.height).toBe(first.height * 2)
  expect(second.y + second.height).toBe(selection.y + selection.height)
})

it('uses the left side if the right edge or the conversation panel is in the way', () => {
  const edge = { ...selection, x: 700 }
  const left = scrollPreviewBounds(edge, thumbnail, screen, { ...toolbar, x: 1160 })!
  expect(left.x + left.width).toBeLessThan(edge.x)
  const middle = { ...selection, x: 320 }
  const panel = { x: 1045, y: 0, width: 390, height: 900 }
  const clear = scrollPreviewBounds(middle, { ...thumbnail, panel }, screen, toolbar)!
  expect(clear.x + clear.width).toBeLessThan(middle.x)
  expect(overlaps(clear, panel)).toBe(false)
})

it('keeps tall, wide and inset previews on the active screen and off the controls', () => {
  const tool = { x: 1110, y: 10, width: 322, height: 62 }
  for (const region of [
    selection,
    { x: 0, y: 0, ...screen },
    { x: 5, y: 200, width: 1430, height: 130 }
  ]) {
    for (const image of [{ width: 420, height: 80 }, { width: 104, height: 1280 }, thumbnail]) {
      const result = scrollPreviewBounds(region, { ...image, jpeg: '' }, screen, tool)!
      expect(result.x).toBeGreaterThanOrEqual(10)
      expect(result.y).toBeGreaterThanOrEqual(10)
      expect(result.x + result.width).toBeLessThanOrEqual(screen.width - 10)
      expect(result.y + result.height).toBeLessThanOrEqual(screen.height - 10)
      expect(overlaps(result, tool)).toBe(false)
      if (region.width < screen.width) expect(overlaps(result, region)).toBe(false)
    }
  }
})
