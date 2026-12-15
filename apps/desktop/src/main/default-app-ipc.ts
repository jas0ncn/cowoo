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
      if (
        !parsed.success ||
        [...parsed.data.path].some(
          (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127
        ) ||
        !isAbsolute(parsed.data.path)
      )
        return { ok: false, code: 'invalid_path' }
      const { path, projectId, threadId } = parsed.data
      if (!supportsDefaultAppOpen(path)) return { ok: false, code: 'unsupported_file_type' }
      try {
        const daemon = await getDaemon()
        const params = new URLSearchParams({ path })
        if (threadId) params.set('threadId', threadId)
        const route = `/api/projects/${encodeURIComponent(projectId)}/files/default-app-target?${params}`
        const response = await fetch(`http://${daemon.host}:${daemon.port}${route}`, {
          headers: { Authorization: `Bearer ${daemon.token}` },
          signal: AbortSignal.timeout(5_000)
        })
        if (!response.ok)
          return { ok: false, code: response.status === 404 ? 'not_found' : 'permission_denied' }
        const { localPath } = WorkspaceFileResolveResponseSchema.parse(await response.json())
        if (
          !isAbsolute(localPath) ||
          !supportsDefaultAppOpen(localPath) ||
          localPath.split(sep).some((part) => isKnownMacBundleName(part))
        )
          return { ok: false, code: 'unsupported_file_type' }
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
          )
            return { ok: false, code: 'invalid_path' }
          return (await shell.openPath(localPath))
            ? { ok: false, code: 'open_failed' }
            : { ok: true }
        } finally {
          await handle.close()
        }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code
        if (code === 'ENOENT') return { ok: false, code: 'not_found' }
        if (code === 'EACCES' || code === 'EPERM') return { ok: false, code: 'permission_denied' }
        return { ok: false, code: 'open_failed' }
      }
    }
  )
}
