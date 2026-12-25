import {
  displayWorkspacePath,
  isLocalHtmlFilePath,
  isPdfFilePath,
  type WorkspaceFileEntry
} from '@cowoo/shared'
import { Copy, ExternalLink, FolderOpen, Globe } from 'lucide-react'
import { ContextMenu } from 'radix-ui'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import {
  fileManagerActionLabel,
  isDesktopFileManagerAvailable,
  resolveFileManagerMode
} from './file-manager-labels'
import { isDesktopHtmlBrowserAvailable } from './html-browser-labels'
import { isDesktopDefaultAppAvailable, useOpenInDefaultApp } from './use-open-in-default-app'
import { useOpenHtmlInBrowser } from './use-open-html-in-browser'
import { useOpenInFileManager } from './use-open-in-file-manager'
import type { BrowserWorkspace } from './use-workspace-file-request'

export const FILE_TREE_CONTEXT_MENU_SLOT = 'file-tree-context-menu'

const MENU_ITEM_CLASS =
  'flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] outline-none data-[highlighted]:bg-accent'

export function FileTreeRowContextMenu({
  entry,
  workspace,
  onActionComplete,
  children
}: {
  entry: WorkspaceFileEntry
  workspace: BrowserWorkspace
  onActionComplete?: () => void
  children: ReactElement
}) {
  const { t } = useTranslation()
  const openInFileManager = useOpenInFileManager()
  const openHtmlInBrowser = useOpenHtmlInBrowser()
  const openInDefaultApp = useOpenInDefaultApp()
  const desktopAvailable = isDesktopFileManagerAvailable()
  const canOpenHtmlInBrowser =
    !entry.directory && isLocalHtmlFilePath(entry.name) && isDesktopHtmlBrowserAvailable()
  const canOpenPdfDefaultApp =
    !entry.directory && isPdfFilePath(entry.name) && isDesktopDefaultAppAvailable()
  const mode = resolveFileManagerMode(entry.name, entry.directory)
  const displayPath = displayWorkspacePath(entry.path)

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          data-slot={FILE_TREE_CONTEXT_MENU_SLOT}
          collisionPadding={8}
          className="z-50 min-w-[168px] w-max max-w-[260px] rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-xl"
        >
          {canOpenHtmlInBrowser && (
            <ContextMenu.Item
              className={MENU_ITEM_CLASS}
              onSelect={() => {
                onActionComplete?.()
                void openHtmlInBrowser({
                  workspace,
                  path: entry.path,
                  displayPath
                })
              }}
            >
              <Globe className="size-3.5 shrink-0" />
              <span className="whitespace-nowrap">
                {t('htmlPreview.openInBrowser', 'Open in browser')}
              </span>
            </ContextMenu.Item>
          )}
          {canOpenPdfDefaultApp && (
            <ContextMenu.Item
              className={MENU_ITEM_CLASS}
              onSelect={() => {
                onActionComplete?.()
                void openInDefaultApp({
                  kind: 'file',
                  workspace,
                  path: entry.path,
                  displayPath
                })
              }}
            >
              <ExternalLink className="size-3.5 shrink-0" />
              <span className="whitespace-nowrap">
                {t('artifacts.openDefaultApp', 'Open in default app')}
              </span>
            </ContextMenu.Item>
          )}
          {desktopAvailable && (
            <ContextMenu.Item
              className={MENU_ITEM_CLASS}
              onSelect={() => {
                onActionComplete?.()
                void openInFileManager({
                  workspace,
                  path: entry.path,
                  displayPath,
                  mode
                })
              }}
            >
              <FolderOpen className="size-3.5 shrink-0" />
              <span className="whitespace-nowrap">{fileManagerActionLabel(t, mode)}</span>
            </ContextMenu.Item>
          )}
          <ContextMenu.Item
            className={MENU_ITEM_CLASS}
            onSelect={() => {
              onActionComplete?.()
              void navigator.clipboard.writeText(displayPath).catch(() => {})
            }}
          >
            <Copy className="size-3.5 shrink-0" />
            <span className="whitespace-nowrap">{t('fileManager.copyPath', 'Copy path')}</span>
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
