import { useLayoutEffect, useRef, useState } from 'react'
import type { ScreenSnapBridge, ScreenSnapMarqueeState, ScreenSnapRect } from '@cowoo/shared'
import { Check, Scroll, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { ScreenSnapScrollPreview } from './ScreenSnapScrollPreview'

export function ScreenSnapScrollToolbar({
  api,
  state,
  rect,
  supported,
  busy
}: {
  api: ScreenSnapBridge
  state: Exclude<ScreenSnapMarqueeState, { phase: 'drawing' }>
  rect: ScreenSnapRect
  supported: boolean
  busy: boolean
}) {
  const { t } = useTranslation()
  const element = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ width: 280, height: 38 })
  const scrolling = state.phase === 'scrolling'
  const left = Math.max(8, Math.min(rect.x + rect.width - size.width, innerWidth - size.width - 8))
  const below = rect.y + rect.height + 8
  const above = rect.y - size.height - 8
  const top = below + size.height <= innerHeight - 8 ? below : Math.max(8, above)
  useLayoutEffect(() => {
    const div = element.current
    if (!div) return
    const observer = new ResizeObserver(() => {
      const bounds = div.getBoundingClientRect()
      setSize({ width: bounds.width, height: bounds.height })
    })
    observer.observe(div)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!scrolling) return
    void api.setScrollToolbarHover(false, { x: left, y: top, ...size })
    return () => {
      void api.setScrollToolbarHover(false)
    }
  }, [api, scrolling, left, top, size])

  return (
    <>
      <ScreenSnapScrollPreview
        api={api}
        scrolling={scrolling}
        rect={rect}
        toolbar={{ x: left, y: top, ...size }}
      />
      <div
        ref={element}
        className="absolute z-10 flex max-w-[calc(100vw-16px)] flex-wrap items-center gap-1 rounded-lg border border-border bg-card p-1.5 text-foreground shadow-floating"
        style={{ left, top }}
        onPointerEnter={() => {
          if (scrolling) void api.setScrollToolbarHover(true)
        }}
        onPointerLeave={() => {
          if (scrolling) void api.setScrollToolbarHover(false)
        }}
      >
        {scrolling ? (
          <>
            <span className="max-w-56 px-1 text-xs" role="status">
              {t(
                state.alignmentPending
                  ? 'screenSnap.scrollAlignmentPending'
                  : state.stopReason === 'windowChanged'
                    ? 'screenSnap.scrollWindowChanged'
                    : state.stopReason
                      ? 'screenSnap.scrollLimit'
                      : state.idleHint
                        ? 'screenSnap.scrollPaused'
                        : 'screenSnap.scrollDown'
              )}
              <span className="block text-muted-foreground">
                {t('screenSnap.scrollProgress', {
                  count: state.screens,
                  height: state.stitchedHeightPx
                })}
              </span>
            </span>
            <Button
              size="xs"
              disabled={busy}
              onClick={() => void api.finishScrollCapture(state.alignmentPending)}
            >
              {t(
                state.alignmentPending ? 'screenSnap.keepPartialScroll' : 'screenSnap.finishScroll'
              )}
            </Button>
          </>
        ) : (
          <>
            {supported && state.targetWindowId && rect.height >= 16 && (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => void api.startScrollCapture()}
              >
                <Scroll />
                {t('screenSnap.startScroll')}
              </Button>
            )}
            <Button size="xs" disabled={busy} onClick={() => void api.confirmMarquee()}>
              <Check />
              {t('screenSnap.confirmRegion')}
            </Button>
          </>
        )}
        <Button
          size={scrolling ? 'xs' : 'icon-xs'}
          variant="ghost"
          aria-label={t('screenSnap.cancelRegion')}
          onClick={() => void api.cancelScrollCapture()}
        >
          {scrolling ? t('screenSnap.cancelRegion') : <X />}
        </Button>
      </div>
    </>
  )
}
