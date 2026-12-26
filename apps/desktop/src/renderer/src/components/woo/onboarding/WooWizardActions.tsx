import { ArrowRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { WooStepProgress } from './WooStepProgress'
import { preferencePages } from './WooPreferenceFields'

export function WooWizardActions({
  step,
  disabled,
  blocked,
  back,
  next
}: {
  step: number
  disabled: boolean
  blocked: boolean
  back: () => void
  next: () => void
}) {
  const { t } = useTranslation()
  const intro = step < 0
  const last = step === preferencePages.length
  return (
    <div
      className={
        intro
          ? 'woo-actions mt-8 flex justify-center'
          : 'woo-actions mt-7 grid grid-cols-[1fr_auto_1fr] items-center [&>button:first-child]:justify-self-start [&>button:last-child]:justify-self-end'
      }
    >
      {!intro && (
        <>
          <Button variant="ghost" disabled={disabled} onClick={back}>
            {t('welcome.back')}
          </Button>
          <WooStepProgress step={step} />
        </>
      )}
      <Button
        className="h-10 rounded-full px-6"
        disabled={disabled || blocked}
        onClick={() => void next()}
      >
        {t(intro ? 'wooSetup.start' : last ? 'wooSetup.permissions' : 'welcome.next')}
        <ArrowRight />
      </Button>
    </div>
  )
}
