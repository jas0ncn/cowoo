import type { WooPreferences } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
import { useId } from 'react'
import { Input, Textarea } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'

export const preferencePages = [
  ['name'],
  ['workStyle', 'temperament'],
  ['replyFormat', 'tone', 'about']
] as const
export const preferenceSteps = preferencePages.flat()
export type PreferenceStep = (typeof preferenceSteps)[number]
const choices = {
  workStyle: ['planner', 'builder', 'explorer'],
  temperament: ['deliberate', 'decisive', 'curious'],
  replyFormat: ['summary', 'steps', 'detail'],
  tone: ['warm', 'direct', 'playful']
} as const

export function WooPreferenceField({
  field,
  value,
  onChange,
  suggestedName
}: {
  field: PreferenceStep
  value: WooPreferences
  onChange: (value: WooPreferences) => void
  suggestedName?: string
}) {
  const { t } = useTranslation()
  const id = useId()
  const label = t('wooSetup.' + field)
  const update = (next: string) => onChange({ ...value, [field]: next })
  if (field === 'name')
    return (
      <div className="space-y-2">
        <Input
          autoFocus={suggestedName !== undefined}
          aria-label={label}
          value={value.name}
          maxLength={64}
          autoComplete="off"
          className="h-11 rounded-xl border-border bg-card px-4 text-base"
          onChange={(e) => update(e.target.value)}
        />
        {suggestedName && (
          <p className="text-xs text-muted-foreground">{t('wooSetup.suggestion')}</p>
        )}
      </div>
    )
  if (field === 'about')
    return (
      <div className="space-y-2">
        <Textarea
          aria-label={label}
          className="min-h-24 rounded-xl border-border bg-card p-3"
          value={value.about}
          placeholder={t('wooSetup.aboutHint')}
          maxLength={1500}
          onChange={(e) => update(e.target.value)}
        />
        <p className="text-xs text-muted-foreground">{t('wooSetup.private')}</p>
      </div>
    )
  return (
    <div role="group" aria-label={label} className="woo-preference-options grid grid-cols-3 gap-2">
      {choices[field].map((option) => (
        <Button
          key={option}
          variant="outline"
          aria-pressed={value[field] === option}
          aria-describedby={id + '-' + option}
          className={cn(
            'h-auto min-h-20 min-w-0 flex-col items-start rounded-xl p-3 text-left whitespace-normal shadow-none',
            value[field] === option &&
              'border-primary/60 bg-brand-soft text-brand-text hover:bg-brand-soft hover:text-brand-text'
          )}
          onClick={() => update(option)}
        >
          <span className="font-semibold">{t('wooSetup.' + option)}</span>
          <span id={id + '-' + option} className="text-xs font-normal text-muted-foreground">
            {t('wooSetup.' + option + 'Hint')}
          </span>
        </Button>
      ))}
    </div>
  )
}
