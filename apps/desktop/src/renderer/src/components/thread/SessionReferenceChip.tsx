import {
  isThreadArchived,
  parseSessionRefKey,
  type ExternalSessionSourceKind,
  type SessionTranscriptPage,
  type WorkspaceMention
} from '@cowoo/shared'
import { Archive } from 'lucide-react'
import type { BrowserWorkspace } from '@/components/files/use-workspace-file-request'
import { daemonFetch } from '@/lib/daemon-client'
import { useExternalSessionsStore } from '@/state/external-sessions-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { SessionSourceIcon } from './SessionSourceIcon'

export function SessionReferenceChip({
  mention,
  label,
  workspace
}: {
  mention: Extract<WorkspaceMention, { kind: 'session' }>
  label: string
  workspace: BrowserWorkspace | null
}) {
  const parsed = parseSessionRefKey(mention.path)
  const source = mention.source ?? parsed?.source ?? 'cowoo'
  const isKnownArchivedSession = useWorkspaceStore((s) => {
    if (!parsed || parsed.source !== 'cowoo') return false
    for (const threads of Object.values(s.threadsByProject)) {
      const match = threads.find((thread) => thread.id === parsed.sessionId)
      if (match) return isThreadArchived(match)
    }
    return false
  })

  const handleOpenSession = async () => {
    if (!parsed) return
    const wsStore = useWorkspaceStore.getState()
    if (parsed.source === 'cowoo') {
      useExternalSessionsStore.getState().closeExternalSession(wsStore.daemon)
      const findProject = () =>
        Object.entries(useWorkspaceStore.getState().threadsByProject).find(([, threads]) =>
          threads.some((thread) => thread.id === parsed.sessionId)
        )?.[0]
      let targetProject = findProject()
      if (
        !targetProject &&
        workspace?.projectId &&
        !wsStore.threadsByProject[workspace.projectId]
      ) {
        await wsStore.loadProjectChildren(workspace.projectId)
        targetProject = findProject()
      }
      if (!targetProject && wsStore.daemon) {
        try {
          const page = await daemonFetch<SessionTranscriptPage>(
            wsStore.daemon,
            `/api/sessions/cowoo/${encodeURIComponent(parsed.sessionId)}?limit=1`
          )
          if (page.summary.projectId) {
            await wsStore.loadProjectChildren(page.summary.projectId)
            targetProject = page.summary.projectId
          }
        } catch {
          // Fall back to current workspace project if transcript lookup fails.
        }
      }
      const projectId = targetProject ?? workspace?.projectId
      if (projectId) {
        useWorkspaceStore.getState().selectThread(projectId, parsed.sessionId)
      }
      return
    }
    if (!wsStore.daemon) return
    void useExternalSessionsStore.getState().openExternalSession(wsStore.daemon, {
      source: parsed.source as ExternalSessionSourceKind,
      sessionId: parsed.sessionId,
      title: label
    })
  }

  return (
    <button
      type="button"
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => void handleOpenSession()}
      className="mx-0.5 inline-flex items-center gap-1 rounded-md border border-border bg-card px-1.5 py-0.5 align-baseline text-[12px] font-medium text-foreground transition hover:bg-accent"
    >
      {isKnownArchivedSession ? (
        <Archive className="size-3 text-muted-foreground" aria-hidden="true" />
      ) : (
        <SessionSourceIcon source={source} className="size-3 text-muted-foreground" />
      )}
      <span className="max-w-[200px] truncate">{label}</span>
    </button>
  )
}
