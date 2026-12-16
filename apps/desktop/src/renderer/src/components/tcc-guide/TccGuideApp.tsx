import { Check, GripVertical, ShieldCheck, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TccGuideState } from '@cowoo/shared'
import { Button } from '@/components/ui/button'

export function TccGuideApp() {
  const { t } = useTranslation()
  const guide = window.cowooDesktop?.tccGuide
  const [state, setState] = useState<TccGuideState | null>(null)
  useEffect(() => {
    let live = true
    let received = false
    void guide
      ?.getState()
      .then((next) => {
        if (live && !received) setState(next)
      })
      .catch(() => {})
    const off = guide?.onState((next) => {
      received = true
      setState(next)
    })
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void guide?.close()
    }
    window.addEventListener('keydown', escape)
    return () => {
      live = false
      off?.()
      window.removeEventListener('keydown', escape)
    }
  }, [guide])
  if (!state || !guide) return null
  const permission = t(`screenSnap.permission-${state.kind}`)
  const relaunch = state.restart && state.canRelaunch
  const readyMessage = state.restart
    ? relaunch
      ? 'screenSnap.restartHint'
      : 'screenSnap.restartDevHint'
    : 'screenSnap.permissionEnabled'
  return (
    <main className="h-dvh p-2">
      <section className="flex h-full flex-col overflow-auto rounded-2xl border border-border bg-card p-4 shadow-floating">
        <header className="screen-snap-drag flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-2.5 py-1 text-xs text-brand-text">
            <ShieldCheck className="size-3.5" /> {t('screenSnap.permissions')}
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            className="titlebar-no-drag"
            aria-label={t('screenSnap.close')}
            onClick={() => void guide.close()}
          >
            <X />
          </Button>
        </header>
        <h1 className="mt-3 text-lg font-semibold">
          {t('screenSnap.enablePermission', { permission })}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t(`screenSnap.permissionHelp-${state.kind}`)}
        </p>
        <div
          draggable={Boolean(state.appIcon)}
          onDragStart={(event) => {
            event.preventDefault()
            guide.startAppDrag()
          }}
          className="relative my-3 flex cursor-grab items-center gap-3 rounded-xl border border-dashed border-border bg-muted/40 px-3 py-2"
        >
          {state.appIcon ? (
            <img src={state.appIcon} alt="" className="size-10 rounded-lg" />
          ) : (
            <ShieldCheck className="size-10 text-brand-text" />
          )}
          <div className="min-w-0">
            <div className="truncate font-semibold">{state.appName}</div>
            <div className="text-xs text-muted-foreground">{t('screenSnap.dragToAdd')}</div>
          </div>
          <GripVertical className="absolute top-2 right-2 size-4 text-muted-foreground" />
        </div>
        {state.granted ? (
          <p className="mb-2 flex items-start gap-1.5 text-sm text-status-ready" role="status">
            <Check className="mt-0.5 size-4 shrink-0" />
            {t(readyMessage)}
          </p>
        ) : (
          <ol className="mb-3 ml-4 list-decimal space-y-1 text-xs text-muted-foreground">
            <li>{t('screenSnap.dragStep', { permission })}</li>
            <li>{t('screenSnap.toggleStep', { appName: state.appName })}</li>
          </ol>
        )}
        <footer className="mt-auto flex flex-wrap items-center justify-between gap-2">
          {state.canContinue && !state.granted && (
            <button
              type="button"
              className="text-left text-xs text-muted-foreground underline underline-offset-2"
              onClick={() => void guide.close()}
            >
              {t(state.canCapture ? 'screenSnap.continueWindow' : 'screenSnap.continueText')}
            </button>
          )}
          <div className="ml-auto flex flex-wrap gap-1.5">
            <Button variant="ghost" size="sm" onClick={() => void guide.reveal()}>
              {t('screenSnap.reveal')}
            </Button>
            <Button size="sm" onClick={() => void (relaunch ? guide.restart() : guide.close())}>
              {t(
                relaunch
                  ? 'screenSnap.restart'
                  : !state.restart && state.granted && state.canContinue
                    ? 'screenSnap.start'
                    : 'screenSnap.done'
              )}
            </Button>
          </div>
        </footer>
      </section>
    </main>
  )
}
