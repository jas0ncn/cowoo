import { WooPreferenceSettings } from './onboarding/WooPreferenceSettings'
import type { ChiefSettings } from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SettingsGroup, SettingsRow, SettingsSection } from '@/components/settings/SettingsGroup'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { runtimeResource } from './onboarding/woo-preference-client'
import { useWooAutosave } from './onboarding/use-woo-autosave'
import { ChiefFileButtons } from './ChiefFileButton'
import { ChiefFeishuSettings } from './ChiefFeishuSettings'
import { ChiefRuntimeSettings } from './ChiefRuntimeSettings'

export function ChiefSettingsSection() {
  const { t } = useTranslation()
  const { draft, error, retry, update: change } = useWooAutosave(runtimeResource)
  const [folderError, setFolderError] = useState(false)
  const update = (patch: Partial<ChiefSettings>, delay = 0) => {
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
      ? t('chief.loadError', 'Could not load Woo settings.')
      : folderError
        ? t('chief.folderError', 'Could not open the folder picker.')
        : t(
            'chief.saveError',
            'Could not save Woo settings. Check the engine options and enter an absolute project directory.'
          )

  return (
    <SettingsSection title={t('chief.settingsTitle', 'Woo')}>
      {(error || folderError) && (
        <div role="alert" className="text-sm text-destructive">
          {errorCopy}
          {error && (
            <Button variant="outline" size="xs" className="ml-2" onClick={retry}>
              {t('chief.retry')}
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
              'chief.nextTurn',
              'Runtime changes take effect on Woo’s next turn. A running turn keeps its current settings.'
            )}
          </p>
          <ChiefRuntimeSettings settings={draft} onChange={update} />
          <WooPreferenceSettings />
          <SettingsGroup title={t('chief.projectDirectory', 'Default project directory')}>
            <div className="flex items-center gap-2 py-3">
              <Input
                aria-label={t('chief.projectDirectory', 'Default project directory')}
                className="min-w-0 font-mono"
                value={draft.projectDirectory}
                onChange={(event) => update({ projectDirectory: event.target.value }, 300)}
              />
              <Button
                variant="outline"
                disabled={!window.cowooDesktop}
                onClick={() => void pickDirectory()}
              >
                {t('chief.pickFolder', 'Choose folder')}
              </Button>
            </div>
            <p className="py-2 text-xs text-muted-foreground">
              {t('chief.newProjects', 'Applies to projects Woo creates in the future.')}
            </p>
          </SettingsGroup>
          <SettingsGroup title={t('chief.dailyReview', 'Daily review')}>
            <SettingsRow
              label={t('chief.dailyReview', 'Daily review')}
              control={
                <Switch
                  aria-label={t('chief.dailyReview', 'Daily review')}
                  checked={draft.dailyReviewEnabled}
                  onCheckedChange={(dailyReviewEnabled) => update({ dailyReviewEnabled })}
                />
              }
            />
            <SettingsRow
              label={t('chief.reviewTime', 'Local time')}
              control={
                <Input
                  aria-label={t('chief.reviewTime', 'Local time')}
                  type="time"
                  required
                  value={draft.dailyReviewTime}
                  onChange={(event) => update({ dailyReviewTime: event.target.value }, 300)}
                />
              }
            />
          </SettingsGroup>
          <SettingsGroup title={t('chief.memory', 'Identity and memory')}>
            <div className="py-3">
              <ChiefFileButtons />
            </div>
          </SettingsGroup>
          <ChiefFeishuSettings
            owner={draft.feishuOwner ?? null}
            onChange={(feishuOwner) => update({ feishuOwner })}
          />
        </fieldset>
      )}
    </SettingsSection>
  )
}
