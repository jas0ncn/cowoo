import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { SettingsGroup } from '@/components/settings/SettingsGroup'
import { useWooAutosave } from './use-woo-autosave'

import { WooPreferenceField, preferenceSteps } from './WooPreferenceFields'
import { preferencesResource } from './woo-preference-client'

export function WooPreferenceSettings({ onLoaded }: { onLoaded: (ready: boolean) => void }) {
  const { t } = useTranslation()
  const { draft, error, update, retry } = useWooAutosave(preferencesResource, true)
  const ready = Boolean(draft || error)
  useEffect(() => onLoaded(ready), [ready, onLoaded])
  return (
    <SettingsGroup title={t('wooSetup.preferences')}>
      {draft && (
        <fieldset className="space-y-5 py-4">
          {preferenceSteps.map((field) => (
            <div key={field} className="space-y-2">
              <p className="text-[13px] font-medium">{t('wooSetup.' + field)}</p>
              <WooPreferenceField
                field={field}
                value={draft.preferences}
                onChange={(preferences) =>
                  update({ preferences }, field === 'name' || field === 'about' ? 300 : 0)
                }
              />
            </div>
          ))}
        </fieldset>
      )}
      {error && (
        <div role="alert" className="py-2 text-sm text-destructive">
          {t('wooSetup.' + error)}{' '}
          <Button size="xs" variant="outline" onClick={retry}>
            {t('woo.retry')}
          </Button>
        </div>
      )}
    </SettingsGroup>
  )
}
