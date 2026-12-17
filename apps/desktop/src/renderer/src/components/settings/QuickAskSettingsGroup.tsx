import type { ScreenSnapSettings, TccPermissionKind } from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useWorkspaceStore } from '@/state/workspace-store'
import { loadScreenSnapRoster } from '../screen-snap/screen-snap-roster'
import type { ScreenSnapProject } from '../screen-snap/resolve-snap-target'
import { useScreenSnapSettings } from '../screen-snap/use-screen-snap-settings'
import { useShortcutRowFocus } from './use-shortcut-row-focus'
import { SettingsGroup, SettingsRow } from './SettingsGroup'
import { ShortcutRecorderButton } from './ShortcutRecorderButton'

export function QuickAskSettingsGroup() {
  const { t } = useTranslation()
  const bridge = window.cowooDesktop
  const api = bridge?.screenSnap
  const daemon = useWorkspaceStore((state) => state.daemon)
  const [value, setValue] = useScreenSnapSettings('live')
  const shortcutRow = useShortcutRowFocus(Boolean(value?.permissions.platformSupported))
  const [roster, setRoster] = useState<ScreenSnapProject[]>([])
  const [bindingError, setBindingError] = useState<'invalid' | 'conflict'>()
  const [error, setError] = useState(false)

  useEffect(() => {
    let live = true
    void loadScreenSnapRoster(daemon)
      .then((next) => {
        if (live) setRoster(next)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [daemon])

  if (!value || !api || !value.permissions.platformSupported) return null
  const { settings, permissions, shortcutStatus } = value
  const binding = bindingError ?? shortcutStatus
  const update = async (patch: Partial<ScreenSnapSettings>) => {
    setError(false)
    try {
      const next = await api.setSettings(patch)
      if (patch.shortcut !== undefined || patch.enabled !== undefined) {
        const status = next.shortcutStatus
        setBindingError(status === 'conflict' || status === 'invalid' ? status : undefined)
      }
      setValue(next)
    } catch {
      setError(true)
    }
  }
  const status = (kind: TccPermissionKind, granted: boolean, restart = false) => (
    <SettingsRow
      key={kind}
      label={t(`screenSnap.permission-${kind}`)}
      control={
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <span
            className={
              granted && !restart ? 'text-xs text-status-ready' : 'text-xs text-muted-foreground'
            }
          >
            {t(
              restart
                ? 'screenSnap.restartRequired'
                : granted
                  ? 'screenSnap.enabledStatus'
                  : 'screenSnap.disabledStatus'
            )}
          </span>
          {(!granted || restart) && (
            <Button variant="outline" size="sm" onClick={() => void bridge?.tccGuide.open(kind)}>
              {t(restart ? 'screenSnap.restart' : 'screenSnap.enable')}
            </Button>
          )}
        </div>
      }
    />
  )

  return (
    <SettingsGroup title={t('screenSnap.title')}>
      <SettingsRow
        label={t('screenSnap.enableGlobal')}
        control={
          <Switch
            checked={settings.enabled}
            aria-label={t('screenSnap.enableGlobal')}
            onCheckedChange={(enabled) => void update({ enabled })}
          />
        }
      />
      <div
        ref={shortcutRow}
        className="rounded-lg transition-colors duration-300 data-[highlighted]:bg-brand-soft/45 data-[highlighted]:ring-2 data-[highlighted]:ring-brand/45 motion-reduce:transition-none"
      >
        <SettingsRow
          label={t('screenSnap.shortcut')}
          description={
            binding === 'conflict'
              ? t('screenSnap.conflict')
              : binding === 'invalid'
                ? t('screenSnap.shortcutInvalid')
                : t('screenSnap.shortcutHint')
          }
          control={
            <ShortcutRecorderButton
              shortcut={settings.shortcut}
              disabled={!settings.enabled}
              onChange={(shortcut) => update({ shortcut })}
            />
          }
        />
      </div>
      <SettingsRow
        label={t('screenSnap.defaultAgent')}
        control={
          <select
            value={
              settings.defaultTarget
                ? settings.defaultTarget.projectId + ':' + settings.defaultTarget.agentId
                : ''
            }
            className="h-8 max-w-44 rounded-md border border-border bg-card px-2 text-sm"
            aria-label={t('screenSnap.defaultAgent')}
            onChange={(event) => {
              const [projectId, agentId] = event.target.value.split(':')
              void update({
                defaultTarget: projectId && agentId ? { kind: 'agent', projectId, agentId } : null
              })
            }}
          >
            <option value="">{t('screenSnap.lastAgent')}</option>
            {roster.map(({ project, agents }) => (
              <optgroup key={project.id} label={project.name}>
                {agents
                  .filter((agent) => agent.archivedAt == null)
                  .map((agent) => (
                    <option value={project.id + ':' + agent.id} key={agent.id}>
                      {agent.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        }
      />
      {status('accessibility', permissions.accessibility)}
      {status(
        'screen-capture',
        permissions.screenRecording,
        permissions.screenRecordingRequiresRestart
      )}
      {error && (
        <div className="py-2 text-xs text-destructive" role="alert">
          {t('screenSnap.settingsFailed')}
        </div>
      )}
    </SettingsGroup>
  )
}
