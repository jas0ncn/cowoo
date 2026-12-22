import { File, Folder, Paperclip } from 'lucide-react'
import { DropdownMenu } from 'radix-ui'
import { memo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { BrowserOcclusionGuard } from '@/state/browser-occlusion'
import { canAttachLocalFolders } from './composer-folder-ingest'

const menuItemClass =
  'flex min-h-8 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] whitespace-nowrap outline-none data-[highlighted]:bg-accent'

export const ComposerAttachMenu = memo(function ComposerAttachMenu({
  disabled = false,
  onPickFiles,
  onPickFolders
}: {
  readonly disabled?: boolean
  onPickFiles(files: readonly File[]): void
  onPickFolders(paths: readonly string[]): void
}) {
  const { t } = useTranslation()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const supportsFolders = canAttachLocalFolders()
  const label = t('attachments.attachFiles', 'Attach files')

  const handleChooseFolders = () => {
    const pick = window.cowooDesktop?.pickFolders
    if (!pick) return
    void pick({ multiple: true }).then((paths) => {
      if (paths.length > 0) onPickFolders(paths)
    })
  }

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? [])
          if (files.length > 0) onPickFiles(files)
          event.currentTarget.value = ''
        }}
      />
      {!supportsFolders ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={disabled}
              aria-label={label}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => fileInputRef.current?.click()}
              className="size-8 rounded-lg text-muted-foreground hover:text-foreground"
            >
              <Paperclip className="size-4" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top">{label}</TooltipContent>
        </Tooltip>
      ) : (
        <DropdownMenu.Root>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenu.Trigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  disabled={disabled}
                  aria-label={label}
                  onMouseDown={(event) => event.preventDefault()}
                  className="size-8 rounded-lg text-muted-foreground hover:text-foreground"
                >
                  <Paperclip className="size-4" />
                </Button>
              </DropdownMenu.Trigger>
            </TooltipTrigger>
            <TooltipContent side="top">{label}</TooltipContent>
          </Tooltip>
          <DropdownMenu.Portal>
            <DropdownMenu.Content
              side="top"
              align="start"
              sideOffset={6}
              collisionPadding={8}
              className="z-50 w-max min-w-[168px] max-w-[240px] rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-xl"
            >
              <BrowserOcclusionGuard />
              <DropdownMenu.Item
                className={menuItemClass}
                onSelect={() => fileInputRef.current?.click()}
              >
                <File className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{t('attachments.chooseFiles', 'Choose files')}</span>
              </DropdownMenu.Item>
              <DropdownMenu.Item className={menuItemClass} onSelect={handleChooseFolders}>
                <Folder className="size-3.5 shrink-0 text-brand-text" />
                <span className="truncate">{t('attachments.chooseFolders', 'Choose folders')}</span>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      )}
    </>
  )
})
