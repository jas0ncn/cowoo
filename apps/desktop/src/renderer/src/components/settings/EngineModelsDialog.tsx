import type { EngineModelCatalog, EngineProbeStatus } from '@cowoo/shared'
import { List, RefreshCw, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EngineIcon } from '@/components/agents/EngineLabel'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { daemonFetch } from '@/lib/daemon-client'
import { cn } from '@/lib/class-names'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { useWorkspaceStore } from '@/state/workspace-store'

export function EngineModelsDialog({ probe, label }: { probe: EngineProbeStatus; label: string }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [catalog, setCatalog] = useState<EngineModelCatalog | null>(null)
  const [error, setError] = useState('')
  const supported =
    probe.supportsModelDiscovery ??
    ['claude', 'codex', 'antigravity', 'opencode', 'pi', 'trae'].includes(probe.engine)

  const refresh = async () => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon) {
      return
    }

    setLoading(true)
    setError('')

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
        if (next) {
          void refresh()
        }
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
        className="flex max-h-[75vh] max-w-[560px] flex-col"
      >
        <DialogHeader className="flex items-center justify-between gap-3 space-y-0 pr-0">
          <DialogTitle className="flex min-w-0 items-center gap-2">
            <EngineIcon engine={probe.engine} className="size-4 shrink-0" />
            <span className="truncate">{t('settings.engineModels', { name: label })}</span>
            {catalog && catalog.models.length > 0 ? (
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-normal tabular-nums text-muted-foreground">
                {catalog.models.length}
              </span>
            ) : null}
          </DialogTitle>

          <div className="flex shrink-0 items-center gap-1.5">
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

        {loading && !catalog ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            {t('settings.engineModelsLoading')}
          </p>
        ) : null}

        {error ? (
          <p role="alert" className="text-xs text-destructive select-text">
            {error}
          </p>
        ) : null}

        {catalog && catalog.models.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            {t('settings.engineModelsEmpty')}
          </p>
        ) : null}

        {catalog && catalog.models.length > 0 ? (
          <div
            className={cn(
              'min-h-0 overflow-y-auto rounded-lg border border-border/70 transition-opacity',
              loading && 'opacity-60'
            )}
          >
            <div className="divide-y divide-border/50">
              {catalog.models.map((model) => (
                <div
                  key={model.id}
                  className="flex items-center justify-between gap-4 px-3.5 py-2.5 transition-colors hover:bg-muted/40"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium text-foreground">
                      {model.label}
                    </div>
                    <div className="truncate select-text font-mono text-[11px] text-muted-foreground">
                      {model.id}
                    </div>
                  </div>

                  <div
                    className="flex shrink-0 flex-wrap items-center justify-end gap-1"
                    title={
                      model.reasoningLevels?.length
                        ? `${t('settings.engineThinkingLevels')}: ${model.reasoningLevels.join(', ')}`
                        : `${t('settings.engineThinkingLevels')}: ${t('settings.engineThinkingUnavailable')}`
                    }
                  >
                    {model.reasoningLevels?.length ? (
                      model.reasoningLevels.map((level) => (
                        <span
                          key={level}
                          className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                        >
                          {level}
                        </span>
                      ))
                    ) : (
                      <span className="text-[11px] text-muted-foreground/50">—</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
