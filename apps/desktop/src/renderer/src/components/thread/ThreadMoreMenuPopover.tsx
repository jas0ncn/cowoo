import { resolveThreadFeishuBinding } from '@/lib/thread-connector-state'
import type { Thread } from '@cowoo/shared'
import { Check, Copy, MoreHorizontal, Plug, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import { distillThread } from '@/services/daemon-growth-client'
import { useConnectorsStore } from '@/state/connectors-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { ThreadConnectDialog } from './ThreadConnectDialog'
import { TelegramThreadMenuItem } from './TelegramThreadMenuItem'

export function ThreadMoreMenuPopover({ thread }: { readonly thread: Thread }) {
  const { t } = useTranslation()
  const feishu = useConnectorsStore((s) => s.providers.feishu)
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [menuOpen, setMenuOpen] = useState(false)
  const [connectOpen, setConnectOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [distilling, setDistilling] = useState(false)
  const [distillOutcome, setDistillOutcome] = useState<
    'distilled' | 'empty' | 'partial' | 'error' | null
  >(null)
  const [distillError, setDistillError] = useState('')
  const distillLabel = distilling
    ? t('growth.distilling', 'Distilling…')
    : distillOutcome === 'distilled'
      ? t('growth.distillTriggered', 'Learning distilled')
      : distillOutcome === 'empty'
        ? t('growth.distillNoChange', 'Nothing new to distill')
        : distillOutcome === 'partial'
          ? t('growth.distillPartial', 'Some agents could not distill')
          : distillOutcome === 'error'
            ? t('growth.distillError', 'Distillation failed')
            : t('growth.distillLearning', 'Distill Learning')

  const isBound = resolveThreadFeishuBinding(feishu, thread).kind !== 'none'

  return (
    <>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={t('connectors.moreActions', 'More actions')}
            title={t('connectors.moreActions', 'More actions')}
          >
            <MoreHorizontal className="size-3.5" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-48 p-1">
          <TelegramThreadMenuItem
            thread={thread}
            isFeishuBound={isBound}
            onSelect={() => setMenuOpen(false)}
          />
          {!isBound && (
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false)
                setConnectOpen(true)
              }}
              className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-foreground transition hover:bg-accent"
            >
              <Plug className="size-3.5 text-muted-foreground" />
              <span>{t('connectors.createFeishuGroup', 'Create Feishu Group')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(`cowoo://threads/${thread.id}`).then(() => {
                setCopied(true)
                window.setTimeout(() => {
                  setCopied(false)
                  setMenuOpen(false)
                }, 900)
              })
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-foreground transition hover:bg-accent"
          >
            {copied ? (
              <Check className="size-3.5 text-status-ready" />
            ) : (
              <Copy className="size-3.5 text-muted-foreground" />
            )}
            <span>{t('connectors.copyThreadLink', 'Copy thread link')}</span>
          </button>
          <button
            type="button"
            disabled={!daemon || distilling}
            onClick={() => {
              if (!daemon || distilling) return
              setDistilling(true)
              setDistillOutcome(null)
              setDistillError('')
              void distillThread(
                daemon,
                thread.id,
                thread.directAgentId ? { agentId: thread.directAgentId } : {}
              )
                .then(({ results }) => {
                  const distilled = results.some(({ status }) => status === 'distilled')
                  const failures = results.filter(
                    ({ status }) => status === 'error' || status === 'cancelled'
                  )
                  setDistillOutcome(
                    failures.length
                      ? distilled
                        ? 'partial'
                        : 'error'
                      : distilled
                        ? 'distilled'
                        : 'empty'
                  )
                  setDistillError(
                    failures
                      .map(({ errorMessage }) => errorMessage)
                      .filter(Boolean)
                      .join('\n')
                  )
                })
                .catch((error: unknown) => {
                  setDistillOutcome('error')
                  if (error instanceof Error) setDistillError(error.message)
                })
                .finally(() => setDistilling(false))
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-foreground transition hover:bg-accent disabled:opacity-50"
          >
            {distillOutcome === 'distilled' ? (
              <Check className="size-3.5 text-status-ready" />
            ) : (
              <Sparkles
                className={cn('size-3.5 text-muted-foreground', distilling && 'animate-pulse')}
              />
            )}
            <span
              aria-live="polite"
              className={cn(
                (distillOutcome === 'partial' || distillOutcome === 'error') && 'text-destructive'
              )}
            >
              {distillLabel}
            </span>
          </button>
          {distillError && (
            <p role="alert" className="px-2.5 pb-1.5 text-xs break-words text-destructive">
              {distillError}
            </p>
          )}
        </PopoverContent>
      </Popover>

      {connectOpen && <ThreadConnectDialog thread={thread} onClose={() => setConnectOpen(false)} />}
    </>
  )
}
