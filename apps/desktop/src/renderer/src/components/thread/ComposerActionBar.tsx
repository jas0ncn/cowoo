import type { Agent, AgentPermissionMode } from '@cowoo/shared'
import { ArrowUp, Loader2, Square } from 'lucide-react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { ComposerAttachMenu } from './ComposerAttachMenu'
import { MentionedAgentModelMenu } from './MentionedAgentModelMenu'
import { PermissionMenu } from './PermissionMenu'
import { ComposerModelPicker } from './ComposerModelPicker'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

interface ComposerActionBarProps {
  readonly draftKey: string
  readonly pickerAgents: readonly Agent[]
  savingOptions: boolean
  onPermission(agent: Agent, mode: AgentPermissionMode | null): void
  readonly canSend: boolean
  readonly isRunning: boolean
  readonly isAborting: boolean
  readonly isSubmitting?: boolean
  onPickFiles(files: readonly File[]): void
  onPickFolders(paths: readonly string[]): void
  onChangeModel(agent: Agent, model: string | null): void
  onSend(): void
  onAbort(): void
}

export const ComposerActionBar = memo(function ComposerActionBar({
  draftKey,
  pickerAgents,
  canSend,
  isRunning,
  isAborting,
  isSubmitting = false,
  onPickFiles,
  onPickFolders,
  onChangeModel,
  savingOptions,
  onPermission,
  onSend,
  onAbort
}: ComposerActionBarProps) {
  const { t } = useTranslation()
  const firstAgent = pickerAgents[0]

  return (
    <div className="mt-2.5 flex items-center justify-between gap-3 pt-1">
      <div className="flex min-w-0 items-center gap-2">
        <ComposerAttachMenu
          disabled={isSubmitting}
          onPickFiles={onPickFiles}
          onPickFolders={onPickFolders}
        />
      </div>

      <div className="flex min-w-0 items-center justify-end gap-3">
        {firstAgent && (
          <fieldset
            disabled={savingOptions || isSubmitting}
            className="flex min-w-0 flex-wrap items-center justify-end gap-1"
          >
            {pickerAgents.length === 1 ? (
              <>
                <PermissionMenu agent={firstAgent} onPermission={onPermission} />
                <ComposerModelPicker
                  agent={firstAgent}
                  draftKey={draftKey}
                  onChange={onChangeModel}
                />
              </>
            ) : (
              <MentionedAgentModelMenu
                agents={pickerAgents}
                onPermission={onPermission}
                draftKey={draftKey}
                onChange={onChangeModel}
              />
            )}
          </fieldset>
        )}
        {isRunning && !canSend && !isSubmitting ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="default"
                size="icon"
                disabled={isAborting || isSubmitting}
                aria-label={t('workspace.stop', 'Stop')}
                onMouseDown={(event) => event.preventDefault()}
                onClick={onAbort}
                className="size-8 rounded-full"
              >
                <Square className="size-3 fill-current" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              {t('workspace.stopTooltip', 'Stop response (press Esc twice)')}
            </TooltipContent>
          </Tooltip>
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="default"
                size="icon"
                disabled={!canSend || isSubmitting}
                aria-label={t('workspace.send', 'Send')}
                onMouseDown={(event) => event.preventDefault()}
                onClick={onSend}
                className="size-8 rounded-full"
              >
                {isSubmitting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ArrowUp className="size-4" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{t('workspace.send', 'Send')}</TooltipContent>
          </Tooltip>
        )}
      </div>
    </div>
  )
})
