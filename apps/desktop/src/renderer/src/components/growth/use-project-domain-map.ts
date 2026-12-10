import type { ProjectDomainMapFreshness } from '@cowoo/shared'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  checkProjectDomainMapFreshness,
  getProjectDomainMap,
  saveProjectDomainMap
} from '@/services/daemon-growth-client'
import { useGrowthEventsStore } from '@/state/growth-events-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function useProjectDomainMap(projectId: string | null, open: boolean) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const storedFreshness = useGrowthEventsStore((s) =>
    projectId ? (s.freshnessByProject[projectId] ?? null) : null
  )
  const setProjectFreshness = useGrowthEventsStore((s) => s.setProjectFreshness)

  const [draft, setDraft] = useState('')
  const [savedContent, setSavedContent] = useState('')
  const [freshness, setFreshness] = useState<ProjectDomainMapFreshness | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedNotice, setSavedNotice] = useState(false)

  useEffect(() => {
    setError(null)
    setSavedNotice(false)
    if (!open || !projectId || !daemon) return
    let cancelled = false
    setLoading(true)
    void getProjectDomainMap(daemon, projectId)
      .then((res) => {
        if (cancelled) return
        setDraft(res.content)
        setSavedContent(res.content)
        setFreshness(res.freshness)
        if (res.freshness) setProjectFreshness(projectId, res.freshness)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : t('growth.domainMapLoadError', 'Failed to load DOMAIN_MAP.md')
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
  }, [open, projectId, daemon])

  const save = async () => {
    if (!daemon || !projectId || saving) return
    setSaving(true)
    setError(null)
    setSavedNotice(false)
    try {
      const res = await saveProjectDomainMap(daemon, projectId, { content: draft })
      setDraft(res.content)
      setSavedContent(res.content)
      setFreshness(res.freshness)
      if (res.freshness) setProjectFreshness(projectId, res.freshness)
      setSavedNotice(true)
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('growth.domainMapSaveError', 'Failed to save DOMAIN_MAP.md')
      )
    } finally {
      setSaving(false)
    }
  }

  const checkFreshness = async () => {
    if (!daemon || !projectId || checking) return
    setChecking(true)
    setError(null)
    try {
      const result = await checkProjectDomainMapFreshness(daemon, projectId)
      setFreshness(result)
      setProjectFreshness(projectId, result)
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('growth.freshnessCheckError', 'Failed to check freshness')
      )
    } finally {
      setChecking(false)
    }
  }

  return {
    daemon,
    draft,
    dirty: draft !== savedContent,
    freshness: freshness ?? storedFreshness,
    loading,
    saving,
    checking,
    error,
    savedNotice,
    edit: (value: string) => {
      setDraft(value)
      if (savedNotice) setSavedNotice(false)
    },
    save,
    checkFreshness,
    setError
  }
}
