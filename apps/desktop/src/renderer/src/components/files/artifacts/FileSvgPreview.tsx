import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ArtifactPreviewProps } from '../file-preview-registry'
import { ArtifactLoading, ArtifactNoticeBar, ArtifactStatusCard } from './ArtifactStatusCard'
import { ArtifactViewport } from './ArtifactViewport'
import {
  downloadArtifact,
  exportImageAsPng2x,
  graphicBaseName,
  svgBlob
} from './artifact-svg-export'
import { ChartRegionRefineShell } from '../studio/chart/ChartRegionRefineShell'
import { inspectSvg } from './svg-inspector'
import { useSvgImage } from './use-svg-image'

export default function FileSvgPreview(props: ArtifactPreviewProps) {
  const { t } = useTranslation()
  const missingRoot = t('artifactPreview.svgMissingRoot', 'Expected an SVG root element.')
  const inspection = useMemo(
    () => inspectSvg(props.content, missingRoot),
    [props.content, missingRoot]
  )
  if (inspection.status === 'empty') {
    return (
      <ArtifactStatusCard
        title={t('artifactPreview.svgEmpty', 'Empty SVG')}
        onSwitchToSource={props.onSwitchToSource}
      />
    )
  }
  if (inspection.status === 'error') {
    return (
      <ArtifactStatusCard
        title={t('artifactPreview.svgError', 'Unable to render SVG')}
        diagnostic={inspection.diagnostic}
        onSwitchToSource={props.onSwitchToSource}
      />
    )
  }
  return <SvgGraphic {...props} inspection={inspection} />
}

function SvgGraphic({
  content,
  name,
  tab,
  logicalPath,
  onSwitchToSource,
  viewStateRef,
  inspection
}: ArtifactPreviewProps & {
  inspection: Extract<ReturnType<typeof inspectSvg>, { status: 'ready' }>
}) {
  const { t } = useTranslation()
  const [dismissed, setDismissed] = useState(false)
  const load = useCallback(() => svgBlob(content), [content])
  const result = useSvgImage(load)
  if (!result) return <ArtifactLoading>{t('files.loading')}</ArtifactLoading>
  if (result.status === 'error') {
    return (
      <ArtifactStatusCard
        title={t('artifactPreview.svgError', 'Unable to render SVG')}
        diagnostic={{
          message: t('artifactPreview.svgDecodeError', 'Check the SVG namespace and dimensions.')
        }}
        onSwitchToSource={onSwitchToSource}
      />
    )
  }
  const size = inspection.size ?? {
    width: result.image.naturalWidth,
    height: result.image.naturalHeight
  }
  if (!size.width || !size.height) {
    return (
      <ArtifactStatusCard
        title={t('artifactPreview.svgNoDimensions', 'Check SVG dimensions or add a viewBox.')}
        onSwitchToSource={onSwitchToSource}
      />
    )
  }
  const baseName = graphicBaseName(name)
  return (
    <div className="flex h-full min-h-0 flex-col">
      {inspection.hasDisabledFeatures && !dismissed && (
        <ArtifactNoticeBar warning onDismiss={() => setDismissed(true)}>
          {t(
            'artifactPreview.svgSafeNotice',
            'Scripts and external resources are disabled in safe SVG preview.'
          )}
        </ArtifactNoticeBar>
      )}
      <ChartRegionRefineShell
        tab={tab}
        logicalPath={logicalPath}
        width={size.width}
        height={size.height}
      >
        <ArtifactViewport
          size={size}
          defaultSurface="checker"
          viewStateRef={viewStateRef}
          onExportSvg={() => downloadArtifact(result.blob, `${baseName}.svg`)}
          onExportPng={(surface) => exportImageAsPng2x(result.image, size, surface, baseName)}
        >
          <img
            src={result.url}
            width={size.width}
            height={size.height}
            alt={name}
            draggable={false}
            className="block h-full w-full"
          />
        </ArtifactViewport>
      </ChartRegionRefineShell>
    </div>
  )
}
