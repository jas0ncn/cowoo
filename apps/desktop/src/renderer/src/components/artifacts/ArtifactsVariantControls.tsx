import { List, ListTree, Pin, PinOff, Search } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { WorkspaceDrawerSegmentedTabs } from '@/components/ui/workspace-drawer-segmented-tabs'
import type { ArtifactsFilesViewMode } from './ArtifactFilesViewModeToggle'

export type ArtifactsViewTab = 'files' | 'timeline' | 'members'

const VIEW_TABS: readonly { id: ArtifactsViewTab; key: string }[] = [
  { id: 'members', key: 'artifacts.tabMembers' },
  { id: 'files', key: 'artifacts.tabFiles' },
  { id: 'timeline', key: 'artifacts.tabTimeline' }
]

export function ArtifactsViewTabs({
  value,
  ariaLabel,
  onChange
}: {
  value: ArtifactsViewTab
  ariaLabel: string
  onChange(next: ArtifactsViewTab): void
}) {
  const { t } = useTranslation()
  return (
    <WorkspaceDrawerSegmentedTabs
      value={value}
      ariaLabel={ariaLabel}
      options={VIEW_TABS.map(({ id, key }) => ({
        id,
        label: t(key),
        dataAttr: { 'data-artifacts-view-tab': id }
      }))}
      onChange={onChange}
    />
  )
}

export function ArtifactsHeaderActions({
  searchActive,
  showFilesViewMode,
  filesViewMode,
  canPin,
  pinned,
  onToggleSearch,
  onToggleFilesViewMode,
  onPin
}: {
  searchActive: boolean
  showFilesViewMode: boolean
  filesViewMode: ArtifactsFilesViewMode
  canPin: boolean
  pinned: boolean
  onToggleSearch(): void
  onToggleFilesViewMode(): void
  onPin(): void
}) {
  const { t } = useTranslation()
  const filesModeLabel = t(filesViewMode === 'tree' ? 'artifacts.viewList' : 'artifacts.viewTree')
  const pinLabel =
    !canPin && !pinned
      ? t('diff.pinNeedsWider', 'Widen sidebar to pin')
      : t(pinned ? 'artifacts.unpin' : 'artifacts.pin')

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <Button
        variant="ghost"
        size="icon-sm"
        data-active={searchActive}
        aria-pressed={searchActive}
        className="data-[active=true]:bg-brand-soft data-[active=true]:text-brand-text"
        title={t('artifacts.search')}
        aria-label={t('artifacts.search')}
        onClick={onToggleSearch}
      >
        <Search className="size-3.5" />
      </Button>
      {showFilesViewMode && (
        <Button
          variant="ghost"
          size="icon-sm"
          data-files-view-mode={filesViewMode}
          title={filesModeLabel}
          aria-label={filesModeLabel}
          onClick={onToggleFilesViewMode}
        >
          {filesViewMode === 'tree' ? (
            <List className="size-3.5" />
          ) : (
            <ListTree className="size-3.5" />
          )}
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        disabled={!canPin && !pinned}
        data-active={pinned}
        aria-pressed={pinned}
        className="data-[active=true]:bg-brand-soft data-[active=true]:text-brand-text"
        title={pinLabel}
        aria-label={pinLabel}
        onClick={onPin}
      >
        {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
      </Button>
    </div>
  )
}
