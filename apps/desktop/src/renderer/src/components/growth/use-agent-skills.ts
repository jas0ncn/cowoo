import type { AgentSkillDocument, AgentSkillSummary, PromoteAgentSkillInput } from '@cowoo/shared'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SkillDraftPayload } from '@/components/growth/AgentSkillEditor'
import {
  deleteAgentSkill,
  getAgentSkill,
  listAgentSkills,
  listLocalSkillUsage,
  promoteAgentSkill,
  saveAgentSkill
} from '@/services/daemon-growth-client'
import { useWorkspaceStore } from '@/state/workspace-store'

export function useAgentSkills(agentId: string) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)

  const [skills, setSkills] = useState<AgentSkillSummary[]>([])
  const [usageBySlug, setUsageBySlug] = useState<Record<string, number>>({})
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null)
  const [selectedDoc, setSelectedDoc] = useState<AgentSkillDocument | null>(null)
  const [creating, setCreating] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [promoting, setPromoting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const refreshSkills = useCallback(
    async (preferSlug?: string | null) => {
      if (!daemon) return
      setLoading(true)
      setError(null)
      try {
        const [items, usage] = await Promise.all([
          listAgentSkills(daemon, agentId),
          listLocalSkillUsage(daemon, { scope: 'agent', ownerAgentId: agentId }).catch(() => [])
        ])
        const counts: Record<string, number> = {}
        const prefix = `agent:${agentId}:`
        for (const entry of usage) {
          const slug = entry.skillKey.startsWith(prefix)
            ? entry.skillKey.slice(prefix.length)
            : entry.skillName
          counts[slug] = entry.useCount
        }
        setUsageBySlug(counts)
        setSkills(items)
        const nextSlug =
          preferSlug && items.some((item) => item.slug === preferSlug)
            ? preferSlug
            : (items[0]?.slug ?? null)
        setSelectedSlug(nextSlug)
      } catch (err) {
        setError(
          err instanceof Error ? err.message : t('growth.skillsLoadError', 'Failed to load skills')
        )
      } finally {
        setLoading(false)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- avoid re-fetching on i18n t updates
    [daemon, agentId]
  )

  useEffect(() => {
    setCreating(false)
    setSelectedDoc(null)
    setNotice(null)
    void refreshSkills()
  }, [refreshSkills])

  useEffect(() => {
    if (!daemon || !selectedSlug || creating) {
      setSelectedDoc(null)
      return
    }
    let cancelled = false
    void getAgentSkill(daemon, agentId, selectedSlug)
      .then((doc) => {
        if (!cancelled) setSelectedDoc(doc)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : t('growth.skillLoadError', 'Failed to load skill')
          )
        }
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- avoid re-fetching on i18n t updates
  }, [daemon, agentId, selectedSlug, creating])

  const saveSkill = async ({ slug, ...input }: SkillDraftPayload) => {
    if (!daemon || saving) return
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      const saved = await saveAgentSkill(daemon, agentId, slug, input)
      setCreating(false)
      setSelectedDoc(saved)
      await refreshSkills(saved.slug)
      setNotice(t('memory.saved', 'Saved'))
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('growth.skillSaveError', 'Failed to save skill')
      )
    } finally {
      setSaving(false)
    }
  }

  const removeSkill = async (slug: string) => {
    if (!daemon || deleting) return
    setDeleting(true)
    setError(null)
    setNotice(null)
    try {
      await deleteAgentSkill(daemon, agentId, slug)
      setSelectedDoc(null)
      await refreshSkills()
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('growth.skillDeleteError', 'Failed to delete skill')
      )
    } finally {
      setDeleting(false)
    }
  }

  const promoteSkill = async (slug: string, input: PromoteAgentSkillInput) => {
    if (!daemon || promoting) return
    setPromoting(true)
    setError(null)
    setNotice(null)
    try {
      const res = await promoteAgentSkill(daemon, agentId, slug, input)
      const dest = res.targetPath ?? res.path
      setNotice(
        dest
          ? t('growth.skillPromotedToPath', { path: dest, defaultValue: 'Promoted to {{path}}' })
          : t('growth.skillPromoted', 'Skill promoted')
      )
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('growth.skillPromoteError', 'Failed to promote skill')
      )
    } finally {
      setPromoting(false)
    }
  }

  return {
    daemon,
    skills,
    usageBySlug,
    selectedSlug,
    selectedDoc,
    creating,
    loading,
    saving,
    deleting,
    promoting,
    error,
    notice,
    startCreate: () => {
      setError(null)
      setNotice(null)
      setCreating(true)
    },
    cancelCreate: () => setCreating(false),
    selectSkill: (slug: string) => {
      setCreating(false)
      setError(null)
      setNotice(null)
      setSelectedSlug(slug)
    },
    saveSkill,
    removeSkill,
    promoteSkill
  }
}
