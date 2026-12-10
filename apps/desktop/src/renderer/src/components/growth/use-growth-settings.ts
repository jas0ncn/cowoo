import {
  createDefaultGrowthSettings,
  type GrowthSettings,
  type UpdateGrowthSettingsInput
} from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getGrowthSettings, updateGrowthSettings } from '@/services/daemon-growth-client'
import { useWorkspaceStore } from '@/state/workspace-store'

export function clampIdleMinutes(raw: string, fallback: number): number {
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(240, Math.max(1, parsed))
}

export function useGrowthSettings() {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [settings, setSettings] = useState<GrowthSettings>(() => createDefaultGrowthSettings())
  const [idleDraft, setIdleDraft] = useState('15')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!daemon) return
    let cancelled = false
    setLoading(true)
    setError(null)
    void getGrowthSettings(daemon)
      .then((loaded) => {
        if (cancelled) return
        setSettings(loaded)
        setIdleDraft(String(loaded.idleWindowMinutes))
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : t('growth.settingsLoadError', 'Failed to load growth settings')
          )
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- avoid re-fetching on i18n t updates
  }, [daemon])

  const commitPatch = async (patch: UpdateGrowthSettingsInput) => {
    if (!daemon) return
    const previous = settings
    const optimistic: GrowthSettings = { ...settings, ...patch }
    setSettings(optimistic)
    setIdleDraft(String(optimistic.idleWindowMinutes))
    setSaving(true)
    setError(null)
    try {
      const saved = await updateGrowthSettings(daemon, patch)
      setSettings(saved)
      setIdleDraft(String(saved.idleWindowMinutes))
    } catch (err) {
      setSettings(previous)
      setIdleDraft(String(previous.idleWindowMinutes))
      setError(
        err instanceof Error
          ? err.message
          : t('growth.settingsSaveError', 'Failed to save growth settings')
      )
    } finally {
      setSaving(false)
    }
  }

  return {
    daemon,
    settings,
    idleDraft,
    setIdleDraft,
    loading,
    saving,
    error,
    commitPatch
  }
}
