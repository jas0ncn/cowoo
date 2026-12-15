import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useThreadArtifactsStore } from '@/state/thread-artifacts-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { BrowserWorkspace } from './use-workspace-file-request'

export function FileLiveReloadNotice({
  workspace,
  path,
  signal
}: {
  workspace: BrowserWorkspace
  path: string
  signal: number
}) {
  const { t } = useTranslation()
  const [notice, setNotice] = useState(0)
  const latest = useThreadArtifactsStore((s) =>
    workspace.threadId
      ? s[workspace.threadId]?.data?.turns
          .flatMap(({ artifacts }) => artifacts)
          .find(({ logicalPath }) => logicalPath === path)
      : undefined
  )
  const actor = useWorkspaceStore(
    (s) =>
      s.agentsByProject[workspace.projectId]?.find(({ id }) => id === latest?.updatedByAgentId)
        ?.name
  )
  useEffect(() => {
    if (!signal) return
    setNotice(Date.now())
    const timer = setTimeout(() => setNotice(0), 3000)
    return () => clearTimeout(timer)
  }, [signal])
  if (!signal || !notice) return null
  const current = latest && Math.abs(latest.updatedAt - notice) <= 3000 ? latest : undefined
  return (
    <span
      role="status"
      className="max-w-32 shrink-0 truncate rounded-full bg-brand-soft px-1.5 text-[10px] text-brand-text"
    >
      {t('artifacts.reloaded', {
        actor:
          current && actor
            ? actor
            : t(current?.updatedByKind === 'human' ? 'artifactActor.human' : 'artifactActor.local')
      })}
    </span>
  )
}
