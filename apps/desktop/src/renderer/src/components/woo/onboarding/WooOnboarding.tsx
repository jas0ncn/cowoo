import { AppLoadingScreen } from '@/app-shell/AppLoadingScreen'
import { type ReactNode, useState, useEffect } from 'react'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { enabledEngines, wooReady } from './woo-models'
import { loadSetup, saveLookBack } from './woo-preference-client'
import { WooWizard } from './WooWizard'

export function WooOnboarding({ children }: { children: ReactNode }) {
  const failed = useWorkspaceStore((s) => Boolean(s.connectionError))
  const daemon = useWorkspaceStore((s) => (s.bootstrapped && !s.connectionError ? s.daemon : null))
  const [checked, setChecked] = useState<typeof daemon>(null)
  const open = useUiShellStore((s) => s.welcomeOpen && !s.welcomeTour)
  useEffect(() => {
    if (!daemon || checked === daemon) return
    const controller = new AbortController()
    const show = () => {
      if (!controller.signal.aborted) useUiShellStore.getState().openWooSetup()
    }
    void loadSetup(daemon, controller.signal)
      .then(([profile, { settings }]) => {
        const { engines, engineSettings, modelCatalogs } = useEngineSettingsStore.getState()
        if (
          !profile.revision ||
          localStorage.getItem('cowoo.welcome.seen') !== 'true' ||
          !wooReady(settings, enabledEngines(engines, engineSettings), modelCatalogs)
        )
          show()
        else if (profile.lookBack === null && !controller.signal.aborted)
          void saveLookBack(daemon, true).catch(() => undefined)
      })
      .catch(show)
      .finally(() => {
        if (!controller.signal.aborted) setChecked(daemon)
      })
    return () => controller.abort()
  }, [daemon, checked])
  if (failed) return children
  if (!daemon || checked !== daemon) return <AppLoadingScreen />
  return open ? <WooWizard daemon={daemon} /> : children
}
