import { stripThreadWorkspacePrefix } from '@cowoo/shared'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { ArtifactExtension } from '@/components/artifacts/ArtifactCompactRow'
import { openArtifactPreview } from '@/components/artifacts/artifact-preview-tab'
import { Button } from '@/components/ui/button'
import { EMPTY_ARTIFACTS, useThreadArtifactsStore } from '@/state/thread-artifacts-store'
import { useUiShellStore } from '@/state/ui-shell-store'

const inlineLimit = 3

export const MessageArtifactCards = memo(function MessageArtifactCards({
  threadId,
  messageId
}: {
  threadId: string
  messageId: string
}) {
  const { t } = useTranslation()
  const artifacts = useThreadArtifactsStore(
    (s) => s[threadId]?.byMessage?.get(messageId) ?? EMPTY_ARTIFACTS
  )
  if (!artifacts.length) return null
  const remaining = artifacts.length - inlineLimit
  const moreLabel =
    remaining > 0
      ? t('artifacts.openMore', 'Open Artifacts (+{{count}})', { count: remaining })
      : undefined
  return (
    <div className="flex flex-wrap gap-1 pt-1">
      {artifacts.slice(0, inlineLimit).map((artifact) => {
        const duplicate = artifacts.some(
          (other) => other.id !== artifact.id && other.fileName === artifact.fileName
        )
        // A single mount and the thread root can have the same display path.
        const path = duplicate
          ? './' + stripThreadWorkspacePrefix(artifact.logicalPath)
          : artifact.displayPath
        return (
          <Button
            key={artifact.id}
            size="xs"
            variant="outline"
            title={path}
            className="min-w-0 max-w-full gap-1"
            onClick={() => openArtifactPreview(artifact)}
          >
            <ArtifactExtension artifact={artifact} />
            {duplicate && (
              <span className="max-w-40 truncate text-muted-foreground">
                {path.slice(0, -artifact.fileName.length)}
              </span>
            )}
            <span className="truncate">{artifact.fileName}</span>
          </Button>
        )
      })}
      {remaining > 0 && (
        <Button
          size="xs"
          variant="ghost"
          title={moreLabel}
          aria-label={moreLabel}
          onClick={() => useUiShellStore.getState().setSidebarDrawer('artifacts')}
        >
          +{remaining}
        </Button>
      )}
    </div>
  )
})
