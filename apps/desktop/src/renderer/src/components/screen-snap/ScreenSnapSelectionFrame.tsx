import type { ScreenSnapCandidate, ScreenSnapRect } from '@cowoo/shared'
import { Check, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { screenSnapSelectionLabel } from './screen-snap-selection-label'

export function ScreenSnapSelectionFrame({
  rect,
  candidate,
  locked,
  switching = false,
  marquee
}: {
  rect: ScreenSnapRect
  candidate?: ScreenSnapCandidate
  locked: boolean
  switching?: boolean
  marquee: boolean
}) {
  const { t } = useTranslation()
  const api = window.cowooDesktop?.screenSnap
  const pid = marquee ? undefined : candidate?.pid
  const [icon, setIcon] = useState<{ pid: number; url: string } | null>(null)

  useEffect(() => {
    if (!api || !pid) return
    let active = true
    void api
      .getHoverAppIcon(pid)
      .then((url) => {
        if (active && url) setIcon({ pid, url })
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [api, pid])

  const label = marquee
    ? t('screenSnap.size', { width: Math.round(rect.width), height: Math.round(rect.height) })
    : candidate && screenSnapSelectionLabel(candidate)
  return (
    <div
      className={cn(
        'pointer-events-none absolute rounded-md border shadow-sm',
        locked ? 'z-10 border-2 border-brand bg-brand/22' : 'border-brand/70 bg-brand/14',
        switching && 'z-20 border-[1.5px] border-dashed border-brand/65 bg-brand/8',
        marquee && 'border-dashed border-brand bg-brand/14'
      )}
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
    >
      {label && (
        <span
          className={cn(
            'absolute left-0 flex w-max max-w-[min(24rem,95vw)] items-center gap-1 rounded-md border border-border bg-card px-2 py-0.5 text-xs shadow-sm',
            rect.y < 28 ? 'top-0' : 'bottom-full mb-1',
            locked && 'border-brand bg-brand text-primary-foreground'
          )}
        >
          {locked && <Check className="size-3 shrink-0 text-primary-foreground" />}
          {icon && icon.pid === pid && (
            <img src={icon.url} alt="" className="size-4 shrink-0 rounded-sm" />
          )}
          <span className="truncate">
            {switching ? t('screenSnap.switchTo', { label }) : label}
          </span>
          {locked && (
            <Button
              className="pointer-events-auto"
              size="icon-xs"
              variant="ghost"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={() => void api?.cancel()}
              aria-label={t('screenSnap.clear')}
            >
              <X />
            </Button>
          )}
        </span>
      )}
    </div>
  )
}
