import type { ThreadArtifact } from '@cowoo/shared'
import { Check, Copy, CornerDownLeft, FolderOpen, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { fileManagerActionLabel } from '@/components/files/file-manager-labels'
import { useOpenInFileManager } from '@/components/files/use-open-in-file-manager'

export function ArtifactRowActions({
  artifact,
  archived,
  onDismiss,
  onReference
}: {
  artifact: ThreadArtifact
  archived: boolean
  onDismiss(): void
  onReference(ask: boolean): void
}) {
  const { t } = useTranslation()
  const reveal = useOpenInFileManager()
  const [copied, setCopied] = useState(false)
  const latestAction = artifact.lineage.at(-1)?.action ?? artifact.status
  const removed = latestAction === 'deleted'
  const canReveal = Boolean(window.cowooDesktop?.openInFileManager)

  function handleCopyPath() {
    void navigator.clipboard?.writeText(artifact.displayPath).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    })
  }

  return (
    <div className="hidden items-center group-hover:flex group-focus-within:flex">
      {removed ? (
        !archived && (
          <Button
            variant="ghost"
            size="icon-xs"
            title={t('artifacts.dismiss')}
            aria-label={t('artifacts.dismiss')}
            onClick={onDismiss}
          >
            <X />
          </Button>
        )
      ) : (
        <>
          {!archived && (
            <Button
              variant="ghost"
              size="icon-xs"
              title={t('artifacts.addToChat')}
              aria-label={t('artifacts.addToChat')}
              onClick={() => onReference(false)}
            >
              <CornerDownLeft />
            </Button>
          )}
          {canReveal ? (
            <Button
              variant="ghost"
              size="icon-xs"
              title={fileManagerActionLabel(t, 'reveal')}
              aria-label={fileManagerActionLabel(t, 'reveal')}
              onClick={() =>
                void reveal({
                  workspace: artifact,
                  path: artifact.logicalPath,
                  displayPath: artifact.displayPath,
                  mode: 'reveal'
                })
              }
            >
              <FolderOpen />
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="icon-xs"
              title={t(copied ? 'artifacts.pathCopied' : 'artifacts.copyPath')}
              aria-label={t('artifacts.copyPath')}
              onClick={handleCopyPath}
            >
              {copied ? <Check className="text-status-ready" /> : <Copy />}
            </Button>
          )}
        </>
      )}
    </div>
  )
}
