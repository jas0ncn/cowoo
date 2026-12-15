import { ContextMenu } from 'radix-ui'
import type { ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import { BrowserOcclusionGuard } from '@/state/browser-occlusion'
import { getDesktopPlatform, isDesktopFileManagerAvailable } from './file-manager-labels'
import { useOpenInFileManager } from './use-open-in-file-manager'
import type { BrowserWorkspace } from './use-workspace-file-request'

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
  if (!isDesktopFileManagerAvailable()) return children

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
          className="z-50 min-w-40 rounded-xl border border-border bg-popover p-1.5 text-sm text-popover-foreground shadow-floating outline-none"
        >
          <BrowserOcclusionGuard />
          <ContextMenu.Item
            className="cursor-pointer select-none rounded-lg px-2.5 py-1.5 outline-none data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground"
            onSelect={() =>
              void openInFileManager({ workspace, path, displayPath: path, mode: 'reveal' })
            }
          >
            {label}
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
