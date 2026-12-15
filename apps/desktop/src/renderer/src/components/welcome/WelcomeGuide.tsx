import { ArrowLeft, ArrowRight } from 'lucide-react'
import { useState } from 'react'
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

const basePages = ['workspace', 'team', 'relay', 'files'] as const
const permissionPages = [...basePages, 'permissions'] as const
export type WelcomePage = (typeof basePages)[number]

export function WelcomeGuide() {
  const open = useUiShellStore((s) => s.welcomeOpen)
  const ready = useWorkspaceStore((s) => s.bootstrapped && !s.connectionError)
  return open && ready ? <GuidePages /> : null
}

function GuidePages() {
  const { t } = useTranslation()
  const usage = useUsageStatistics()
  const isMac = window.cowooDesktop?.platform === 'darwin'
  const guidePages = permissionPages
  const [index, setIndex] = useState(0)
  const page = guidePages[index]!
  const hasProject = useWorkspaceStore((s) => s.projects.length > 0)
  const hasEngine = useEngineSettingsStore((s) =>
    s.engines.some((e) => e.available && s.engineSettings[e.engine]?.enabled)
  )
  const dismiss = useUiShellStore((s) => s.dismissWelcome)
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
            ? 'max-h-[min(33rem,calc(100dvh-2rem))] grid-rows-[auto_minmax(0,1fr)_auto]'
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
          <WelcomePermissions isMac={isMac} usage={usage} />
        ) : (
          <>
            <div className="min-h-0 px-7">
              <WelcomeScene key={page} page={page} />
            </div>
            <div aria-live="polite" aria-atomic="true" className="overflow-y-auto px-7 pt-5">
              <DialogTitle className="text-xl tracking-tight">
                {t(`welcome.${page}Title`)}
              </DialogTitle>
              <DialogDescription className="mt-2 text-sm leading-relaxed">
                {t(`welcome.${page}Body`)}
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
