import type { ScreenSnapSettingsState } from '@cowoo/shared'
import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import cowooLogo from '@/assets/cowoo-logo.webp'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { useUiShellStore } from '@/state/ui-shell-store'
import { formatScreenSnapShortcut } from '../screen-snap/screen-snap-shortcut-label'
import { useScreenSnapSettings } from '../screen-snap/use-screen-snap-settings'
import { ScreenSnapGuideScene } from './ScreenSnapGuideScene'
import { ShortcutInlineText } from './ShortcutInlineText'
import { getScreenSnapPermissionReadiness, isWebDesktopShim } from './screen-snap-guide-support'
import { useScreenSnapIntroGate } from './use-screen-snap-intro-gate'

export function ScreenSnapSpotlightDialog() {
  const { open, value, dismiss } = useScreenSnapIntroGate()
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  function tryNow() {
    dismiss()
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      void window.cowooDesktop?.screenSnap.pick().catch(() => {})
    }, 180)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) dismiss()
      }}
    >
      {value && (
        <DialogContent
          showClose={false}
          className="max-h-[calc(100dvh-2rem)] w-[min(39rem,calc(100vw-2rem))] max-w-none overflow-y-auto p-0 motion-reduce:animate-none"
        >
          <SpotlightBody initial={value} dismiss={dismiss} tryNow={tryNow} />
        </DialogContent>
      )}
    </Dialog>
  )
}

function SpotlightBody({
  initial,
  dismiss,
  tryNow
}: {
  initial: ScreenSnapSettingsState
  dismiss(): void
  tryNow(): void
}) {
  const { t } = useTranslation()
  const [live] = useScreenSnapSettings('live')
  const { permissions, settings } = live ?? initial
  const shortcut = formatScreenSnapShortcut(settings.shortcut)
  const action = getScreenSnapPermissionReadiness(permissions)
  const ready = action === 'ready'

  function primary() {
    if (action === 'ready') return tryNow()
    dismiss()
    void window.cowooDesktop?.tccGuide.open(action)
  }

  return (
    <>
      <div className="flex items-center justify-between gap-2 px-6 pt-3 pb-2">
        <div className="flex items-center gap-2">
          <img src={cowooLogo} width="56" height="26" alt="Cowoo" />
          <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand-text">
            {t('screenSnapIntro.badge')}
          </span>
        </div>
        <Button variant="ghost" size="icon-sm" aria-label={t('common.close')} onClick={dismiss}>
          <X />
        </Button>
      </div>
      <div className="h-[16.5rem] px-6">
        <ScreenSnapGuideScene shortcut={shortcut} />
      </div>
      <div className="space-y-2 px-6 pt-4">
        <DialogTitle className="text-lg tracking-tight">{t('welcome.screenSnapTitle')}</DialogTitle>
        <DialogDescription className="text-sm leading-relaxed">
          <ShortcutInlineText shortcut={shortcut} />
        </DialogDescription>
        <div role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {ready && <span className="size-1.5 shrink-0 rounded-full bg-status-ready" />}
          {t(ready ? 'screenSnapIntro.permissionsReady' : 'screenSnapIntro.permissionsHint')}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-6 pt-5 pb-5">
        {!isWebDesktopShim() && (
          <Button
            variant="ghost"
            className="-ml-3 text-muted-foreground"
            onClick={() => {
              dismiss()
              useUiShellStore.getState().openSettings('screenSnap')
            }}
          >
            {t('screenSnapIntro.customizeShortcut')}
          </Button>
        )}
        <div className="ml-auto flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={dismiss}>
            {t('screenSnapIntro.ctaGotIt')}
          </Button>
          <Button onClick={primary}>
            {ready
              ? t('screenSnapIntro.ctaTry', { shortcut })
              : t('screenSnapIntro.ctaEnablePermissions')}
          </Button>
        </div>
      </div>
    </>
  )
}
