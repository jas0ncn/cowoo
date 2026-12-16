import type { ScreenSnapRect, ScreenSnapSessionState, ScreenSnapScrollPreview } from '@cowoo/shared'

import { webScreenSnapEvents } from './web-screen-snap-fixtures'

export function webScreenSnapMarquee(
  getState: () => ScreenSnapSessionState,
  update: (patch: Partial<ScreenSnapSessionState>) => void,
  blocked: boolean
) {
  const previews = webScreenSnapEvents<ScreenSnapScrollPreview>()
  function stageRegion(
    rect: NonNullable<ScreenSnapSessionState['overlayBounds']>,
    scrollCapture?: { screens: number; frameCount: number }
  ): Partial<ScreenSnapSessionState> {
    const bounds = {
      width: Math.max(1, Math.round(rect.width)),
      height: Math.max(1, Math.round(rect.height))
    }
    return {
      mode: getState().mode === 'repicking' ? 'chatting' : 'locked',
      marqueeState: null,
      stage: {
        id: crypto.randomUUID(),
        hasImage: Boolean(scrollCapture),
        context: { mode: 'region', appName: 'Screen', bounds, scrollCapture }
      }
    }
  }
  return {
    onScrollPreview: previews.on,
    startMarquee: async () =>
      update({
        mode: getState().mode === 'chatting' ? 'repicking' : getState().mode,
        marqueeState: { phase: 'drawing' }
      }),
    setMarqueeRect: async (rect: ScreenSnapRect) => {
      if (blocked) return
      update({
        marqueeState: { phase: 'adjusting', rect, targetAppName: 'Screen', targetWindowId: 1 }
      })
    },
    confirmMarquee: async () => {
      const selection = getState().marqueeState
      if (selection?.phase !== 'adjusting') return
      update(stageRegion(selection.rect))
    },
    startScrollCapture: async () => {
      const selection = getState().marqueeState
      if (selection?.phase !== 'adjusting') return
      update({
        marqueeState: {
          ...selection,
          phase: 'scrolling',
          frameCount: 2,
          stitchedHeightPx: Math.round(selection.rect.height * 1.5),
          screens: 2,
          stopReason: null,
          idleHint: false
        }
      })
      const { width, height } = selection.rect
      const scale = Math.min(1, 320 / width, 960 / (height * 1.5))
      const canvas = drawWebCapture({
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * 1.5 * scale))
      })
      if (canvas)
        previews.emit({
          width: canvas.width,
          height: canvas.height,
          jpeg: canvas.toDataURL('image/jpeg').split(',')[1]!
        })
    },
    finishScrollCapture: async () => {
      const selection = getState().marqueeState
      if (selection?.phase === 'scrolling')
        update(
          stageRegion(
            { ...selection.rect, height: selection.stitchedHeightPx },
            { screens: selection.screens, frameCount: selection.frameCount }
          )
        )
    },
    cancelScrollCapture: async () =>
      update({
        mode: getState().mode === 'repicking' ? 'chatting' : 'picking',
        marqueeState: null
      }),
    setScrollToolbarHover: async () => {}
  }
}

function drawWebCapture(bounds: { width: number; height: number }) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.min(1600, bounds.width)
  canvas.height = Math.min(12_000, bounds.height)
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#2b59ff'
  for (let y = 12, row = 1; y < canvas.height; y += 32, row++)
    ctx.fillRect(12, y, (canvas.width - 24) * (0.5 + (row % 4) / 8), 18)
  return canvas
}

export function webScreenSnapLongImage(bounds: { width: number; height: number }) {
  const canvas = drawWebCapture(bounds)
  if (!canvas) return null
  return { mimeType: 'image/png' as const, base64: canvas.toDataURL('image/png').split(',')[1]! }
}
