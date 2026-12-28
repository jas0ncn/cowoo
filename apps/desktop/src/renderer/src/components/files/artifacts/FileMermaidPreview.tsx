import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ArtifactPreviewProps } from '../file-preview-registry'
import { currentMermaidTheme, observeMermaidTheme, renderMermaid } from '../mermaid-renderer'
import { ChartRegionRefineShell } from '../studio/chart/ChartRegionRefineShell'
import { ArtifactLoading, ArtifactStatusCard } from './ArtifactStatusCard'
import { ArtifactViewport } from './ArtifactViewport'
import {
  downloadArtifact,
  exportSvgAsPng2x,
  graphicBaseName,
  serializeSizedSvg,
  svgBlob
} from './artifact-svg-export'
import {
  detectMermaidDiagramKind,
  extractMermaidError,
  mermaidDirective,
  parseMermaidSvg
} from './mermaid-artifact'

type RenderedDiagram =
  | {
      status: 'ready'
      markup: string
      exportMarkup: string
      size: ReturnType<typeof parseMermaidSvg>['size']
    }
  | { status: 'error'; diagnostic: ReturnType<typeof extractMermaidError> }

export default function FileMermaidPreview({
  content,
  name,
  tab,
  logicalPath,
  viewStateRef,
  onSwitchToSource
}: ArtifactPreviewProps) {
  const { t } = useTranslation()
  const [theme, setTheme] = useState(currentMermaidTheme)
  const [result, setResult] = useState<{ content: string; diagram: RenderedDiagram }>()
  const empty = !mermaidDirective(content)
  useEffect(() => observeMermaidTheme(setTheme), [])
  useEffect(() => {
    if (empty) return
    let cancelled = false
    const timer = window.setTimeout(async () => {
      try {
        const markup = await renderMermaid(content, theme)
        if (cancelled) return
        const { svg, size } = parseMermaidSvg(markup)
        const exportMarkup = serializeSizedSvg(svg, size)
        setResult({ content, diagram: { status: 'ready', markup, exportMarkup, size } })
      } catch (error) {
        if (!cancelled)
          setResult({
            content,
            diagram: { status: 'error', diagnostic: extractMermaidError(error, content) }
          })
      }
    }, 200)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [content, empty, theme])

  if (empty) {
    return (
      <ArtifactStatusCard
        title={t('artifactPreview.mermaidEmpty', 'Empty Mermaid diagram')}
        onSwitchToSource={onSwitchToSource}
      />
    )
  }
  const diagram = result?.content === content ? result.diagram : undefined
  if (!diagram)
    return (
      <ArtifactLoading>{t('artifactPreview.mermaidLoading', 'Rendering diagram')}</ArtifactLoading>
    )
  if (diagram.status === 'error') {
    return (
      <ArtifactStatusCard
        title={t('artifactPreview.mermaidError', 'Mermaid syntax error')}
        diagnostic={diagram.diagnostic}
        onSwitchToSource={onSwitchToSource}
      />
    )
  }

  const baseName = graphicBaseName(name)
  const { size } = diagram
  const label = t(`artifactPreview.kind_${detectMermaidDiagramKind(content)}`)
  return (
    <ChartRegionRefineShell
      tab={tab}
      logicalPath={logicalPath}
      width={size.width}
      height={size.height}
    >
      <ArtifactViewport
        size={size}
        defaultSurface="auto"
        metaText={`${label} · ${Math.round(size.width)} × ${Math.round(size.height)}`}
        viewStateRef={viewStateRef}
        onExportSvg={() => downloadArtifact(svgBlob(diagram.exportMarkup), `${baseName}.svg`)}
        onExportPng={(surface) =>
          exportSvgAsPng2x({
            svgMarkup: diagram.exportMarkup,
            size,
            surface,
            baseName,
            fallbackSvgProvider: async () => {
              const { svg, size: fallbackSize } = parseMermaidSvg(
                await renderMermaid(content, theme, { htmlLabels: false })
              )
              return { svgMarkup: serializeSizedSvg(svg, fallbackSize), size: fallbackSize }
            }
          })
        }
      >
        <div
          role="img"
          aria-label={name}
          className="artifact-mermaid h-full w-full"
          dangerouslySetInnerHTML={{ __html: diagram.markup }}
        />
      </ArtifactViewport>
    </ChartRegionRefineShell>
  )
}
