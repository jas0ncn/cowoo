import { subscribeWooSettings } from '@/state/woo-settings-store'
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue
} from '@/components/ui/select'
import { WooPreferenceSettings } from './onboarding/WooPreferenceSettings'
import type { WooSettings } from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SettingsGroup, SettingsRow, SettingsSection } from '@/components/settings/SettingsGroup'
import { TelegramConnectorEntry } from '@/components/settings/connectors/telegram/TelegramConnectorEntry'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { runtimeResource } from './onboarding/woo-preference-client'
import { useWooAutosave } from './onboarding/use-woo-autosave'
import { WooFileButtons } from './WooFileButton'
import { WooFeishuSettings } from './WooFeishuSettings'
import { WooRuntimeSettings } from './WooRuntimeSettings'

export function WooSettingsSection() {
  const { t } = useTranslation()
  const {
    draft,
    error,
    retry,
    update: change
  } = useWooAutosave(runtimeResource, subscribeWooSettings)
  const [preferencesReady, setPreferencesReady] = useState(false)
  const [folderError, setFolderError] = useState(false)
  const update = (patch: Partial<WooSettings>, delay = 0) => {
    setFolderError(false)
    change(patch, delay)
  }
  const pickDirectory = async () => {
    try {
      const [folder] =
        (await window.cowooDesktop?.pickFolders?.({
          multiple: false,
          defaultPath: draft?.projectDirectory
        })) ?? []
      if (folder) update({ projectDirectory: folder })
    } catch {
      setFolderError(true)
    }
  }

  const errorCopy =
    error === 'loadError'
      ? t('woo.loadError', 'Could not load Woo settings.')
      : folderError
        ? t('woo.folderError', 'Could not open the folder picker.')
        : t(
            'woo.saveError',
            'Could not save Woo settings. Check the engine options and enter an absolute project directory.'
          )

  return (
    <SettingsSection title={t('woo.settingsTitle', 'Woo')}>
      {(error || folderError) && (
        <div role="alert" className="text-sm text-destructive">
          {errorCopy}
          {error && (
            <Button variant="outline" size="xs" className="ml-2" onClick={retry}>
              {t('woo.retry')}
            </Button>
          )}
        </div>
      )}
      {!draft ? (
        !error && <p role="status">{t('common.loading')}</p>
      ) : (
        <fieldset className="space-y-6">
          <p className="text-xs text-muted-foreground">
            {t(
              'woo.nextTurn',
              'Runtime changes take effect on Woo’s next turn. A running turn keeps its current settings.'
            )}
          </p>
          <WooRuntimeSettings settings={draft} onChange={update} />
          <WooPreferenceSettings onLoaded={setPreferencesReady} />
          <SettingsGroup title={t('woo.projectDirectory', 'Default project directory')}>
            <div className="flex items-center gap-2 py-3">
              <Input
                aria-label={t('woo.projectDirectory', 'Default project directory')}
                className="min-w-0 font-mono"
                value={draft.projectDirectory}
                onChange={(event) => update({ projectDirectory: event.target.value }, 300)}
              />
              <Button
                variant="outline"
                disabled={!window.cowooDesktop}
                onClick={() => void pickDirectory()}
              >
                {t('woo.pickFolder', 'Choose folder')}
              </Button>
            </div>
            <p className="py-2 text-xs text-muted-foreground">
              {t('woo.newProjects', 'Applies to projects Woo creates in the future.')}
            </p>
          </SettingsGroup>
          <SettingsGroup title={t('woo.dailyReview', 'Daily review')}>
            <SettingsRow
              label={t('woo.initiative')}
              description={t('woo.initiativeHint')}
              control={
                <Select
                  value={draft.initiative ?? 'balanced'}
                  onValueChange={(value) =>
                    update({ initiative: value as WooSettings['initiative'] })
                  }
                >
                  <SelectTrigger aria-label={t('woo.initiative')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(['quiet', 'balanced', 'active'] as const).map((mode) => (
                      <SelectItem key={mode} value={mode}>
                        {t(
                          (
                            {
                              quiet: 'woo.initiativeQuiet',
                              balanced: 'woo.initiativeBalanced',
                              active: 'woo.initiativeActive'
                            } as const
                          )[mode]
                        )}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              }
            />
            <SettingsRow
              label={t('woo.dailyReview', 'Daily review')}
              control={
                <Switch
                  aria-label={t('woo.dailyReview', 'Daily review')}
                  checked={draft.dailyReviewEnabled}
                  onCheckedChange={(dailyReviewEnabled) => update({ dailyReviewEnabled })}
                />
              }
            />
            <SettingsRow
              label={t('woo.reviewTime', 'Local time')}
              control={
                <Input
                  aria-label={t('woo.reviewTime', 'Local time')}
                  type="time"
                  required
                  value={draft.dailyReviewTime}
                  onChange={(event) => update({ dailyReviewTime: event.target.value }, 300)}
                />
              }
            />
          </SettingsGroup>
          <SettingsGroup title={t('woo.memory')}>
            <div className="py-3">
              <WooFileButtons />
            </div>
          </SettingsGroup>
          <WooFeishuSettings
            layoutReady={preferencesReady}
            owner={draft.feishuOwner ?? null}
            onChange={(feishuOwner) => update({ feishuOwner })}
          />
          <TelegramConnectorEntry target={{ kind: 'woo' }} />
        </fieldset>
      )}
    </SettingsSection>
  )
}
