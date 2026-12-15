import { useTranslation } from 'react-i18next'
import cowooLogo from '@/assets/cowoo-logo.webp'

export function AppLoadingScreen() {
  const { t } = useTranslation()

  return (
    <div className="relative grid h-screen w-screen place-items-center bg-background text-foreground">
      <div className="titlebar-drag absolute inset-x-0 top-0" />
      <div className="workspace-loading-mark">
        <img src={cowooLogo} width="168" height="78" alt="Cowoo" />
        <span
          role="status"
          aria-label={t('app.loadingWorkspace', 'Loading workspace...')}
          className="workspace-loading-spinner text-muted-foreground"
        />
      </div>
    </div>
  )
}
