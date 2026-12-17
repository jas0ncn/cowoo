import { ArrowUp, ArrowUpRight, Check, ChevronDown, Crosshair, Frame, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { cn } from '@/lib/class-names'
import { useScreenSnapGuideLoop } from './use-screen-snap-guide-loop'
import { useSnapGuideTargets } from './use-snap-guide-targets'
import './screen-snap-guide-scene.css'

function GuideAvatar({ working = false }: { working?: boolean }) {
  const { t } = useTranslation()
  return (
    <AgentAvatar
      agent={{ id: 'snap-guide', name: t('welcomeScene.developer'), scope: 'project' }}
      preview={{ shape: 'cube', tone: 0 }}
      activity={working ? 'working' : 'idle'}
      className="size-[19px]"
    />
  )
}

function MonitorWindow() {
  const { t } = useTranslation()
  return (
    <div className="snap-demo-app absolute flex flex-col overflow-hidden rounded-lg border border-foreground/15 bg-card shadow-md">
      <div className="flex h-[26px] shrink-0 items-center justify-between border-b border-border bg-sidebar px-2.5 text-muted-foreground">
        <div className="flex gap-1">
          <span className="size-1.5 rounded-full bg-destructive/70" />
          <span className="size-1.5 rounded-full bg-status-attention/70" />
          <span className="size-1.5 rounded-full bg-status-ready/70" />
        </div>
        <strong className="font-semibold text-foreground">{t('welcomeScene.snapApp')}</strong>
        <span className="font-mono text-[9px]">staging</span>
      </div>
      <div
        data-snap-target="toolbar"
        className="mx-2.5 mt-2 flex h-7 shrink-0 items-center justify-between rounded-md border border-border bg-background px-2"
      >
        <span className="font-medium">{t('welcomeScene.snapToolbar')}</span>
        <span className="font-mono text-[9px] text-muted-foreground">VPN: OFF · AUTO</span>
      </div>
      <div
        data-snap-target="error"
        className="mx-2.5 mt-2 space-y-1 rounded-lg border border-destructive/25 bg-destructive/5 px-2.5 py-2"
      >
        <div className="flex items-center justify-between">
          <strong className="snap-demo-error-title font-semibold">
            {t('welcomeScene.snapErrorCard')} · Forbidden
          </strong>
          <span className="rounded-full bg-status-attention/15 px-1.5 text-[9px] tabular-nums">
            14:32
          </span>
        </div>
        <div className="snap-demo-request font-mono text-[9.5px]">
          GET /v1/projects · 403 Forbidden
        </div>
      </div>
      <div className="mx-2.5 mt-2 grid grid-cols-3 gap-1.5">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-[26px] rounded-md bg-muted" />
        ))}
      </div>
    </div>
  )
}

function GuideConversation({ typing }: { typing: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="snap-demo-chat absolute right-4 top-[18px] w-[min(256px,calc(100%-2rem))] overflow-hidden rounded-xl border border-foreground/15 bg-popover shadow-floating">
      <div className="flex h-8 items-center justify-between border-b border-border px-2.5">
        <X className="size-3 text-muted-foreground" />
        <span className="flex items-center gap-1.5 font-semibold">
          <GuideAvatar working={typing} />
          {t('welcomeScene.snapAgent')}
          <ChevronDown className="size-3" />
        </span>
        <ArrowUpRight className="size-3.5" />
      </div>
      <div className="flex flex-col gap-2 p-2.5">
        <div className="flex items-center justify-end gap-1.5">
          <span className="rounded bg-brand-soft px-1 font-mono text-[9px] text-brand-text">
            403
          </span>
          <span className="rounded-xl rounded-br-sm bg-primary px-2.5 py-1 text-primary-foreground">
            {t('welcomeScene.snapQuestion')}
          </span>
        </div>
        <div
          className={cn(
            'w-fit rounded-xl rounded-bl-sm bg-muted px-2.5 py-1.5 leading-[1.45] transition-[opacity,transform] duration-300',
            typing && 'translate-y-1 opacity-0'
          )}
        >
          {t('welcomeScene.snapAnswer')}
        </div>
      </div>
      <div className="flex items-center gap-1.5 border-t border-border px-2.5 py-2 text-muted-foreground">
        <Crosshair className="size-3" />
        <Frame className="size-3" />
        {t('welcomeScene.snapPlaceholder')}
      </div>
    </div>
  )
}

