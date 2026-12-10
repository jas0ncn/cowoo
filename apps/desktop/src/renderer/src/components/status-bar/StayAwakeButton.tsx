import { Clock } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import type { StayAwakeState } from '@/types/desktop-bridge'
import { formatStayAwakeDuration } from './stay-awake-format'
import { StayAwakeCoffeeIcon } from './StayAwakeCoffeeIcon'

const DURATION_REFRESH_MS = 30_000
const ACTIVATE_POP_MS = 220

export function StayAwakeButton() {
  const { t } = useTranslation()
  const bridge = window.cowooDesktop
  const [state, setState] = useState<StayAwakeState>({ enabled: false, startedAt: null })
  const [busy, setBusy] = useState(false)
  const [justActivated, setJustActivated] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const popTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (!bridge?.getStayAwake) return
    let active = true
    void bridge
      .getStayAwake()
      .then((initial) => {
        if (active) setState(initial)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [bridge])

  useEffect(() => {
    if (!state.enabled) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), DURATION_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [state.enabled])

  useEffect(() => {
    return () => {
      if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current)
    }
  }, [])

  if (!bridge?.getStayAwake || !bridge?.setStayAwake) return null

  const toggle = () => {
    if (busy) return
    const nextEnabled = !state.enabled
    setBusy(true)
    void bridge
      .setStayAwake(nextEnabled)
      .then((nextState) => {
        setState(nextState)
        setNow(Date.now())
        if (nextState.enabled) {
          setJustActivated(true)
          if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current)
          popTimerRef.current = window.setTimeout(() => setJustActivated(false), ACTIVATE_POP_MS)
        } else {
          setJustActivated(false)
        }
      })
      .catch(() => undefined)
      .finally(() => setBusy(false))
  }

  const duration = formatStayAwakeDuration(state.startedAt, now)

  return (
    <Tooltip
      delayDuration={300}
      onOpenChange={(open) => {
        if (open) setNow(Date.now())
      }}
    >
      <TooltipTrigger asChild>
        <button
          type="button"
          role="button"
          aria-pressed={state.enabled}
          aria-label={
            state.enabled
              ? t('statusBar.stayAwakeOnTitle', 'System Sleep Prevented')
              : t('statusBar.stayAwakeOffTitle', 'Prevent System Sleep')
          }
          disabled={busy}
          onClick={toggle}
          className={cn(
            'inline-flex h-[18px] cursor-pointer items-center gap-1 rounded-full text-[11px] leading-none transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            state.enabled
              ? 'border border-primary/25 bg-brand-soft px-2 font-medium text-brand-text hover:bg-brand-soft/80'
              : 'px-1.5 text-muted-foreground/70 hover:bg-accent hover:text-foreground'
          )}
        >
          <StayAwakeCoffeeIcon active={state.enabled} justActivated={justActivated} />
          {state.enabled && (
            <span className="hidden min-[540px]:inline">
              {t('statusBar.stayAwakeActive', 'Awake')}
            </span>
          )}
        </button>
      </TooltipTrigger>

      <TooltipContent
        side="top"
        align="end"
        sideOffset={8}
        className="w-[272px] rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-floating whitespace-normal"
      >
        {state.enabled ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <StayAwakeCoffeeIcon active className="text-brand-text" />
                {t('statusBar.stayAwakeOnTitle', 'System Sleep Prevented')}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums text-brand-text">
                <Clock className="size-2.5 shrink-0" />
                {duration}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {t(
                'statusBar.stayAwakeOnDesc',
                "Your computer won't sleep automatically while idle or locked."
              )}
            </p>
            <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-1.5 text-[10.5px]">
              <span className="text-muted-foreground">
                {t('statusBar.stayAwakeOnHint', 'Display may lock · Restores on lid close or quit')}
              </span>
              <span className="shrink-0 font-medium text-brand-text">
                {t('statusBar.stayAwakeClickOff', 'Click to turn off')}
              </span>
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <StayAwakeCoffeeIcon active={false} className="text-muted-foreground" />
                {t('statusBar.stayAwakeOffTitle', 'Prevent System Sleep')}
              </span>
              <span className="text-[10.5px] text-muted-foreground">
                {t('statusBar.stayAwakeOffBadge', 'Off')}
              </span>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {t(
                'statusBar.stayAwakeOffDesc',
                'Stops your computer from sleeping automatically while idle or locked so remote triggers stay reachable. Display can still lock; closing the lid or quitting restores normal sleep.'
              )}
            </p>
          </div>
        )}
      </TooltipContent>
    </Tooltip>
  )
}
