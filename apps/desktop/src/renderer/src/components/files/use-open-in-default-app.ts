import type {
  DefaultAppOpenResult,
  FileManagerOpenErrorCode,
  WorkspaceFileResolveResponse
} from '@cowoo/shared'
import { useCallback } from 'react'
import { DaemonRequestError, daemonFetch } from '@/lib/daemon-client'
import { useFileManagerToastStore } from '@/state/file-manager-toast-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import type { BrowserWorkspace } from './use-workspace-file-request'

export type OpenInDefaultAppInput =
  | {
      readonly kind: 'file'
      readonly workspace: BrowserWorkspace
      readonly path: string
      readonly displayPath: string
      readonly localPath?: string
    }
  | {
      readonly kind: 'attachment'
      readonly threadId: string
      readonly attachmentId: string
      readonly displayPath: string
    }

export function isDesktopDefaultAppAvailable(): boolean {
  return (
    typeof window !== 'undefined' && typeof window.cowooDesktop?.openFileInDefaultApp === 'function'
  )
}

function mapErrorCode(code: string): FileManagerOpenErrorCode {
  if (code === 'not_found') return 'not_found'
  if (code === 'permission_denied') return 'permission_denied'
  if (code === 'invalid_path') return 'invalid_path'
  return 'open_failed'
}

function classifyDaemonError(error: unknown): 'not_found' | 'permission_denied' | 'open_failed' {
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

export function useOpenInDefaultApp() {
  return useCallback(async (input: OpenInDefaultAppInput): Promise<DefaultAppOpenResult> => {
    const open = window.cowooDesktop?.openFileInDefaultApp
    if (!open) return { ok: false, code: 'open_failed' }

    if (input.kind === 'attachment') {
      try {
        const result = await open({
          threadId: input.threadId,
          attachmentId: input.attachmentId
        })
        if (!result.ok) {
          useFileManagerToastStore
            .getState()
            .showError(mapErrorCode(result.code), input.displayPath)
        }
        return result
      } catch {
        useFileManagerToastStore.getState().showError('open_failed', input.displayPath)
        return { ok: false, code: 'open_failed' }
      }
    }

    let targetPath = input.localPath
    if (!targetPath) {
      const daemon = useWorkspaceStore.getState().daemon
      if (!daemon) {
        useFileManagerToastStore.getState().showError('open_failed', input.displayPath)
        return { ok: false, code: 'open_failed' }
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
      const result = await open({
        path: targetPath,
        projectId: input.workspace.projectId,
        threadId: input.workspace.threadId ?? undefined
      })
      if (!result.ok) {
        useFileManagerToastStore.getState().showError(mapErrorCode(result.code), input.displayPath)
      }
      return result
    } catch {
      useFileManagerToastStore.getState().showError('open_failed', input.displayPath)
      return { ok: false, code: 'open_failed' }
    }
  }, [])
}
