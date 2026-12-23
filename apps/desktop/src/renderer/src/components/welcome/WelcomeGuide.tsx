import { ArrowLeft, ArrowRight } from 'lucide-react'
import { DEFAULT_SCREEN_SNAP_SHORTCUT } from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import cowooLogo from '@/assets/cowoo-logo.webp'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { cn } from '@/lib/class-names'
import { WelcomePermissions } from './WelcomePermissions'
import { useUsageStatistics } from '@/components/settings/UsageStatisticsRow'
import { WelcomeScene } from './WelcomeScene'
import { formatScreenSnapShortcut } from '../screen-snap/screen-snap-shortcut-label'
import { useScreenSnapSettings } from '../screen-snap/use-screen-snap-settings'
import { isScreenSnapGuideSupported, welcomePages } from './screen-snap-guide-support'
import { markScreenSnapIntroSeen, reconcileScreenSnapIntro } from './screen-snap-intro-persistence'
import { ShortcutInlineText } from './ShortcutInlineText'

export function WelcomeGuide() {
  const open = useUiShellStore((s) => s.welcomeOpen && s.welcomeTour)
  const ready = useWorkspaceStore((s) => s.bootstrapped && !s.connectionError)
  return open && ready ? <GuidePages /> : null
}

function GuidePages() {
  const { t } = useTranslation()
  const usage = useUsageStatistics()
  const isMac = window.cowooDesktop?.platform === 'darwin'
  const showScreenSnap = isScreenSnapGuideSupported()
  const guidePages = welcomePages(showScreenSnap)
  const [preferences] = useScreenSnapSettings(showScreenSnap && 'once')
  const api = window.cowooDesktop?.screenSnap
  const shortcut = formatScreenSnapShortcut(
    preferences?.settings.shortcut ?? DEFAULT_SCREEN_SNAP_SHORTCUT
  )
  const [index, setIndex] = useState(0)
  const page = guidePages[index]!
  const hasProject = useWorkspaceStore((s) => s.projects.length > 0)
  const hasEngine = useEngineSettingsStore((s) =>
    s.engines.some((e) => e.available && s.engineSettings[e.engine]?.enabled)
  )
  const dismissWelcome = useUiShellStore((s) => s.dismissWelcome)
  useEffect(() => {
    if (api && preferences) reconcileScreenSnapIntro(api, preferences.settings)
  }, [api, preferences])
  useEffect(() => {
    if (page === 'screenSnap') markScreenSnapIntroSeen(api)
  }, [api, page])
  function dismiss() {
    if (showScreenSnap) markScreenSnapIntroSeen(api)
    dismissWelcome()
  }
  const action = !hasEngine ? 'configure' : hasProject ? 'enter' : 'create'
  function finish() {
    const shell = useUiShellStore.getState()
    dismiss()
    if (action === 'configure') {
      shell.openSettings('engines')
    } else {
      shell.closeSettings()
      if (action === 'create') shell.openCreateProject()
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss()
      }}
    >
      <DialogContent
        showClose={false}
        className={cn(
          'grid w-[min(47rem,calc(100vw-2rem))] max-w-none overflow-hidden p-0 motion-reduce:animate-none',
          page === 'permissions'
            ? 'top-1/2 w-[min(51rem,calc(100vw-2rem))] max-h-[calc(100dvh-1rem)] -translate-y-1/2 overflow-y-auto grid-rows-[auto_auto_auto] [@media(max-height:660px)]:[&>div:first-child]:py-2 [@media(max-height:660px)]:[&>div:last-child]:py-2'
            : 'h-[min(33rem,calc(100dvh-2rem))] grid-rows-[auto_minmax(0,1fr)_7rem_auto]'
        )}
      >
        <div className="flex items-center justify-between px-7 pt-4 pb-3">
          <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
            <img src={cowooLogo} width="56" height="26" alt="" />
            {t('welcome.name')}
          </span>
          <Button variant="ghost" size="sm" onClick={dismiss}>
            {t('welcome.skip')}
          </Button>
        </div>
        {page === 'permissions' ? (
          <WelcomePermissions
            isMac={isMac || showScreenSnap}
            showScreenSnap={showScreenSnap}
            usage={usage}
          />
        ) : (
          <>
            <div className="min-h-0 px-7">
              <WelcomeScene key={page} page={page} shortcut={shortcut} />
            </div>
            <div aria-live="polite" aria-atomic="true" className="overflow-y-auto px-7 pt-5">
              <DialogTitle className="text-xl tracking-tight">
                {t(`welcome.${page}Title`)}
              </DialogTitle>
              <DialogDescription className="mt-2 text-sm leading-relaxed">
                {page === 'screenSnap' ? (
                  <ShortcutInlineText shortcut={shortcut} />
                ) : (
                  t(`welcome.${page}Body`)
                )}
              </DialogDescription>
            </div>
          </>
        )}
        <div className="flex items-center justify-between gap-3 px-7 pb-5 pt-3">
          <span className="text-xs tabular-nums text-muted-foreground">
            {index + 1} / {guidePages.length}
          </span>
          <div className="flex items-center gap-2">
            {index > 0 && (
              <Button variant="ghost" onClick={() => setIndex(index - 1)}>
                <ArrowLeft />
                {t('welcome.back')}
              </Button>
            )}
            <Button onClick={index === guidePages.length - 1 ? finish : () => setIndex(index + 1)}>
              {t(`welcome.${index === guidePages.length - 1 ? action : 'next'}`)}
              <ArrowRight />
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
