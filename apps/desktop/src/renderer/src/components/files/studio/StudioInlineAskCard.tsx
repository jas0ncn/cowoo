import { X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/avatar/AgentAvatar'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { cn } from '@/lib/class-names'
import type { PendingArtifactSelection } from '@/state/composer-artifact-refs'
import { EMPTY_AGENTS, useWorkspaceStore } from '@/state/workspace-store'
import { dispatchStudioSelections } from './studio-dispatch'

export function StudioInlineAskCard({
  projectId,
  threadId,
  selections,
  preferredAgentId,
  className,
  onClose,
  onSent
}: {
  projectId: string
  threadId: string | null
  selections: readonly Omit<PendingArtifactSelection, 'previewUrl'>[]
  preferredAgentId?: string | null
  className?: string
  onClose(): void
  onSent?(): void
}) {
  const { t } = useTranslation()
  const rawAgents = useWorkspaceStore((s) => s.agentsByProject[projectId] ?? EMPTY_AGENTS)
  const agents = useMemo(() => rawAgents.filter((a) => a.archivedAt == null), [rawAgents])
  const thread = useWorkspaceStore((s) =>
    s.threadsByProject[projectId]?.find((item) => item.id === (threadId ?? s.activeThreadId))
  )
  const [question, setQuestion] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [agentId, setAgentId] = useState(
    () => thread?.directAgentId ?? preferredAgentId ?? agents[0]?.id ?? ''
  )
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    textareaRef.current?.focus({ preventScroll: true })
  }, [])

  const effectiveAgentId = thread?.directAgentId ?? (agentId || agents[0]?.id || '')
  const activeAgent = agents.find((a) => a.id === effectiveAgentId)

  async function handleSend() {
    const trimmed = question.trim()
    if (!trimmed || sending || selections.length === 0) return
    setSending(true)
    setError('')
    try {
      const res = await dispatchStudioSelections({
        mode: 'send',
        projectId,
        threadId,
        selections,
        instruction: trimmed,
        targetAgentId: effectiveAgentId
      })
      if (!res.ok) {
        setError(res.error ?? t('workspace.error', 'Error'))
        return
      }
      if (onSent) onSent()
      else onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('workspace.error', 'Error'))
    } finally {
      setSending(false)
    }
  }

  return (
    <div
      data-studio-inline-ask-card
      role="dialog"
      aria-label={t('studio.ask')}
      onPointerDown={(event) => event.stopPropagation()}
      className={cn(
        'pointer-events-auto relative w-full max-w-[440px] overflow-hidden rounded-xl border border-border bg-popover p-2 text-popover-foreground shadow-floating',
        className
      )}
    >
      <div className="flex flex-col gap-1">
        <Textarea
          ref={textareaRef}
          rows={2}
          style={{ fontSize: 13 }}
          value={question}
          disabled={sending}
          placeholder={t('studio.askPlaceholder')}
          onChange={(event) => setQuestion(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              onClose()
              return
            }
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault()
              void handleSend()
            }
          }}
          className="field-sizing-content max-h-32 min-h-12 resize-none border-0 bg-transparent px-1.5 pr-7 leading-relaxed focus-visible:ring-0"
        />

        {error && <p className="px-1.5 text-[11px] text-destructive">{error}</p>}

        <div className="flex w-full min-w-0 items-center gap-1.5 pt-0.5">
          {!thread?.directAgentId && agents.length > 0 && (
            <label className="inline-flex min-w-0 items-center gap-1 rounded-md border border-border bg-muted/50 px-1.5 py-0.5 text-[11px]">
              {activeAgent && <AgentAvatar agent={activeAgent} className="size-3.5 shrink-0" />}
              <select
                aria-label={t('studio.targetAgent')}
                value={effectiveAgentId}
                disabled={sending}
                onChange={(event) => setAgentId(event.target.value)}
                className="max-w-28 bg-transparent text-[11px] font-medium text-foreground outline-none"
              >
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    @{agent.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="ml-auto flex items-center gap-1">
            <Button
              type="button"
              size="xs"
              data-studio-ask-send
              disabled={!question.trim() || sending || selections.length === 0}
              onClick={() => void handleSend()}
            >
              {t('studio.send')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t('common.close', 'Close')}
              title={t('common.close', 'Close')}
              onClick={onClose}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
