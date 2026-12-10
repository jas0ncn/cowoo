import { Check, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { distillThread } from '@/services/daemon-growth-client'
import { useWorkspaceStore } from '@/state/workspace-store'

interface DistillMessageButtonProps {
  readonly threadId: string
  readonly agentId: string
  readonly onError: (message: string) => void
}

export function DistillMessageButton({ threadId, agentId, onError }: DistillMessageButtonProps) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((s) => s.daemon)
  const [distilling, setDistilling] = useState(false)
  const [doneState, setDoneState] = useState<'idle' | 'distilled' | 'skipped'>('idle')
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    }
  }, [])

  const label =
    doneState === 'distilled'
      ? t('growth.distillTriggered', 'Learning distilled')
      : doneState === 'skipped'
        ? t('growth.distillNoChange', 'Nothing new to distill')
        : distilling
          ? t('growth.distilling', 'Distilling…')
          : t('growth.distillLearning', 'Distill Learning')

  const handleClick = async () => {
    if (!daemon || distilling) return
    setDistilling(true)
    onError('')
    try {
      const result = await distillThread(daemon, threadId, { agentId })
      const outcome = result.results[0]
      if (outcome?.status === 'error' || outcome?.status === 'cancelled') {
        throw new Error(outcome.errorMessage || t('growth.distillError', 'Distillation failed'))
      }
      setDoneState(outcome?.status === 'distilled' ? 'distilled' : 'skipped')
      if (timerRef.current !== null) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setDoneState('idle'), 2000)
    } catch (err) {
      onError(err instanceof Error ? err.message : t('growth.distillError', 'Distillation failed'))
    } finally {
      setDistilling(false)
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          disabled={!daemon || distilling}
          aria-label={label}
          className="size-6 text-muted-foreground hover:text-foreground"
          onClick={() => void handleClick()}
        >
          {doneState !== 'idle' ? (
            <Check className="size-3.5 text-status-ready" />
          ) : (
            <Sparkles className={cn('size-3.5', distilling && 'animate-pulse')} />
          )}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  )
}
