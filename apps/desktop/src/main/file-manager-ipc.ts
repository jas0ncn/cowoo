import { registerDefaultAppIpc } from './default-app-ipc.js'
import { constants } from 'node:fs'
import { access, lstat, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize, parse } from 'node:path'
import {
  FileManagerOpenRequestSchema,
  isKnownMacBundleName,
  type DaemonRuntimeInfo,
  type FileManagerOpenErrorCode,
  type FileManagerOpenResult
} from '@cowoo/shared'
import { ipcMain, shell, type BrowserWindow } from 'electron'

const URI_SCHEME_PREFIX = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//

const MAC_BUNDLE_MARKER_FILES = [
  ['Contents', 'Info.plist'],
  ['Contents', 'PkgInfo'],
  ['project.pbxproj'],
  ['contents.xcworkspacedata']
] as const

function normalizeLocalPath(rawPath: string): string {
  const normalized = normalize(rawPath)
  const root = parse(normalized).root
  if (normalized === root) return normalized
  return normalized.replace(/[\\/]+$/, '') || root
}

function mapFsError(error: unknown): FileManagerOpenErrorCode {
  const code = (error as NodeJS.ErrnoException | undefined)?.code
  if (code === 'ENOENT' || code === 'ENOTDIR') return 'not_found'
  if (code === 'EACCES' || code === 'EPERM') return 'permission_denied'
  return 'open_failed'
}

async function isMacPackageDirectory(target: string, isSymlink: boolean): Promise<boolean> {
  if (isKnownMacBundleName(target)) return true
  if (isSymlink) {
    const resolved = await realpath(target).catch(() => null)
    if (resolved && isKnownMacBundleName(resolved)) return true
  }
  const checks = await Promise.all(
    MAC_BUNDLE_MARKER_FILES.map((segments) =>
      access(join(target, ...segments), constants.F_OK)
        .then(() => true)
        .catch(() => false)
    )
  )
  return checks.some(Boolean)
}

export async function openInFileManager(
  rawInput: unknown,
  platform: NodeJS.Platform = process.platform
): Promise<FileManagerOpenResult> {
  const parsed = FileManagerOpenRequestSchema.safeParse(rawInput)
  if (!parsed.success) return { ok: false, code: 'invalid_path' }

  const rawPath = parsed.data.path
  if (rawPath.includes('\0') || URI_SCHEME_PREFIX.test(rawPath) || !isAbsolute(rawPath)) {
    return { ok: false, code: 'invalid_path' }
  }

  const target = normalizeLocalPath(rawPath)

  if (parsed.data.mode === 'reveal') {
    try {
      await lstat(target)
      await access(dirname(target), constants.R_OK)
    } catch (error) {
      return { ok: false, code: mapFsError(error) }
    }
    shell.showItemInFolder(target)
    return { ok: true, effectiveMode: 'reveal' }
  }

  let entryStat: Awaited<ReturnType<typeof lstat>>
  let targetStat: Awaited<ReturnType<typeof stat>>
  try {
    entryStat = await lstat(target)
    targetStat = await stat(target)
  } catch (error) {
    return { ok: false, code: mapFsError(error) }
  }

  if (!targetStat.isDirectory()) return { ok: false, code: 'not_a_directory' }

  try {
    const dirAccessMode = platform === 'win32' ? constants.R_OK : constants.R_OK | constants.X_OK
    await access(target, dirAccessMode)
  } catch (error) {
    return { ok: false, code: mapFsError(error) }
  }

  // Never open macOS bundles with shell.openPath so applications are never launched.
  if (platform === 'darwin' && (await isMacPackageDirectory(target, entryStat.isSymbolicLink()))) {
    shell.showItemInFolder(target)
    return { ok: true, effectiveMode: 'reveal' }
  }

  const osError = await shell.openPath(target)
  if (osError) return { ok: false, code: 'open_failed' }
  return { ok: true, effectiveMode: 'open_dir' }
}

export function registerFileManagerIpc(
  getMainWindow: () => BrowserWindow | null,
  daemon?: { ensureRunning(): Promise<DaemonRuntimeInfo> }
): void {
  if (daemon) registerDefaultAppIpc(getMainWindow, () => daemon.ensureRunning())
  ipcMain.handle(
    'cowoo:open-in-file-manager',
    async (event, rawInput: unknown): Promise<FileManagerOpenResult> => {
      const win = getMainWindow()
      if (!win || event.senderFrame !== win.webContents.mainFrame) {
        return { ok: false, code: 'permission_denied' }
      }
      return openInFileManager(rawInput)
    }
  )

  ipcMain.handle(
    'cowoo:reveal-in-file-manager',
    async (event, rawPath: unknown): Promise<boolean> => {
      const win = getMainWindow()
      if (!win || event.senderFrame !== win.webContents.mainFrame) return false
      const result = await openInFileManager({ path: rawPath, mode: 'reveal' })
      return result.ok
    }
  )
}
