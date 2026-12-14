import { Check, Copy } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { ArtifactIconButton } from './ArtifactIconButton'

export function ArtifactCopyButton({
  label,
  copied,
  onCopy
}: {
  label: string
  copied: boolean
  onCopy(): void
}) {
  const { t } = useTranslation()
  return (
    <ArtifactIconButton
      label={copied ? t('artifactPreview.copied', 'Copied') : label}
      className="shrink-0"
      onClick={(event) => {
        event.stopPropagation()
        onCopy()
      }}
    >
      {copied ? <Check /> : <Copy />}
    </ArtifactIconButton>
  )
}
