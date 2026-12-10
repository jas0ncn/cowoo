import { engineDisplayName } from '@cowoo/shared'
import type { EngineKind, UpdateEngineCliSettingsInput } from '@cowoo/shared'
import { GripVertical, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { AddCustomEngineButton } from './AddCustomEngineButton'
import { EngineCliRow } from './EngineCliRow'
import { useEngineUpdates } from './use-engine-updates'
import { SettingsGroup, SettingsSection } from './SettingsGroup'

export function EnginesSettingsSection() {
  const { t } = useTranslation()
  const engines = useEngineSettingsStore((s) => s.engines)
  const engineUpdates = useEngineUpdates(engines)
  const engineSettings = useEngineSettingsStore((s) => s.engineSettings)
  const modelCatalogs = useEngineSettingsStore((s) => s.modelCatalogs)
  const refreshing = useEngineSettingsStore((s) => s.refreshing)
  const updateEngineSettings = useEngineSettingsStore((s) => s.updateEngineSettings)
  const refreshEngines = useEngineSettingsStore((s) => s.refreshEngines)
  const [macHomeDirectory, setMacHomeDirectory] = useState<string>()

  useEffect(() => {
    const desktop = window.cowooDesktop
    if (desktop?.platform !== 'darwin' || !desktop.getUserHomeDirectory) return
    let active = true
    void desktop.getUserHomeDirectory().then(
      (home) => {
        if (active && home) setMacHomeDirectory(home)
      },
      () => {}
    )
    return () => {
      active = false
    }
  }, [])

  const handleRefresh = useCallback(() => {
    const daemon = useWorkspaceStore.getState().daemon
    if (daemon) {
      void refreshEngines(daemon)
    }
  }, [refreshEngines])

  const handleUpdate = useCallback(
    async (engine: EngineKind, patch: UpdateEngineCliSettingsInput) => {
      const daemon = useWorkspaceStore.getState().daemon
      if (daemon) {
        await updateEngineSettings(daemon, engine, patch)
      }
    },
    [updateEngineSettings]
  )

  const listed = engines.filter(
    ({ engine }) => engine !== 'acp_custom' || engineSettings[engine]?.executableOverride.trim()
  )
  const active = listed.filter((p) => p.available && engineSettings[p.engine]?.enabled)
  const inactive = listed.filter((p) => !p.available || !engineSettings[p.engine]?.enabled)
  const [dragged, setDragged] = useState<EngineKind | null>(null)
  const [over, setOver] = useState<EngineKind | null>(null)
  const [rowHeight, setRowHeight] = useState(0)
  const sourceIndex = active.findIndex(({ engine }) => engine === dragged)
  const targetIndex = active.findIndex(({ engine }) => engine === over)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const move = async (from: EngineKind, to: EngineKind) => {
    const daemon = useWorkspaceStore.getState().daemon
    if (!daemon || saving || from === to) return
    const order = active.map((p) => p.engine)
    const source = order.indexOf(from),
      target = order.indexOf(to)
    if (source < 0 || target < 0) return
    order.splice(source, 1)
    order.splice(target, 0, from)
    setSaving(true)
    setError('')
    try {
      await useEngineSettingsStore.getState().reorderEngines(daemon, order)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingsSection
      title={t('settings.agentsClisNav', 'Agent Engines')}
      headerAction={
        <div className="flex items-center gap-2">
          <AddCustomEngineButton />
          <Button variant="secondary" size="sm" disabled={refreshing} onClick={handleRefresh}>
            <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
            <span>{t('settings.refreshClis', 'Refresh')}</span>
          </Button>
        </div>
      }
    >
      {active.length > 0 && (
        <SettingsGroup title={t('settings.enabledEngines', 'Enabled engines')}>
          {active.map((probe, index) => (
            <div
              key={probe.engine}
              data-engine-row={probe.engine}
              onDragOver={(event) => {
                if (dragged) {
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  setOver(probe.engine)
                }
              }}
              onDrop={(event) => {
                if (!dragged) return
                event.preventDefault()
                void move(dragged, probe.engine)
                setDragged(null)
                setOver(null)
              }}
            >
              <div
                className={cn(
                  'bg-card motion-safe:transition-transform motion-safe:duration-150',
                  dragged && 'pointer-events-none',
                  dragged === probe.engine && 'opacity-0'
                )}
                style={{
                  transform: `translateY(${index > sourceIndex && index <= targetIndex ? -rowHeight : targetIndex >= 0 && index >= targetIndex && index < sourceIndex ? rowHeight : 0}px)`
                }}
              >
                <EngineCliRow
                  probe={probe}
                  macHomeDirectory={macHomeDirectory}
                  update={engineUpdates(probe)}
                  settings={engineSettings[probe.engine]!}
                  catalog={modelCatalogs[probe.engine]}
                  onUpdate={(patch) => handleUpdate(probe.engine, patch)}
                  grip={
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      className="shrink-0 cursor-grab text-muted-foreground active:cursor-grabbing"
                      draggable={!saving}
                      aria-disabled={saving}
                      aria-label={t('settings.reorderEngine', {
                        name: engineDisplayName(probe.engine)
                      })}
                      title={t('settings.reorderEngine', { name: engineDisplayName(probe.engine) })}
                      onDragStart={(event) => {
                        const row = event.currentTarget.closest<HTMLElement>('[data-engine-row]')!
                        const bounds = row.getBoundingClientRect()
                        const preview = row.cloneNode(true) as HTMLElement
                        Object.assign(preview.style, {
                          position: 'fixed',
                          left: '-10000px',
                          top: '0',
                          width: `${bounds.width}px`
                        })
                        row.after(preview)
                        event.dataTransfer.setDragImage(
                          preview,
                          event.clientX - bounds.left,
                          event.clientY - bounds.top
                        )
                        requestAnimationFrame(() => preview.remove())
                        setRowHeight(bounds.height)
                        setOver(probe.engine)
                        event.dataTransfer.effectAllowed = 'move'
                        event.dataTransfer.setData('text/plain', probe.engine)
                        setDragged(probe.engine)
                      }}
                      onDragEnd={() => {
                        setDragged(null)
                        setOver(null)
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                        event.preventDefault()
                        const neighbor = active[index + (event.key === 'ArrowUp' ? -1 : 1)]
                        if (neighbor) void move(probe.engine, neighbor.engine)
                      }}
                    >
                      <GripVertical className="size-4" />
                    </Button>
                  }
                />
              </div>
            </div>
          ))}
        </SettingsGroup>
      )}
      {inactive.length > 0 && (
        <SettingsGroup title={t('settings.inactiveEngines', 'Disabled or not installed')}>
          {inactive.map((probe) => (
            <EngineCliRow
              key={probe.engine}
              probe={probe}
              macHomeDirectory={macHomeDirectory}
              update={engineUpdates(probe)}
              settings={engineSettings[probe.engine]!}
              catalog={modelCatalogs[probe.engine]}
              onUpdate={(patch) => handleUpdate(probe.engine, patch)}
            />
          ))}
        </SettingsGroup>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </SettingsSection>
  )
}
