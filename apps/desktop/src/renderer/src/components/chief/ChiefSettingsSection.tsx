import type { ChiefSettings } from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SettingsGroup, SettingsRow, SettingsSection } from '@/components/settings/SettingsGroup'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ChiefFileButtons } from './ChiefFileButton'
import { ChiefFeishuSettings } from './ChiefFeishuSettings'
import { ChiefRuntimeSettings } from './ChiefRuntimeSettings'

export function ChiefSettingsSection() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [saved, setSaved] = useState<ChiefSettings>()
  const [draft, setDraft] = useState<ChiefSettings>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<'load' | 'save' | 'folder'>()
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    if (!daemon) return
    const controller = new AbortController()
    void daemonFetch<{ settings: ChiefSettings }>(daemon, '/api/settings/chief', {
      signal: controller.signal
    })
      .then(({ settings }) => {
        setSaved(settings)
        setDraft(settings)
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('load')
      })
    return () => controller.abort()
  }, [daemon, retry])

  const update = (patch: Partial<ChiefSettings>) => {
    setDraft((previous) => previous && { ...previous, ...patch })
    setError(undefined)
  }
  const save = async () => {
    if (!daemon || !draft) return
    setSaving(true)
    setError(undefined)
    try {
      const { settings } = await daemonFetch<{ settings: ChiefSettings }>(
        daemon,
        '/api/settings/chief',
        {
          method: 'PUT',
          body: JSON.stringify(draft)
        }
      )
      setSaved(settings)
      setDraft(settings)
    } catch {
      setError('save')
    } finally {
      setSaving(false)
    }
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
      setError('folder')
    }
  }
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  const errorCopy =
    error === 'load'
      ? t('chief.loadError', 'Could not load Chief settings.')
      : error === 'folder'
        ? t('chief.folderError', 'Could not open the folder picker.')
        : t(
            'chief.saveError',
            'Could not save Chief settings. Check the engine options and enter an absolute project directory.'
          )

  return (
    <SettingsSection
      title={t('chief.settingsTitle', 'Chief Agent')}
      headerAction={
        <Button
          disabled={!dirty || saving || !draft?.projectDirectory.trim()}
          onClick={() => void save()}
        >
          {t('common.save', 'Save')}
        </Button>
      }
    >
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {errorCopy}
        </p>
      )}
      {!draft ? (
        error === 'load' ? (
          <Button
            variant="outline"
            onClick={() => {
              setError(undefined)
              setRetry((value) => value + 1)
            }}
          >
            {t('chief.retry', 'Retry')}
          </Button>
        ) : (
          <p role="status">{t('common.loading', 'Loading…')}</p>
        )
      ) : (
        <fieldset disabled={saving} className="space-y-6">
          <p className="text-xs text-muted-foreground">
            {t(
              'chief.nextTurn',
              'Runtime changes take effect on Chief’s next turn. A running turn keeps its current settings.'
            )}
          </p>
          <ChiefRuntimeSettings settings={draft} onChange={update} />
          <SettingsGroup title={t('chief.projectDirectory', 'Default project directory')}>
            <div className="flex items-center gap-2 py-3">
              <Input
                aria-label={t('chief.projectDirectory', 'Default project directory')}
                className="min-w-0 font-mono"
                value={draft.projectDirectory}
                onChange={(event) => update({ projectDirectory: event.target.value })}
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
              {t('chief.newProjects', 'Applies to projects Chief creates in the future.')}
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
                  onChange={(event) => update({ dailyReviewTime: event.target.value })}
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
