import { ChartNoAxesCombined, ListChecks, Send, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { ChiefAvatar } from './ChiefAvatar'

export function WooWelcome() {
  const { t } = useTranslation()
  return (
    <div className="mb-6 flex flex-col items-center gap-2 px-4 text-center">
      <div className="woo-orbit relative mb-2 grid place-items-center">
        <ChiefAvatar className="size-24" />
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">
        {t('chief.greeting', 'Hi, I’m Woo')}
      </h1>
      <p className="text-sm text-muted-foreground">
        {t('chief.emptyConversation', 'What would you like to work on today?')}
      </p>
    </div>
  )
}

interface PromptProps {
  onPick: (prompt: string) => void
  disabled?: boolean
}

export function WooPromptMenu({ onPick, disabled }: PromptProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const label = t('chief.prompts', 'Quick prompts')
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          disabled={disabled}
          aria-label={label}
          title={label}
          className="mr-auto rounded-full bg-brand-soft text-brand-text"
        >
          <Sparkles />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="top"
        aria-label={label}
        className="w-fit max-w-72 p-1.5"
        onCloseAutoFocus={(event) => {
          if (document.activeElement?.closest('.woo-composer')) event.preventDefault()
        }}
      >
        <WooStarters
          menu
          onPick={(prompt) => {
            setOpen(false)
            onPick(prompt)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

export function WooStarters({ onPick, menu = false, disabled }: PromptProps & { menu?: boolean }) {
  const { t } = useTranslation()
  const prompts = [
    [ChartNoAxesCombined, t('chief.progressPrompt', 'Summarize project progress')],
    [ListChecks, t('chief.decisionPrompt', 'What needs my decision?')],
    [Send, t('chief.delegatePrompt', 'Help me delegate a task')]
  ] as const
  return (
    <div className={menu ? 'grid' : 'mt-4 flex flex-wrap justify-center gap-2'}>
      {prompts.map(([Icon, prompt]) => (
        <Button
          key={prompt}
          size="sm"
          disabled={disabled}
          variant={menu ? 'ghost' : 'outline'}
          className={
            menu
              ? 'justify-start'
              : 'h-auto max-w-full rounded-full bg-card/75 px-3.5 py-2 whitespace-normal text-muted-foreground shadow-none hover:border-primary/35 hover:bg-card hover:text-foreground'
          }
          onClick={() => onPick(prompt)}
        >
          <Icon className="size-3.5 text-brand-text" />
          {prompt}
        </Button>
      ))}
    </div>
  )
}
