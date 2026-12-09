import type {
  FileManagerOpenErrorCode,
  FileManagerOpenMode,
  FileManagerOpenResult,
  WorkspaceFileResolveResponse
} from '@cowoo/shared'
import { useCallback } from 'react'
import { DaemonRequestError, daemonFetch } from '@/lib/daemon-client'
import { useFileManagerToastStore } from '@/state/file-manager-toast-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { isDesktopFileManagerAvailable } from './file-manager-labels'
import type { BrowserWorkspace } from './use-workspace-file-request'

export interface OpenWorkspaceTargetInput {
  readonly workspace: BrowserWorkspace
  readonly path: string
  readonly displayPath: string
  readonly mode: FileManagerOpenMode
  readonly localPath?: string
}

function classifyDaemonError(error: unknown): FileManagerOpenErrorCode {
  if (error instanceof DaemonRequestError) {
    if (error.status === 404) return 'not_found'
    if (error.status === 403) return 'permission_denied'
    return 'open_failed'
  }
  const message = String(error)
  if (message.includes('Daemon 404')) return 'not_found'
  if (message.includes('Daemon 403')) return 'permission_denied'
  return 'open_failed'
}

export function useOpenInFileManager() {
  return useCallback(async (input: OpenWorkspaceTargetInput): Promise<FileManagerOpenResult> => {
    if (!isDesktopFileManagerAvailable()) {
      return { ok: false, code: 'open_failed' }
    }

    let targetPath = input.localPath
    if (!targetPath) {
      const daemon = useWorkspaceStore.getState().daemon
      if (!daemon) {
        const result: FileManagerOpenResult = { ok: false, code: 'open_failed' }
        useFileManagerToastStore.getState().showError(result.code, input.displayPath)
        return result
      }
      try {
        const params = new URLSearchParams({ path: input.path })
        if (input.workspace.threadId) params.set('threadId', input.workspace.threadId)
        const resolved = await daemonFetch<WorkspaceFileResolveResponse>(
          daemon,
          `/api/projects/${encodeURIComponent(input.workspace.projectId)}/files/resolve?${params}`
        )
        targetPath = resolved.localPath
      } catch (error) {
        const code = classifyDaemonError(error)
        useFileManagerToastStore.getState().showError(code, input.displayPath)
        return { ok: false, code }
      }
    }

    try {
      const result = await window.cowooDesktop!.openInFileManager({
        path: targetPath,
        mode: input.mode
      })
      if (!result.ok) {
        useFileManagerToastStore.getState().showError(result.code, input.displayPath)
      }
      return result
    } catch {
      const result: FileManagerOpenResult = { ok: false, code: 'open_failed' }
      useFileManagerToastStore.getState().showError(result.code, input.displayPath)
      return result
    }
  }, [])
}
