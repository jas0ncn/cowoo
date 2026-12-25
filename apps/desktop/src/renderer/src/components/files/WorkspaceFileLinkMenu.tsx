import { isPdfFilePath } from '@cowoo/shared'
import { ExternalLink, FolderOpen } from 'lucide-react'
import { ContextMenu } from 'radix-ui'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { BrowserOcclusionGuard } from '@/state/browser-occlusion'
import { getDesktopPlatform, isDesktopFileManagerAvailable } from './file-manager-labels'
import { isDesktopDefaultAppAvailable, useOpenInDefaultApp } from './use-open-in-default-app'
import { useOpenInFileManager } from './use-open-in-file-manager'
import type { BrowserWorkspace } from './use-workspace-file-request'

const ITEM_CLASS =
  'flex cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-1.5 outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground'

export function WorkspaceFileLinkMenu({
  path,
  workspace,
  children
}: {
  path: string
  workspace: BrowserWorkspace
  children: ReactElement
}) {
  const { t } = useTranslation()
  const openInFileManager = useOpenInFileManager()
  const openInDefaultApp = useOpenInDefaultApp()
  if (!isDesktopFileManagerAvailable()) return children

  const canOpenDefaultApp = isPdfFilePath(path) && isDesktopDefaultAppAvailable()
  const platform = getDesktopPlatform()
  const label =
    platform === 'darwin'
      ? t('settings.skillsRevealMac', 'Reveal in Finder')
      : platform === 'win32'
        ? t('settings.skillsRevealWindows', 'Show in File Explorer')
        : t('settings.skillsRevealLinux', 'Show in File Manager')

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          data-slot="file-link-menu"
          collisionPadding={8}
          className="z-50 min-w-[168px] w-max max-w-[260px] rounded-xl border border-border bg-popover p-1.5 text-sm text-popover-foreground shadow-floating outline-none"
        >
          <BrowserOcclusionGuard />
          {canOpenDefaultApp && (
            <ContextMenu.Item
              className={ITEM_CLASS}
              onSelect={() =>
                void openInDefaultApp({ kind: 'file', workspace, path, displayPath: path })
              }
            >
              <ExternalLink className="size-3.5 shrink-0" />
              <span className="whitespace-nowrap">
                {t('artifacts.openDefaultApp', 'Open in default app')}
              </span>
            </ContextMenu.Item>
          )}
          <ContextMenu.Item
            className={ITEM_CLASS}
            onSelect={() =>
              void openInFileManager({ workspace, path, displayPath: path, mode: 'reveal' })
            }
          >
            <FolderOpen className="size-3.5 shrink-0" />
            <span className="whitespace-nowrap">{label}</span>
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
