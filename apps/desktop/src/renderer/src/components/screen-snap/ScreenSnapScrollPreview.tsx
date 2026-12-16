import { useLayoutEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  ScreenSnapBridge,
  ScreenSnapRect,
  ScreenSnapScrollPreview as Preview
} from '@cowoo/shared'
import { scrollPreviewBounds } from './screen-snap-preview-bounds'

export function ScreenSnapScrollPreview({
  api,
  scrolling,
  rect,
  toolbar
}: {
  api: ScreenSnapBridge
  scrolling: boolean
  rect: ScreenSnapRect
  toolbar: ScreenSnapRect
}) {
  const { t } = useTranslation()
  const [preview, setPreview] = useState<Preview>()
  // Subscribe while adjusting so the first sample cannot race the scrolling render.
  useLayoutEffect(() => api.onScrollPreview?.(setPreview), [api])
  if (!scrolling || !preview) return null
  const bounds = scrollPreviewBounds(
    rect,
    preview,
    { width: innerWidth, height: innerHeight },
    toolbar
  )
  if (!bounds) return null
  return (
    <img
      alt={t('screenSnap.scrollPreview', 'Scroll capture preview')}
      src={`data:image/jpeg;base64,${preview.jpeg}`}
      draggable={false}
      className="pointer-events-none absolute select-none rounded-md bg-card shadow-floating ring-1 ring-border"
      style={{ left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height }}
    />
  )
}
