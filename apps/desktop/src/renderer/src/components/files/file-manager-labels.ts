import {
  isKnownMacBundleName,
  type FileManagerOpenErrorCode,
  type FileManagerOpenMode
} from '@cowoo/shared'
import type { TFunction } from 'i18next'

export type DesktopPlatform = 'darwin' | 'win32' | 'linux' | (string & {})

export function isDesktopFileManagerAvailable(): boolean {
  return (
    typeof window !== 'undefined' && typeof window.cowooDesktop?.openInFileManager === 'function'
  )
}

export function getDesktopPlatform(): DesktopPlatform {
  if (typeof window !== 'undefined' && window.cowooDesktop?.platform) {
    return window.cowooDesktop.platform
  }
  return 'linux'
}

export function resolveFileManagerMode(
  nameOrPath: string,
  isDirectory: boolean,
  platform: DesktopPlatform = getDesktopPlatform()
): FileManagerOpenMode {
  if (!isDirectory) return 'reveal'
  if (platform === 'darwin' && isKnownMacBundleName(nameOrPath)) return 'reveal'
  return 'open_dir'
}

export function fileManagerActionLabel(
  t: TFunction,
  mode: FileManagerOpenMode,
  platform: DesktopPlatform = getDesktopPlatform()
): string {
  if (mode === 'open_dir') {
    if (platform === 'darwin') return t('fileManager.openFolderMac', 'Open in Finder')
    if (platform === 'win32') return t('fileManager.openFolderWindows', 'Open in File Explorer')
    return t('fileManager.openFolderLinux', 'Open in File Manager')
  }
  if (platform === 'darwin') return t('fileManager.revealMac', 'Reveal in Finder')
  if (platform === 'win32') return t('fileManager.revealWindows', 'Show in File Explorer')
  return t('fileManager.revealLinux', 'Show in File Manager')
}

export function fileManagerErrorMessage(t: TFunction, code: FileManagerOpenErrorCode): string {
  if (code === 'not_found') {
    return t('fileManager.errorNotFound', 'Path does not exist or has been moved')
  }
  if (code === 'permission_denied') {
    return t(
      'fileManager.errorPermissionDenied',
      'No permission to access this path. Check system permissions.'
    )
  }
  return t('fileManager.errorOpenFailed', 'Unable to open this path in file manager')
}
