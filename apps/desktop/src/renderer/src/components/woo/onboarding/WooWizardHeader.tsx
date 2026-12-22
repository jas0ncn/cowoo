import { useTranslation } from 'react-i18next'
import type { DaemonRuntimeInfo } from '@cowoo/shared'
import { Button } from '@/components/ui/button'
import { saveLookBack } from './woo-preference-client'

export function WooWizardHeader({
  daemon,
  saving,
  setSaving,
  dismiss,
  failed
}: {
  daemon: DaemonRuntimeInfo
  saving: boolean
  setSaving: (value: boolean) => void
  dismiss: () => void
  failed: () => void
}) {
  const { t } = useTranslation()
  return (
    <header className="titlebar-drag flex h-16! shrink-0 items-center justify-end px-6">
      <Button
        variant="ghost"
        className="titlebar-no-drag text-muted-foreground"
        disabled={saving}
        onClick={async () => {
          setSaving(true)
          try {
            await saveLookBack(daemon, false)
            dismiss()
          } catch {
            failed()
          } finally {
            setSaving(false)
          }
        }}
      >
        {t('welcome.skip')}
      </Button>
    </header>
  )
}
