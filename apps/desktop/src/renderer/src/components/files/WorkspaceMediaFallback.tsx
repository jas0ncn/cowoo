import {
  displayWorkspacePath,
  isLocalHtmlFilePath,
  type FileBrowserPreview,
  type FileLocation
} from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import type { WorkspaceFileTab } from '@/state/workspace-tool-tabs'
import { FileDefaultAppButton } from './FileDefaultAppButton'
import {
  fileManagerActionLabel,
  isDesktopFileManagerAvailable,
  resolveFileManagerMode
} from './file-manager-labels'
import { isDesktopHtmlBrowserAvailable } from './html-browser-labels'
import { useOpenHtmlInBrowser } from './use-open-html-in-browser'
import { useOpenInFileManager } from './use-open-in-file-manager'
import { FileUnavailable } from './WorkspaceImage'

export function WorkspaceMediaFallback({
  tab,
  file,
  addressFile,
  missing
}: {
  readonly tab: WorkspaceFileTab
  readonly file?: Extract<FileBrowserPreview, { kind: string }>
  readonly addressFile: FileLocation
  readonly missing: boolean
}) {
  const { t } = useTranslation()
  const openInFileManager = useOpenInFileManager()
  const openHtmlInBrowser = useOpenHtmlInBrowser()

  const targetPath = addressFile.workspacePath ?? addressFile.path
  const canReveal = Boolean(file) && !missing && isDesktopFileManagerAvailable()
  const canOpenHtml =
    Boolean(file) &&
    !missing &&
    !addressFile.isDirectory &&
    isLocalHtmlFilePath(tab.displayName ?? targetPath) &&
    isDesktopHtmlBrowserAvailable()
  const mode = resolveFileManagerMode(targetPath, Boolean(addressFile.isDirectory))
  const displayPath = addressFile.workspacePath
    ? displayWorkspacePath(addressFile.workspacePath)
    : addressFile.path
  const target = {
    workspace: tab,
    path: targetPath,
    displayPath,
    localPath: addressFile.localPath
  }

  return (
    <FileUnavailable
      name={tab.path}
      missing={missing}
      hint={canOpenHtml ? t('htmlPreview.unavailableHint') : undefined}
      openBrowserLabel={canOpenHtml ? t('htmlPreview.openInBrowser') : undefined}
      onOpenInBrowser={canOpenHtml ? () => void openHtmlInBrowser(target) : undefined}
      revealLabel={canReveal ? fileManagerActionLabel(t, mode) : undefined}
      onReveal={canReveal ? () => void openInFileManager({ ...target, mode }) : undefined}
    >
      {file && !missing && <FileDefaultAppButton file={file} workspace={tab} />}
    </FileUnavailable>
  )
}
