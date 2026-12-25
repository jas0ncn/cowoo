import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { isAbsolute, sep } from 'node:path'
import {
  DefaultAppOpenRequestSchema,
  isKnownMacBundleName,
  supportsDefaultAppOpen,
  WorkspaceFileResolveResponseSchema,
  type DaemonRuntimeInfo,
  type DefaultAppOpenResult
} from '@cowoo/shared'
import { ipcMain, shell, type BrowserWindow } from 'electron'

function parseAttachmentMetaPath(raw: unknown): string {
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('path' in raw) ||
    typeof (raw as { path?: unknown }).path !== 'string' ||
    !(raw as { path: string }).path
  ) {
    throw new Error('Invalid attachment metadata')
  }
  return (raw as { path: string }).path
}

function hasControlChars(value: string): boolean {
  return [...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
}

export function registerDefaultAppIpc(
  getMainWindow: () => BrowserWindow | null,
  getDaemon: () => Promise<DaemonRuntimeInfo>
) {
  ipcMain.handle(
    'cowoo:open-file-in-default-app',
    async (event, input: unknown): Promise<DefaultAppOpenResult> => {
      const win = getMainWindow()
      if (!win || event.senderFrame !== win.webContents.mainFrame)
        return { ok: false, code: 'permission_denied' }
      const parsed = DefaultAppOpenRequestSchema.safeParse(input)
      if (!parsed.success) return { ok: false, code: 'invalid_path' }

      try {
        let localPath: string
        if ('path' in parsed.data) {
          const { path, projectId, threadId } = parsed.data
          if (hasControlChars(path) || !isAbsolute(path)) {
            return { ok: false, code: 'invalid_path' }
          }
          if (!supportsDefaultAppOpen(path)) {
            return { ok: false, code: 'unsupported_file_type' }
          }
          const daemon = await getDaemon()
          const params = new URLSearchParams({ path })
          if (threadId) params.set('threadId', threadId)
          const route = `/api/projects/${encodeURIComponent(projectId)}/files/default-app-target?${params}`
          const response = await fetch(`http://${daemon.host}:${daemon.port}${route}`, {
            headers: { Authorization: `Bearer ${daemon.token}` },
            signal: AbortSignal.timeout(5_000)
          })
          if (!response.ok) {
            return {
              ok: false,
              code: response.status === 404 ? 'not_found' : 'permission_denied'
            }
          }
          localPath = WorkspaceFileResolveResponseSchema.parse(await response.json()).localPath
        } else {
          const { attachmentId, threadId } = parsed.data
          if (
            hasControlChars(attachmentId) ||
            hasControlChars(threadId) ||
            attachmentId.includes('/') ||
            attachmentId.includes('\\') ||
            attachmentId.includes('..')
          ) {
            return { ok: false, code: 'invalid_path' }
          }
          const daemon = await getDaemon()
          const route = `/api/threads/${encodeURIComponent(threadId)}/attachments/${encodeURIComponent(attachmentId)}/meta`
          const response = await fetch(`http://${daemon.host}:${daemon.port}${route}`, {
            headers: { Authorization: `Bearer ${daemon.token}` },
            signal: AbortSignal.timeout(5_000)
          })
          if (!response.ok) {
            return {
              ok: false,
              code: response.status === 404 ? 'not_found' : 'permission_denied'
            }
          }
          localPath = parseAttachmentMetaPath(await response.json())
        }

        if (
          !isAbsolute(localPath) ||
          !supportsDefaultAppOpen(localPath) ||
          localPath.split(sep).some((part) => isKnownMacBundleName(part))
        ) {
          return { ok: false, code: 'unsupported_file_type' }
        }
        const handle = await open(
          localPath,
          constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW
        )
        try {
          const info = await handle.stat()
          const current = await stat(localPath)
          if (
            !info.isFile() ||
            info.ino !== current.ino ||
            info.dev !== current.dev ||
            (await realpath(localPath)) !== localPath
          ) {
            return { ok: false, code: 'invalid_path' }
          }
          return (await shell.openPath(localPath))
            ? { ok: false, code: 'open_failed' }
            : { ok: true }
        } finally {
          await handle.close()
        }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOENT') return { ok: false, code: 'not_found' }
        if (code === 'ELOOP') return { ok: false, code: 'invalid_path' }
        if (code === 'EACCES' || code === 'EPERM') return { ok: false, code: 'permission_denied' }
        return { ok: false, code: 'open_failed' }
      }
    }
  )
}
