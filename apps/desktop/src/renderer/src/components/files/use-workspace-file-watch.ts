import { useEffect } from 'react'
import { daemonFetch } from '@/lib/daemon-client'
import {
  useWorkspaceFileLiveStore,
  workspaceFileLiveKey,
  type WorkspaceFileLiveUpdate
} from '@/state/workspace-file-live'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { BrowserWorkspace } from './use-workspace-file-request'

/** Subscribes while the file panel is mounted; unmounting (closing the tab) releases the watcher. */
export function useWorkspaceFileWatch(
  workspace: BrowserWorkspace,
  path: string,
  enabled = true
): WorkspaceFileLiveUpdate | undefined {
  const daemon = useWorkspaceStore((s) => s.daemon)
  const key = workspaceFileLiveKey(workspace.projectId, workspace.threadId, path)
  const { projectId, threadId } = workspace
  useEffect(() => {
    if (!daemon || !enabled) return
    const controller = new AbortController()
    let watchId: string | null = null
    const projectPath = encodeURIComponent(projectId)
    const params = new URLSearchParams()
    if (threadId) params.set('threadId', threadId)
    const unsubscribe = (id: string) => {
      void daemonFetch(
        daemon,
        `/api/projects/${projectPath}/files/watch/${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      ).catch(() => undefined)
    }
    void daemonFetch<{ watchId: string | null }>(
      daemon,
      `/api/projects/${projectPath}/files/watch?${params}`,
      { method: 'POST', body: JSON.stringify({ path }), signal: controller.signal }
    )
      .then((result) => {
        if (!result.watchId) return
        if (controller.signal.aborted) unsubscribe(result.watchId)
        else watchId = result.watchId
      })
      .catch(() => undefined)
    return () => {
      controller.abort()
      if (watchId) unsubscribe(watchId)
    }
  }, [daemon, enabled, projectId, threadId, path])
  return useWorkspaceFileLiveStore((s) => s.updates[key])
}
