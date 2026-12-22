import { WooLookBackChoice } from './WooLookBackChoice'
import { WooWizardHeader } from './WooWizardHeader'
import { cn } from '@/lib/class-names'
import type { WooSettings, DaemonRuntimeInfo, WooPreferenceSnapshot } from '@cowoo/shared'
import { ArrowRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { daemonFetch, DaemonRequestError } from '@/lib/daemon-client'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { useUiShellStore } from '@/state/ui-shell-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { WooStepProgress } from './WooStepProgress'
import { useWooStep } from './use-woo-step'
import { WooEntrance } from './WooEntrance'
import { WooEnginePicker } from './WooEnginePicker'
import { preferencePages, WooPreferenceField } from './WooPreferenceFields'
import { enabledEngines, chooseWooRuntime } from './woo-models'
import { loadSetup, runtimePath, saveLookBack, savePreferences } from './woo-preference-client'

export function WooWizard({ daemon }: { daemon: DaemonRuntimeInfo }) {
  const { t } = useTranslation()
  const hidden = useUiShellStore((s) => s.settingsOpen)
  const dismiss = useUiShellStore((s) => s.dismissWelcome)
  const [profile, setProfile] = useState<WooPreferenceSnapshot>()
  const [saved, setSaved] = useState<WooSettings>()
  const [selection, setSelection] = useState<WooSettings>()
  const { step, goTo, panel, arriving, moving } = useWooStep()
  const [lookBack, setLookBack] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const probes = useEngineSettingsStore((s) => s.engines)
  const cliSettings = useEngineSettingsStore((s) => s.engineSettings)
  const catalogs = useEngineSettingsStore((s) => s.modelCatalogs)
  const engines = enabledEngines(probes, cliSettings)
  const runtime = chooseWooRuntime(selection, saved, engines, catalogs)
  const intro = step < 0
  const fields = preferencePages[step]
  const last = step === preferencePages.length

  useEffect(() => {
    if (hidden) return
    const controller = new AbortController()
    setSaved(undefined)
    void loadSetup(daemon, controller.signal)
      .then(([data, { settings }]) => {
        if (controller.signal.aborted) return
        setProfile(
          (prev) =>
            prev ?? {
              ...data,
              preferences: {
                ...data.preferences,
                name: data.preferences.name || data.suggestedName
              }
            }
        )
        setSaved(settings)
        setError('')
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('loadError')
      })
    return () => controller.abort()
  }, [daemon, retry, hidden])

  async function next() {
    if (!profile || !saved || saving || moving) return
    if (!last && step < preferencePages.length - 1) {
      void goTo(intro && profile.revision ? preferencePages.length : step + 1)
      return
    }
    setSaving(true)
    setError('')
    try {
      if (!last) {
        setProfile(await savePreferences(daemon, profile))
        void goTo(step + 1)
        return
      }
      if (runtime && runtime !== saved)
        await daemonFetch(daemon, runtimePath, { method: 'PUT', body: JSON.stringify(runtime) })
      if (profile.lookBack === null) await saveLookBack(daemon, lookBack)
      useWorkspaceStore.getState().openWoo()
      dismiss()
    } catch (e) {
      setError(e instanceof DaemonRequestError && e.status === 409 ? 'conflict' : 'saveError')
    } finally {
      setSaving(false)
    }
  }

  if (hidden) return null
  const reload = error === 'conflict' || error === 'loadError'
  return (
    <Dialog open>
      <DialogContent
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          ;(event.currentTarget as HTMLElement).focus({ preventScroll: true })
        }}
        dismissible={false}
        className="woo-wizard top-0 flex h-dvh max-h-none max-w-none animate-none outline-none flex-col overflow-x-hidden overflow-y-auto rounded-none border-0 bg-background p-0 text-foreground"
      >
        <DialogTitle className="sr-only">{t('woo.greeting')}</DialogTitle>
        <DialogDescription className="sr-only">{t('wooSetup.intro')}</DialogDescription>
        <WooWizardHeader
          daemon={daemon}
          saving={saving}
          setSaving={setSaving}
          dismiss={dismiss}
          failed={() => setError('saveError')}
        />
        <div
          aria-busy={moving}
          ref={panel}
          className={cn('mx-auto my-auto w-full px-6 pb-12', last ? 'max-w-md' : 'max-w-[33rem]')}
        >
          <WooEntrance
            arriving={arriving}
            intro={intro}
            question={t('wooSetup.' + (fields?.[0] ?? 'engine'))}
          />
          {saved && profile && !intro && (
            <fieldset
              disabled={saving}
              key={step}
              className="woo-form mt-6 w-full min-w-0 space-y-4"
              onKeyDown={(e) => {
                if (step === 0 && e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void next()
                }
              }}
            >
              {fields ? (
                fields.map((field, i) => (
                  <div key={field} className="space-y-2">
                    {i > 0 && <p className="text-sm font-medium">{t('wooSetup.' + field)}</p>}
                    <WooPreferenceField
                      field={field}
                      value={profile.preferences}
                      suggestedName={profile.suggestedName}
                      onChange={(preferences) => setProfile({ ...profile, preferences })}
                    />
                  </div>
                ))
              ) : (
                <WooEnginePicker
                  settings={runtime ?? saved}
                  engines={engines}
                  onChange={(patch) => setSelection({ ...(runtime ?? saved), ...patch })}
                  onManage={() => {
                    setSelection(undefined)
                    useUiShellStore.getState().openSettings('engines')
                  }}
                />
              )}
              {last && profile.lookBack === null && (
                <WooLookBackChoice checked={lookBack} onChange={setLookBack} />
              )}
            </fieldset>
          )}
          {error && (
            <div role="alert" className="mt-4 text-center text-sm text-destructive">
              {t('wooSetup.' + error)}
              {reload && (
                <Button
                  variant="outline"
                  className="ml-2"
                  onClick={() => {
                    setProfile(undefined)
                    setRetry(retry + 1)
                  }}
                >
                  {t('woo.retry')}
                </Button>
              )}
            </div>
          )}
          <div
            className={
              intro
                ? 'woo-actions mt-8 flex justify-center'
                : 'woo-actions mt-7 grid grid-cols-[1fr_auto_1fr] items-center [&>button:first-child]:justify-self-start [&>button:last-child]:justify-self-end'
            }
          >
            {!intro && (
              <>
                <Button
                  variant="ghost"
                  disabled={saving || moving}
                  onClick={() => {
                    void goTo(step - 1)
                    setError('')
                  }}
                >
                  {t('welcome.back')}
                </Button>
                <WooStepProgress step={step} />
              </>
            )}
            <Button
              className="h-10 rounded-full px-6"
              disabled={saving || moving || !saved || reload}
              onClick={() => void next()}
            >
              {t(intro ? 'wooSetup.start' : last ? 'wooSetup.finish' : 'welcome.next')}
              <ArrowRight />
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
