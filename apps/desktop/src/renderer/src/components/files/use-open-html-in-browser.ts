import type {
  LocalHtmlBrowserOpenErrorCode,
  LocalHtmlBrowserOpenResult,
  WorkspaceFileResolveResponse
} from '@cowoo/shared'
import { useCallback } from 'react'
import { DaemonRequestError, daemonFetch } from '@/lib/daemon-client'
import { useFileManagerToastStore } from '@/state/file-manager-toast-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { isDesktopHtmlBrowserAvailable } from './html-browser-labels'
import type { BrowserWorkspace } from './use-workspace-file-request'

export interface OpenHtmlInBrowserInput {
  readonly workspace: BrowserWorkspace
  readonly path: string
  readonly displayPath: string
  readonly localPath?: string
  readonly search?: string
  readonly hash?: string
  readonly dirty?: boolean
}

function classifyDaemonError(error: unknown): LocalHtmlBrowserOpenErrorCode {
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

export function useOpenHtmlInBrowser() {
  return useCallback(async (input: OpenHtmlInBrowserInput): Promise<LocalHtmlBrowserOpenResult> => {
    if (!isDesktopHtmlBrowserAvailable()) {
      return { ok: false, code: 'open_failed' }
    }

    let targetPath = input.localPath
    if (!targetPath) {
      const daemon = useWorkspaceStore.getState().daemon
      if (!daemon) {
        const result: LocalHtmlBrowserOpenResult = { ok: false, code: 'open_failed' }
        useFileManagerToastStore.getState().showHtmlBrowserError(result.code, input.displayPath)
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
        useFileManagerToastStore.getState().showHtmlBrowserError(code, input.displayPath)
        return { ok: false, code }
      }
    }

    try {
      const result = await window.cowooDesktop!.openHtmlInBrowser({
        path: targetPath,
        ...(input.search ? { search: input.search } : {}),
        ...(input.hash ? { hash: input.hash } : {})
      })
      if (!result.ok) {
        useFileManagerToastStore.getState().showHtmlBrowserError(result.code, input.displayPath)
      } else if (input.dirty) {
        useFileManagerToastStore.getState().showHtmlBrowserDirty(input.displayPath)
      }
      return result
    } catch {
      const result: LocalHtmlBrowserOpenResult = { ok: false, code: 'open_failed' }
      useFileManagerToastStore.getState().showHtmlBrowserError(result.code, input.displayPath)
      return result
    }
  }, [])
}
