import type { EngineKind, EngineModelCatalog } from '@cowoo/shared'
import { Check, RefreshCw, Search } from 'lucide-react'
import { useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/class-names'
import { useEngineSettingsStore } from '@/state/engine-settings-store'
import { useWorkspaceStore } from '@/state/workspace-store'
import { defaultModelOptionId, filterModelOptions, modelOptions } from './model-options'
import { ModelReasoningOptions, type ModelReasoning } from './ModelReasoningOptions'

interface ModelPickerContentProps {
  readonly value: string | null
  readonly catalog?: EngineModelCatalog
  readonly engine?: EngineKind
  readonly reasoning?: ModelReasoning
  readonly disabled?: boolean
  readonly menuMode?: boolean
  onSelect(model: string | null): void
}

export function ModelPickerContent({
  value,
  catalog,
  engine,
  reasoning,
  disabled = false,
  menuMode = false,
  onSelect
}: ModelPickerContentProps) {
  const { t } = useTranslation()
  const listId = useId()
  const resolvedEngine = engine ?? catalog?.engine
  const daemon = useWorkspaceStore((s) => s.daemon)
  const supportsModelDiscovery = useEngineSettingsStore((s) => {
    const probe = s.engines.find((entry) => entry.engine === resolvedEngine)
    return probe?.supportsModelDiscovery !== false
  })
  const [refreshingModels, setRefreshingModels] = useState(false)
  const [refreshFailed, setRefreshFailed] = useState(false)
  const defaultId = defaultModelOptionId(catalog)
  const defaultName = catalog?.models.find((model) => model.id === defaultId)?.label ?? defaultId
  const defaultLabel = defaultName ?? t('agent.defaultModel', 'Engine Default')
  const selectedValue = value ?? defaultId ?? null
  const options = useMemo(
    () => modelOptions(value, catalog, defaultLabel),
    [value, catalog, defaultLabel]
  )
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(() =>
    Math.max(
      0,
      options.findIndex((option) => option.value === selectedValue)
    )
  )
  const filtered = useMemo(() => filterModelOptions(options, query), [options, query])
  const activeIndex = Math.min(active, Math.max(0, filtered.length - 1))

  useEffect(() => {
    if (filtered.length)
      document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' })
  }, [listId, activeIndex, filtered.length])

  useEffect(() => {
    if (!daemon) return
    void useEngineSettingsStore
      .getState()
      .syncModelCatalogs(daemon)
      .catch(() => undefined)
  }, [daemon])

  const refreshLabel = t('agent.refreshModels', 'Sync models')
  const refreshFailedLabel = t('agent.refreshModelsFailed', 'Could not sync models')

  async function refreshModels() {
    if (!daemon || !resolvedEngine || refreshingModels) return
    setRefreshingModels(true)
    setRefreshFailed(false)
    try {
      await useEngineSettingsStore.getState().refreshModelCatalog(daemon, resolvedEngine)
    } catch {
      setRefreshFailed(true)
    } finally {
      setRefreshingModels(false)
    }
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      onKeyDown={(event) => {
        if (menuMode && event.key !== 'Escape') event.stopPropagation()
      }}
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-2.5">
        <Search aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <Input
          role="combobox"
          aria-label={t('agent.searchModels', 'Search models')}
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={filtered.length ? `${listId}-${activeIndex}` : undefined}
          autoComplete="off"
          autoFocus={menuMode}
          disabled={disabled}
          placeholder={t('agent.searchModels', 'Search models')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setActive(0)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              setActive((index) =>
                Math.max(
                  0,
                  Math.min(filtered.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))
                )
              )
            } else if (event.key === 'Enter' && filtered[activeIndex]) {
              event.preventDefault()
              const chosen = filtered[activeIndex].value
              onSelect(chosen === defaultId ? null : chosen)
            }
          }}
          className="h-9 min-w-0 border-0 bg-transparent px-0 text-[13px] shadow-none focus-visible:ring-0"
        />
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={
            disabled || refreshingModels || !daemon || !resolvedEngine || !supportsModelDiscovery
          }
          aria-label={refreshLabel}
          aria-busy={refreshingModels}
          title={refreshFailed ? refreshFailedLabel : refreshLabel}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => void refreshModels()}
          className="shrink-0"
        >
          <RefreshCw
            className={cn('size-3.5', refreshingModels && 'animate-spin')}
            aria-hidden="true"
          />
        </Button>
      </div>
      {refreshFailed && (
        <span role="status" className="sr-only">
          {refreshFailedLabel}
        </span>
      )}
      <div
        id={listId}
        role="listbox"
        aria-label={t('agent.modelLabel', 'Model')}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1"
      >
        {filtered.map((option, index) => (
          <Button
            key={option.value === null ? 'default' : `model-${option.value}`}
            id={`${listId}-${index}`}
            disabled={disabled}
            role="option"
            aria-selected={option.value === selectedValue}
            tabIndex={-1}
            variant="ghost"
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => setActive(index)}
            onClick={() => onSelect(option.value === defaultId ? null : option.value)}
            className={cn(
              'h-auto min-h-7 w-full justify-between gap-2.5 px-2 py-1 text-left text-[13px] font-normal text-foreground',
              index === activeIndex && 'bg-accent'
            )}
          >
            <span className="min-w-0 truncate">{option.label}</span>
            {option.value === selectedValue && (
              <Check aria-hidden="true" className="size-3.5 text-brand-text" />
            )}
          </Button>
        ))}
        {!filtered.length && (
          <p role="status" className="px-2 py-2.5 text-[13px] text-muted-foreground">
            {t('agent.noModelsFound', 'No models found')}
          </p>
        )}
      </div>
      {reasoning && reasoning.levels.length > 0 && (
        <ModelReasoningOptions reasoning={reasoning} disabled={disabled} />
      )}
    </div>
  )
}
