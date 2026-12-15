import { memo } from 'react'
import { ArtifactExtension } from '@/components/artifacts/ArtifactCompactRow'
import { openArtifactPreview } from '@/components/artifacts/artifact-preview-tab'
import { Button } from '@/components/ui/button'
import { EMPTY_ARTIFACTS, useThreadArtifactsStore } from '@/state/thread-artifacts-store'

export const MessageArtifactCards = memo(function MessageArtifactCards({
  threadId,
  messageId
}: {
  threadId: string
  messageId: string
}) {
  const artifacts = useThreadArtifactsStore(
    (s) => s[threadId]?.byMessage?.get(messageId) ?? EMPTY_ARTIFACTS
  )
  if (!artifacts.length) return null
  return (
    <div className="flex flex-wrap gap-1 pt-1">
      {artifacts.map((artifact) => (
        <Button
          key={artifact.id}
          size="xs"
          variant="outline"
          title={artifact.displayPath}
          className="min-w-0 max-w-full gap-1"
          onClick={() => openArtifactPreview(artifact)}
        >
          <ArtifactExtension artifact={artifact} />
          <span className="truncate">{artifact.fileName}</span>
        </Button>
      ))}
    </div>
  )
})
