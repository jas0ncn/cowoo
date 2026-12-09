import type { EngineKind } from '@cowoo/shared'
import { LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function EngineInstallButton({ engine }: { readonly engine: EngineKind }) {
  const { t } = useTranslation()
  const daemon = useWorkspaceStore((state) => state.daemon)
  const installEngine = useEngineSettingsStore((state) => state.installEngine)
  const [installing, setInstalling] = useState(false)
  const [error, setError] = useState('')

  async function install() {
    if (!daemon || installing) return
    setInstalling(true)
    setError('')
    try {
      await installEngine(daemon, engine)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setInstalling(false)
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={!daemon || installing}
        onClick={() => void install()}
      >
        {installing && <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />}
        {installing ? t('settings.engineInstalling') : t('settings.installEngine')}
      </Button>
      {error && (
        <p role="alert" className="max-w-56 truncate text-xs text-destructive" title={error}>
          {t('settings.engineInstallFailed')}
        </p>
      )}
    </div>
  )
}
