import type { EngineModelCatalog, EngineProbeStatus } from '@cowoo/shared'
import { List, RefreshCw, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { daemonFetch } from '@/lib/daemon-client'
import { useWorkspaceStore } from '@/state/workspace-store'
import { useEngineSettingsStore } from '@/state/engine-settings-store'

export function EngineModelsDialog({ probe, label }: { probe: EngineProbeStatus; label: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [catalog, setCatalog] = useState<EngineModelCatalog | null>(null)
  const [error, setError] = useState('')
  const supported =
    probe.supportsModelDiscovery ??
    ['claude', 'codex', 'antigravity', 'opencode', 'pi'].includes(probe.engine)

  const refresh = async () => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) return
    setLoading(true)
    setError('')
    setCatalog(null)
    try {
      const result = await daemonFetch<{ catalog: EngineModelCatalog }>(
        daemon,
        `/api/models/${encodeURIComponent(probe.engine)}/refresh`,
        { method: 'POST' }
      )
      setCatalog(result.catalog)
      useEngineSettingsStore.getState().setRefreshedCatalog(result.catalog)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) void refresh()
      }}
    >
      <Button
        variant="ghost"
        size="sm"
        disabled={!probe.available || !supported}
        title={t('settings.engineModels', { name: label })}
        aria-label={t('settings.engineModels', { name: label })}
        onClick={() => {
          setOpen(true)
          void refresh()
        }}
      >
        <List className="size-4" />
        <span>{t('settings.engineModelsButton')}</span>
      </Button>
      <DialogContent
        aria-describedby={undefined}
        showClose={false}
        className="flex max-h-[75vh] flex-col"
      >
        <DialogHeader className="flex items-center justify-between gap-3 space-y-0 pr-0">
          <DialogTitle>{t('settings.engineModels', { name: label })}</DialogTitle>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="secondary" size="sm" disabled={loading} onClick={() => void refresh()}>
              <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} />
              {t('settings.refreshClis')}
            </Button>
            <DialogClose asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t('common.close', 'Close')}>
                <X className="size-4" />
              </Button>
            </DialogClose>
          </div>
        </DialogHeader>
        {loading ? (
          <p className="text-xs text-muted-foreground">{t('settings.engineModelsLoading')}</p>
        ) : null}
        {error ? (
          <p role="alert" className="text-xs text-destructive select-text">
            {error}
          </p>
        ) : null}
        {catalog && catalog.models.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('settings.engineModelsEmpty')}</p>
        ) : null}
        {catalog && catalog.models.length > 0 ? (
          <div className="space-y-2 overflow-y-auto">
            {catalog.models.map((model) => (
              <div key={model.id} className="rounded-md border border-border p-3 text-xs">
                <div className="font-medium">{model.label}</div>
                <div className="select-text font-mono text-muted-foreground">{model.id}</div>
                <div className="mt-1 text-muted-foreground">
                  {t('settings.engineThinkingLevels')}:{' '}
                  {model.reasoningLevels?.length
                    ? model.reasoningLevels.join(', ')
                    : t('settings.engineThinkingUnavailable')}
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
