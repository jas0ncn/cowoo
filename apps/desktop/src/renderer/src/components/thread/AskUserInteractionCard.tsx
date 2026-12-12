import type {
  Agent,
  AskUserQuestion,
  InteractionResponseInput,
  PendingAskUserInteraction
} from '@cowoo/shared'
import { Check, ChevronLeft, ChevronRight, HelpCircle, Send, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentAvatar } from '@/components/sidebar/AgentAvatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { AskUserQuestionBody } from './AskUserQuestionBody'

export interface AskUserDraft {
  readonly selectedByQuestion: Record<string, string[]>
  readonly otherTextByQuestion: Record<string, string>
}

export const EMPTY_ASK_USER_DRAFT: AskUserDraft = {
  selectedByQuestion: {},
  otherTextByQuestion: {}
}

interface AskUserInteractionCardProps {
  readonly interaction: Pick<PendingAskUserInteraction, 'questions'>
  readonly agent?: Agent
  readonly draft: AskUserDraft
  readonly busy: boolean
  onDraftChange(next: AskUserDraft): void
  onRespond(response: InteractionResponseInput): void
}

function resolveQuestionAnswers(question: AskUserQuestion, draft: AskUserDraft): string[] {
  const chosen = draft.selectedByQuestion[question.id] ?? []
  const custom = (draft.otherTextByQuestion[question.id] ?? '').trim()
  if (question.multiSelect) {
    return custom ? [...chosen, custom] : chosen
  }
  return custom ? [custom] : chosen
}

export function AskUserInteractionCard({
  interaction,
  agent,
  draft,
  busy,
  onDraftChange,
  onRespond
}: AskUserInteractionCardProps) {
  const { t } = useTranslation()
  const [activeIndex, setActiveIndex] = useState(0)

  const questions = interaction.questions
  const safeIndex = Math.min(activeIndex, Math.max(0, questions.length - 1))
  const current = questions[safeIndex]
  if (!current) return null

  const answeredCount = questions.filter((q) => resolveQuestionAnswers(q, draft).length > 0).length
  const allAnswered = answeredCount === questions.length
  const currentSelected = draft.selectedByQuestion[current.id] ?? []
  const currentOther = draft.otherTextByQuestion[current.id] ?? ''

  const handleToggleOption = (label: string) => {
    const nextSelected = current.multiSelect
      ? currentSelected.includes(label)
        ? currentSelected.filter((item) => item !== label)
        : [...currentSelected, label]
      : [label]

    onDraftChange({
      selectedByQuestion: { ...draft.selectedByQuestion, [current.id]: nextSelected },
      otherTextByQuestion: current.multiSelect
        ? draft.otherTextByQuestion
        : { ...draft.otherTextByQuestion, [current.id]: '' }
    })
  }

  const handleOtherChange = (value: string) => {
    onDraftChange({
      selectedByQuestion:
        !current.multiSelect && value.trim()
          ? { ...draft.selectedByQuestion, [current.id]: [] }
          : draft.selectedByQuestion,
      otherTextByQuestion: { ...draft.otherTextByQuestion, [current.id]: value }
    })
  }

  const handleSubmit = () => {
    const answers: Record<string, string[]> = {}
    for (const q of questions) {
      answers[q.id] = resolveQuestionAnswers(q, draft)
    }
    onRespond({ kind: 'ask_user', answers })
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <HelpCircle className="size-3.5 shrink-0 text-brand" />
          <span className="font-semibold text-foreground">
            {t('interaction.askUserTitle', 'Question from agent')}
          </span>
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            {agent && <AgentAvatar agent={agent} size="sm" className="size-4 text-[9px]" />}
            <span className="font-medium text-foreground">
              @{agent?.name ?? t('agent.genericName', 'Agent')}
            </span>
          </span>
        </div>
        {questions.length > 1 && (
          <Badge variant="brand" className="text-[10.5px]">
            {t('interaction.questionProgress', {
              current: safeIndex + 1,
              total: questions.length,
              defaultValue: '{{current}} / {{total}}'
            })}
          </Badge>
        )}
      </div>

      {questions.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {questions.map((q, idx) => {
            const isAnswered = resolveQuestionAnswers(q, draft).length > 0
            const isActive = idx === safeIndex
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => setActiveIndex(idx)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium transition',
                  isActive
                    ? 'border-brand/40 bg-brand-soft text-brand'
                    : 'border-border bg-secondary/40 text-muted-foreground hover:bg-accent hover:text-foreground'
                )}
              >
                <span>
                  {idx + 1}. {q.header}
                </span>
                {isAnswered && <Check className="size-3 text-emerald-600 dark:text-emerald-400" />}
              </button>
            )
          })}
        </div>
      )}

      <AskUserQuestionBody
        question={current}
        selected={currentSelected}
        otherText={currentOther}
        busy={busy}
        onToggleOption={handleToggleOption}
        onOtherChange={handleOtherChange}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => onRespond({ kind: 'ask_user', cancelled: true, answers: {} })}
          className="text-muted-foreground hover:text-destructive"
        >
          <X className="size-3.5" />
          {t('interaction.dismiss', 'Dismiss')}
        </Button>

        <div className="flex items-center gap-1.5">
          {questions.length > 1 && (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={busy || safeIndex === 0}
                onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
              >
                <ChevronLeft className="size-3.5" />
                {t('interaction.prevQuestion', 'Prev')}
              </Button>
              {safeIndex < questions.length - 1 && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => setActiveIndex((i) => Math.min(questions.length - 1, i + 1))}
                >
                  {t('interaction.nextQuestion', 'Next')}
                  <ChevronRight className="size-3.5" />
                </Button>
              )}
            </>
          )}

          <Button size="sm" disabled={busy || !allAnswered} onClick={handleSubmit}>
            <Send className="size-3.5" />
            {questions.length > 1
              ? t('interaction.submitAll', {
                  answered: answeredCount,
                  total: questions.length,
                  defaultValue: 'Submit ({{answered}}/{{total}})'
                })
              : t('interaction.submitAnswer', 'Submit')}
          </Button>
        </div>
      </div>
    </div>
  )
}
