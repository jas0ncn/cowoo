import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Switch } from '@/components/ui/switch'
import { SettingsGroup, SettingsRow } from './SettingsGroup'

export function StayAwakeSettingsGroup() {
  const { t } = useTranslation()
  const bridge = window.cowooDesktop
  const [enabled, setEnabled] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!bridge?.getStayAwake) return
    let active = true
    void bridge
      .getStayAwake()
      .then((state) => {
        if (active) setEnabled(state.enabled)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [bridge])

  const setStayAwake = bridge?.setStayAwake
  if (!bridge?.getStayAwake || !setStayAwake) return null

  const label = t('settings.preventSystemSleep', 'Prevent System Sleep')
  const description = t(
    'settings.preventSystemSleepHint',
    'Stops your computer from sleeping automatically while idle or locked so background tasks and remote connectors stay active. Display can still lock; closing the lid or quitting restores normal sleep.'
  )

  return (
    <SettingsGroup title={t('settings.systemGroup', 'System')}>
      <SettingsRow
        label={label}
        description={description}
        control={
          <Switch
            aria-label={label}
            checked={enabled}
            disabled={busy}
            onCheckedChange={(next) => {
              if (busy) return
              setBusy(true)
              void setStayAwake(next)
                .then((state) => setEnabled(state.enabled))
                .catch(() => undefined)
                .finally(() => setBusy(false))
            }}
          />
        }
      />
    </SettingsGroup>
  )
}
