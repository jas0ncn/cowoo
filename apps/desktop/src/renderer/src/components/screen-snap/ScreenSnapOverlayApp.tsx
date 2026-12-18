import { screenToOverlay, type ScreenSnapPoint, type ScreenSnapRect } from '@cowoo/shared'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'
import { ScreenSnapMarqueeBox } from './ScreenSnapMarqueeBox'
import { ScreenSnapScrollToolbar } from './ScreenSnapScrollToolbar'
import { ScreenSnapSelectionFrame } from './ScreenSnapSelectionFrame'
import { notifyScreenSnapOverlayPress } from './screen-snap-picker-dismissal'
import { isSwitchCandidate } from './screen-snap-hover-selection'
import { useScreenSnapHover } from './use-screen-snap-hover'
import { useScreenSnapState } from './use-screen-snap-state'

function dragRect(from: ScreenSnapPoint, to: ScreenSnapPoint): ScreenSnapRect {
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    width: Math.abs(from.x - to.x),
    height: Math.abs(from.y - to.y)
  }
}

function windowPoint(event: PointerEvent): ScreenSnapPoint {
  return { x: event.clientX, y: event.clientY }
}

export function ScreenSnapOverlayApp() {
  const { t } = useTranslation()
  const api = window.cowooDesktop?.screenSnap
  const state = useScreenSnapState()
  const [shake, setShake] = useState(0)
  const [cursor, setCursor] = useState<ScreenSnapPoint | null>(null)
  const [marquee, setMarquee] = useState<ScreenSnapRect | null>(null)
  const start = useRef<ScreenSnapPoint | null>(null)
  const bounds = state?.overlayBounds
  const picking = state?.mode === 'picking' || state?.mode === 'repicking'
  const phase = state?.marqueeState?.phase
  const activeRect =
    state?.marqueeState && state.marqueeState.phase !== 'drawing' && bounds
      ? screenToOverlay(state.marqueeState.rect, bounds)
      : null
  const locked = state?.mode === 'locked'
  const drawing = (picking || locked) && !activeRect
  const { hover, depth, step, hit } = useScreenSnapHover({
    api,
    bounds,
    enabled: drawing && !state?.busy && !state?.submitting,
    initialPoint: picking && !phase ? state?.initialPoint : null,
    dragging: start
  })
  const self = drawing && (hover?.blockedSelf || state?.pointerOverSelf)
  const canMarquee =
    state?.permissions.screenRecording && !state.permissions.screenRecordingRequiresRestart

  useEffect(() => {
    const reset = () => {
      setCursor(null)
      setMarquee(null)
      start.current = null
    }
    reset()
    return api?.onDisplay(reset)
  }, [api, picking, bounds?.x, bounds?.y, bounds?.width, bounds?.height])

  useEffect(() => api?.onHoverClear(() => setCursor(null)), [api])

  function move(event: PointerEvent<HTMLElement>) {
    if (!api || !drawing || state?.busy || state?.submitting) return
    const point = windowPoint(event)
    setCursor(point)
    if (start.current) {
      const rect = dragRect(start.current, point)
      if (canMarquee && Math.hypot(rect.width, rect.height) > 8) {
        setMarquee(rect)
      }
      return
    }
    hit(point)
  }

  function press(event: PointerEvent<HTMLElement>) {
    if (!drawing || state?.busy || state?.submitting || event.button !== 0) return
    if (self) {
      setCursor(windowPoint(event))
      setShake((value) => value + 1)
      return
    }
    start.current = windowPoint(event)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function release(event: PointerEvent<HTMLElement>) {
    if (!start.current || !api || !drawing) return
    const point = windowPoint(event)
    const origin = start.current
    const region = dragRect(origin, point)
    const dragging = canMarquee && Math.hypot(region.width, region.height) > 8
    start.current = null
    setMarquee(null)
    if (dragging) {
      if (region.width >= 8 && region.height >= 8) {
        void api.setMarqueeRect(region, origin)
      }
    } else if (phase !== 'drawing') {
      void api.lock({ sample: hover?.id, depth, point })
    }
  }

  const candidate = hover?.candidates[depth]
  const selection = locked && !phase && !marquee && state.selection
  const preview =
    !self &&
    drawing &&
    !phase &&
    candidate &&
    (!selection || isSwitchCandidate(candidate.rect, selection.rect))
  const rect = marquee ?? (preview && bounds ? screenToOverlay(candidate.rect, bounds) : null)
  const showHint = drawing && cursor && !marquee && (!candidate || self) && !state?.busy
  return (
    <main
      className={cn(
        'screen-snap-overlay fixed inset-0 touch-none select-none',
        drawing && 'cursor-crosshair',
        ((!picking && !locked) || state?.submitting) && 'opacity-0'
      )}
      onPointerMove={move}
      onPointerDownCapture={notifyScreenSnapOverlayPress}
      onPointerDown={press}
      onPointerUp={release}
      onPointerCancel={() => {
        start.current = null
        setMarquee(null)
      }}
      onWheel={(event) => {
        if (drawing && !phase && !marquee && event.deltaY) step(-Math.sign(event.deltaY))
      }}
    >
      {activeRect && api && state?.marqueeState && state.marqueeState.phase !== 'drawing' && (
        <>
          <ScreenSnapMarqueeBox
            rect={activeRect}
            editable={phase === 'adjusting' && !state.busy}
            onEdit={(next) => void api.setMarqueeRect(next)}
            onConfirm={() => void api.confirmMarquee()}
          />
          <ScreenSnapScrollToolbar
            api={api}
            state={state.marqueeState}
            rect={activeRect}
            supported={state.scrollCaptureSupported}
            busy={state.busy}
          />
        </>
      )}
      {selection && bounds && (
        <ScreenSnapSelectionFrame
          rect={screenToOverlay(selection.rect, bounds)}
          candidate={selection}
          locked
          marquee={false}
        />
      )}
      {rect && (
        <ScreenSnapSelectionFrame
          rect={rect}
          candidate={candidate ?? undefined}
          locked={false}
          switching={locked && !marquee}
          marquee={Boolean(marquee)}
        />
      )}
      {showHint && (
        <div
          key={self ? shake : 'hint'}
          className={cn(
            'pointer-events-none absolute z-30 max-w-64 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs shadow-sm',
            self && 'border-foreground/50 font-medium',
            self && shake > 0 && 'screen-snap-self-shake'
          )}
          style={{
            left: Math.max(8, Math.min(cursor.x + 16, innerWidth - 264)),
            top: Math.max(8, Math.min(cursor.y + 20, innerHeight - 60))
          }}
        >
          {t(
            self
              ? 'screenSnap.selectOtherApp'
              : phase === 'drawing'
                ? 'screenSnap.dragHint'
                : 'screenSnap.hoverHint'
          )}
        </div>
      )}
    </main>
  )
}
