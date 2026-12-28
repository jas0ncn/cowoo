import { MoveHorizontal } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@/lib/class-names'

export type VisualCompareMode = 'slider' | 'side-by-side'

export function ImageCompareSurface({
  mode,
  beforeUrl,
  afterUrl,
  revNum,
  alt,
  checker = false
}: {
  readonly mode: VisualCompareMode
  readonly beforeUrl: string
  readonly afterUrl: string
  readonly revNum: number
  readonly alt: string
  readonly checker?: boolean
}) {
  const { t } = useTranslation()
  const [position, setPosition] = useState(50)
  const containerRef = useRef<HTMLDivElement>(null)
  const currentLabel = t('studio.currentVersion')

  function updateFromClientX(clientX: number) {
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0) return
    const pct = ((clientX - rect.left) / rect.width) * 100
    setPosition(Math.max(0, Math.min(100, pct)))
  }

  if (mode === 'side-by-side') {
    return (
      <div
        data-visual-compare-side-by-side
        className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-auto bg-muted/20 p-4 md:grid-cols-2"
      >
        {[
          { label: `v${revNum}`, src: beforeUrl, imgAlt: `${alt} v${revNum}` },
          { label: currentLabel, src: afterUrl, imgAlt: alt }
        ].map((pane) => (
          <div
            key={pane.label}
            className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-border bg-background shadow-xs"
          >
            <div className="flex h-7 shrink-0 items-center border-b border-border bg-muted/30 px-2.5 text-[11px] font-medium text-muted-foreground">
              {pane.label}
            </div>
            <div
              className={cn(
                'grid min-h-0 flex-1 place-items-center overflow-auto p-3',
                checker && 'artifact-surface-checker'
              )}
            >
              <img
                src={pane.src}
                alt={pane.imgAlt}
                draggable={false}
                className="block max-h-[65vh] max-w-full object-contain"
              />
            </div>
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="grid min-h-0 flex-1 place-items-center overflow-hidden bg-muted/20 p-4">
      <div
        ref={containerRef}
        data-visual-compare-slider
        className={cn(
          'relative max-h-full max-w-full select-none overflow-hidden rounded-md border border-border shadow-sm',
          checker && 'artifact-surface-checker'
        )}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          updateFromClientX(event.clientX)
        }}
        onPointerMove={(event) => {
          if (event.buttons === 1) updateFromClientX(event.clientX)
        }}
      >
        <img
          src={afterUrl}
          alt={alt}
          draggable={false}
          className="block max-h-[70vh] max-w-full object-contain"
        />
        <div
          className="pointer-events-none absolute inset-0 overflow-hidden"
          style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
        >
          <img
            src={beforeUrl}
            alt={`${alt} v${revNum}`}
            draggable={false}
            className="h-full w-full object-contain"
          />
        </div>
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 w-0.5 bg-brand-text shadow"
          style={{ left: `${position}%` }}
        >
          <div className="absolute top-1/2 left-1/2 flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-background text-foreground shadow">
            <MoveHorizontal className="size-3.5" />
          </div>
        </div>
        <span className="pointer-events-none absolute top-2 left-2 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] text-white">
          v{revNum}
        </span>
        <span className="pointer-events-none absolute top-2 right-2 rounded bg-black/70 px-1.5 py-0.5 font-mono text-[10px] text-white">
          {currentLabel}
        </span>
      </div>
    </div>
  )
}
