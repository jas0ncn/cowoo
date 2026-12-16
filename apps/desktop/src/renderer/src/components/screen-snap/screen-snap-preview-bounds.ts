import type { ScreenSnapRect, ScreenSnapScrollPreview } from '@cowoo/shared'

const gap = 10
const right = (r: ScreenSnapRect) => r.x + r.width
const bottom = (r: ScreenSnapRect) => r.y + r.height

function around(area: ScreenSnapRect, obstacle: ScreenSnapRect): ScreenSnapRect[] {
  const left = obstacle.x - gap
  const top = obstacle.y - gap
  const x = right(obstacle) + gap
  const y = bottom(obstacle) + gap
  if (x <= area.x || y <= area.y || left >= right(area) || top >= bottom(area)) return [area]
  return [
    { ...area, x, width: right(area) - x },
    { ...area, width: left - area.x },
    { ...area, y, height: bottom(area) - y },
    { ...area, height: top - area.y }
  ].filter((r) => r.width > 0 && r.height > 0)
}

export function scrollPreviewBounds(
  selection: ScreenSnapRect,
  preview: ScreenSnapScrollPreview,
  viewport: { width: number; height: number },
  toolbar: ScreenSnapRect
): ScreenSnapRect | undefined {
  const screen = {
    x: gap,
    y: gap,
    width: viewport.width - gap * 2,
    height: viewport.height - gap * 2
  }
  const desired = Math.min(264, viewport.width * 0.24, Math.max(148, selection.width / 3))
  const free = (area: ScreenSnapRect) =>
    around(area, toolbar).flatMap((r) => (preview.panel ? around(r, preview.panel) : [r]))

  function fit(areas: ScreenSnapRect[], inset: boolean) {
    let best: ScreenSnapRect | undefined
    for (const area of areas) {
      const maxWidth = inset ? Math.min(112, desired) : desired
      const maxHeight = inset ? screen.height * 0.42 : 760
      const scale = Math.min(
        Math.min(area.width, maxWidth) / preview.width,
        Math.min(area.height, maxHeight) / preview.height
      )
      const width = Math.round(preview.width * scale)
      const height = Math.round(preview.height * scale)
      if (width < 1 || height < 1 || (best && width <= best.width * 1.15)) continue
      const x =
        area.x >= right(selection) ? area.x : Math.min(right(area), right(selection)) - width
      const y = Math.min(bottom(selection), bottom(area)) - height
      best = { x: Math.max(area.x, x), y: Math.max(area.y, y), width, height }
    }
    return best
  }

  const outside = fit(around(screen, selection).flatMap(free), false)
  if (outside && (outside.width >= 84 || outside.height >= screen.height * 0.5)) return outside
  // Full-screen regions can leave no room outside. Keep the inset small and clear of controls.
  return fit(free(screen), true) ?? outside
}
