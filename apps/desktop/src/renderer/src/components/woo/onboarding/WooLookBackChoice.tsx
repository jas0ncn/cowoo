import { supportsWooReview, type EngineKind } from '@cowoo/shared'
import { useTranslation } from 'react-i18next'
export function WooLookBackChoice({
  engine,
  checked,
  onChange
}: {
  engine: EngineKind | null | undefined
  checked: boolean
  onChange: (enabled: boolean) => void
}) {
  const { t } = useTranslation()
  return (
    <label className="flex cursor-pointer items-start gap-2 px-1 text-xs leading-relaxed text-muted-foreground">
      <input
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-primary"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>
        {t('wooSetup.lookBack')}
        {checked && engine && !supportsWooReview(engine) && (
          <span role="status" className="mt-1 block text-foreground">
            {t('habits.reviewEngine')}
          </span>
        )}
      </span>
    </label>
  )
}