export function ScreenSnapGuideScene({ shortcut }: { shortcut: string }) {
  const { t } = useTranslation()
  const { stage, targets } = useSnapGuideTargets()
  const { beat, phase, inspect, paused, reduced, hidden } = useScreenSnapGuideLoop()
  const toolbar = phase === 'toolbar' || beat === 0
  const target = toolbar ? targets.toolbar : targets.error
  const cursor =
    beat === 0
      ? { left: target.left + target.width + 28, top: target.top + 70 }
      : {
          left: target.left + target.width * (toolbar ? 0.56 : 0.73),
          top: target.top + target.height * 0.52
        }
  const locked = beat === 2
  return (
    <div className="flex h-full items-center justify-center overflow-hidden rounded-xl border border-border bg-muted/55 p-3">
      <div
        ref={stage}
        data-phase={phase}
        data-beat={beat}
        data-paused={paused}
        data-hidden={hidden}
        className="snap-stage relative isolate h-full w-full max-w-[560px] overflow-hidden rounded-lg text-[10.5px] text-foreground shadow-sm ring-1 ring-border"
      >
        <div aria-hidden="true" className="pointer-events-none select-none">
          <MonitorWindow />
          {beat === 0 && (
            <kbd className="snap-demo-key absolute left-1/2 top-5 z-10 -translate-x-1/2 whitespace-nowrap rounded-lg border border-foreground/15 bg-popover px-3 py-1.5 font-mono text-xs font-semibold shadow-md">
              {shortcut}
            </kbd>
          )}
          <div
            style={target}
            className={cn(
              'snap-demo-frame absolute rounded-lg border-[1.5px] border-brand/75 bg-brand-soft',
              locked && 'border-2 border-brand shadow-md'
            )}
          >
            <span className="absolute -top-[19px] left-0 flex items-center gap-1 whitespace-nowrap rounded bg-primary px-1.5 py-px text-[9.5px] font-semibold text-primary-foreground">
              {locked && <Check className="size-2.5" />}
              {t('welcomeScene.snapApp')} ·{' '}
              {t(toolbar ? 'welcomeScene.snapToolbar' : 'welcomeScene.snapErrorCard')}
            </span>
          </div>
          {locked && (
            <span
              style={cursor}
              className="snap-demo-ripple absolute size-5 rounded-full border-2 border-brand"
            />
          )}
          <svg
            className="snap-demo-cursor absolute size-5"
            style={cursor}
            viewBox="0 0 20 20"
            fill="var(--foreground)"
          >
            <path
              d="M4 2.5V17l4-4 3 5 2-1-3-5h5Z"
              stroke="var(--background)"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
          </svg>
          <div
            style={locked ? { top: target.top + target.height + 12 } : undefined}
            className="snap-demo-capsule absolute flex items-center gap-1.5 rounded-full border border-foreground/15 bg-popover px-2 py-1.5 shadow-floating"
          >
            <GuideAvatar />
            {locked && (
              <span className="flex items-center gap-0.5 whitespace-nowrap rounded-full bg-brand-soft px-1.5 py-px text-[9px] font-semibold text-brand-text">
                <Check className="size-2.5" />
                {t('welcomeScene.snapErrorCard')}
              </span>
            )}
            <span className={locked ? 'snap-demo-question' : 'text-muted-foreground'}>
              {t(locked ? 'welcomeScene.snapQuestion' : 'welcomeScene.snapPlaceholder')}
            </span>
            <span
              className={cn(
                'ml-auto grid size-5 shrink-0 place-items-center rounded-full',
                locked
                  ? 'snap-demo-send bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground'
              )}
            >
              <ArrowUp className="size-3.5" />
            </span>
          </div>
          <GuideConversation typing={phase === 'typing'} />
        </div>
        {!reduced && (
          <div className="absolute bottom-2 right-2 flex rounded-full border border-border bg-popover/90 px-1 shadow-sm">
            {[0, 1, 2, 3, 4].map((i) => (
              <button
                type="button"
                key={i}
                aria-label={t('welcomeScene.snapStep', { step: i + 1 })}
                aria-current={beat === i ? 'step' : undefined}
                aria-pressed={beat === i && paused}
                onClick={() => inspect(i)}
                className="grid size-4 cursor-pointer place-items-center rounded-full"
              >
                <span
                  className={cn(
                    'h-1.5 rounded-full transition-all',
                    beat === i ? 'w-3 bg-brand' : 'w-1.5 bg-foreground/25'
                  )}
                />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
