import type {
  ProjectRepo,
  ResolvedProjectFolderMatch,
  ResolveProjectFolderDropResponse,
  WorkspaceMode
} from '@cowoo/shared'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { daemonFetch } from '@/lib/daemon-client'
import { extractDroppedEntries, pickFoldersWithWebFallback } from '@/lib/folder-drop-transfer'
import { useWorkspaceStore } from '@/state/workspace-store'
import { mergeRepos } from './project-repo-merge'

export function useProjectFolders(
  mode: WorkspaceMode,
  repos: readonly ProjectRepo[],
  apply: (repos: ProjectRepo[], name: string) => void
) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<{ level: string; message: string } | null>(null)
  const [pending, setPending] = useState<ResolvedProjectFolderMatch[]>([])
  function reset() {
    setFeedback(null)
    setPending([])
  }
  function dismiss(index: number) {
    setPending((items) => items.filter((_, i) => i !== index))
  }
  const fail = (message: string) => {
    setFeedback({ level: 'error', message })
    return false
  }
  async function add(source?: DataTransfer | string, index?: number) {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || busy) return false
    const local = mode === 'local'

    setBusy(true)
    try {
      const picked =
        typeof source === 'string'
          ? {
              mode: 'paths' as const,
              paths: [source],
              totalItems: 1,
              nonFolderCount: 0,
              unreadableCount: 0
            }
          : source
            ? await extractDroppedEntries(source)
            : await pickFoldersWithWebFallback({ multiple: !local })
      if (!picked.totalItems) return false
      const count = picked.totalItems - picked.nonFolderCount - picked.unreadableCount
      if (!count)
        return fail(
          t(picked.unreadableCount ? 'localWorkspace.unreadable' : 'localWorkspace.files')
        )
      if (local && count > 1) return fail(t('project.localMultiple'))
      let paths: string[] = []
      const next: ResolvedProjectFolderMatch[] = []
      if (picked.mode === 'paths') paths = picked.paths
      else {
        for (let i = 0; i < picked.folders.length; i += 32) {
          const { results } = await daemonFetch<ResolveProjectFolderDropResponse>(
            daemon,
            '/api/projects/resolve-folder-drop',
            { method: 'POST', body: JSON.stringify({ folders: picked.folders.slice(i, i + 32) }) }
          )
          for (const result of results) {
            if (result.status === 'resolved') paths.push(result.candidates[0]!.path)
            else next.push(result)
          }
        }
      }
      const incoming = paths.length
        ? (
            await daemonFetch<{ repos: ProjectRepo[] }>(daemon, '/api/projects/inspect-paths', {
              method: 'POST',
              body: JSON.stringify({ paths })
            })
          ).repos
        : []
      const result = mergeRepos(
        mode,
        repos,
        incoming,
        picked.nonFolderCount,
        window.cowooDesktop?.platform ?? 'linux'
      )
      const messages = []
      if (result.allDuplicates) messages.push(t('project.already'))
      else if (result.skippedDuplicateCount)
        messages.push(t('project.duplicates', { count: result.skippedDuplicateCount }))
      if (result.ignoredNonGitNames.length)
        messages.push(t('project.nonGit', { names: result.ignoredNonGitNames.join(', ') }))
      if (result.ignoredNonFolderCount)
        messages.push(t('project.ignored', { count: result.ignoredNonFolderCount }))
      if (picked.unreadableCount) messages.push(t('localWorkspace.unreadable'))
      setFeedback(messages.length ? { level: result.level, message: messages.join(' ') } : null)
      if (result.added[0]) apply(result.repos, result.added[0].name)
      const accepted = !!result.added.length || result.allDuplicates || !!next.length
      if (accepted)
        setPending((prev) => [...(local ? [] : prev.filter((_, i) => i !== index)), ...next])
      return accepted
    } catch {
      return fail(t('localWorkspace.unreadable'))
    } finally {
      setBusy(false)
    }
  }
  return { busy, feedback, pending, add, reset, dismiss }
}
