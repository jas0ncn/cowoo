import type { ArtifactSelectionRef } from '@cowoo/shared'
import { escapeXmlAttr } from './thread-attachment-prompt.js'

const ARTIFACT_SELECTIONS_CLOSE = '</artifact_selections>'

function escapeBody(text: string): string {
  return text.replaceAll(ARTIFACT_SELECTIONS_CLOSE, '&lt;/artifact_selections&gt;')
}

function formatTimecode(sec: number): string {
  const safe = Math.max(0, sec)
  const mins = Math.floor(safe / 60)
  const rem = safe - mins * 60
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`
}

function escapeCell(value: string): string {
  return value.replaceAll('|', '\\|').replaceAll('\n', ' ')
}

function formatSelectionItem(
  selection: ArtifactSelectionRef,
  attachmentNames: ReadonlyMap<string, string>
): string {
  const baseAttrs = [
    `kind="${escapeXmlAttr(selection.kind)}"`,
    `path="${escapeXmlAttr(selection.artifactPath)}"`,
    `display_path="${escapeXmlAttr(selection.displayPath)}"`,
    `label="${escapeXmlAttr(selection.label)}"`
  ]

  switch (selection.kind) {
    case 'image-region': {
      const attrs = [
        ...baseAttrs,
        `shape="${escapeXmlAttr(selection.shape)}"`,
        ...(selection.regionIndex !== undefined ? [`index="#${selection.regionIndex}"`] : []),
        `image_size="${selection.imageSize.width}x${selection.imageSize.height}"`,
        `bbox_px="${selection.bboxPx.x},${selection.bboxPx.y},${selection.bboxPx.w},${selection.bboxPx.h}"`,
        `bbox_norm="${selection.bboxNorm.x.toFixed(4)},${selection.bboxNorm.y.toFixed(4)},${selection.bboxNorm.w.toFixed(4)},${selection.bboxNorm.h.toFixed(4)}"`
      ]
      if (selection.polygonNorm?.length) {
        attrs.push(`polygon_points="${selection.polygonNorm.length}"`)
      }
      const notes: string[] = []
      if (selection.previewAttachmentId) {
        const name =
          attachmentNames.get(selection.previewAttachmentId) ?? selection.previewAttachmentId
        notes.push(`Visual reference attached as image "${name}".`)
      }
      if (selection.maskAttachmentId) {
        const name = attachmentNames.get(selection.maskAttachmentId) ?? selection.maskAttachmentId
        notes.push(`Binary selection mask attached as image "${name}".`)
      }
      return notes.length
        ? `<selection ${attrs.join(' ')}>\n${escapeBody(notes.join(' '))}\n</selection>`
        : `<selection ${attrs.join(' ')} />`
    }
    case 'video-range': {
      const rangeStr =
        selection.endSec !== undefined
          ? `${formatTimecode(selection.startSec)}-${formatTimecode(selection.endSec)}`
          : formatTimecode(selection.startSec)
      const hasSpatialRegion = Boolean(selection.bboxNorm && selection.bboxPx)
      const attrs = [
        ...baseAttrs,
        `mode="${escapeXmlAttr(selection.mode)}"`,
        `start_sec="${selection.startSec.toFixed(2)}"`,
        ...(selection.endSec !== undefined ? [`end_sec="${selection.endSec.toFixed(2)}"`] : []),
        ...(selection.durationSec !== undefined
          ? [`duration_sec="${selection.durationSec.toFixed(2)}"`]
          : []),
        ...(selection.frameTimeSec !== undefined
          ? [`frame_time_sec="${selection.frameTimeSec.toFixed(2)}"`]
          : []),
        ...(selection.frameSize
          ? [`frame_size="${selection.frameSize.width}x${selection.frameSize.height}"`]
          : []),
        ...(selection.bboxPx
          ? [
              `bbox_px="${selection.bboxPx.x},${selection.bboxPx.y},${selection.bboxPx.w},${selection.bboxPx.h}"`
            ]
          : []),
        ...(selection.bboxNorm
          ? [
              `bbox_norm="${selection.bboxNorm.x.toFixed(4)},${selection.bboxNorm.y.toFixed(4)},${selection.bboxNorm.w.toFixed(4)},${selection.bboxNorm.h.toFixed(4)}"`
            ]
          : []),
        `timecode="${escapeXmlAttr(rangeStr)}"`
      ]
      const notes: string[] = []
      if (selection.frameAttachmentId) {
        const name = attachmentNames.get(selection.frameAttachmentId) ?? selection.frameAttachmentId
        notes.push(
          hasSpatialRegion
            ? `Annotated video frame with selected region attached as image "${name}".`
            : `Start keyframe attached as image "${name}".`
        )
      }
      if (selection.endFrameAttachmentId) {
        const name =
          attachmentNames.get(selection.endFrameAttachmentId) ?? selection.endFrameAttachmentId
        notes.push(`End keyframe attached as image "${name}".`)
      }
      return notes.length
        ? `<selection ${attrs.join(' ')}>\n${escapeBody(notes.join(' '))}\n</selection>`
        : `<selection ${attrs.join(' ')} />`
    }
    case 'table-range': {
      const attrs = [
        ...baseAttrs,
        `range="${escapeXmlAttr(selection.rangeLabel)}"`,
        `rows="${selection.rowCount}"`
      ]
      const lines: string[] = []
      if (selection.headers.length > 0) {
        lines.push(`| ${selection.headers.map(escapeCell).join(' | ')} |`)
        lines.push(`| ${selection.headers.map(() => '---').join(' | ')} |`)
      }
      for (const row of selection.sampleRows.slice(0, 10)) {
        lines.push(`| ${row.map(escapeCell).join(' | ')} |`)
      }
      return `<selection ${attrs.join(' ')}>\n${escapeBody(lines.join('\n'))}\n</selection>`
    }
    case 'text-range': {
      const attrs = [...baseAttrs, `lines="L${selection.startLine}-L${selection.endLine}"`]
      const parts: string[] = []
      if (selection.contextBefore) {
        parts.push(`Context before:\n${selection.contextBefore}`)
      }
      parts.push(`Selected text:\n${selection.quote}`)
      if (selection.contextAfter) {
        parts.push(`Context after:\n${selection.contextAfter}`)
      }
      return `<selection ${attrs.join(' ')}>\n${escapeBody(parts.join('\n\n'))}\n</selection>`
    }
    case 'html-element': {
      const attrs = [
        ...baseAttrs,
        `selector="${escapeXmlAttr(selection.selector)}"`,
        `tag="${escapeXmlAttr(selection.tagName)}"`,
        ...(selection.bboxNorm
          ? [
              `bbox_norm="${selection.bboxNorm.x.toFixed(4)},${selection.bboxNorm.y.toFixed(4)},${selection.bboxNorm.w.toFixed(4)},${selection.bboxNorm.h.toFixed(4)}"`
            ]
          : [])
      ]
      return selection.textSnippet
        ? `<selection ${attrs.join(' ')}>\n${escapeBody(selection.textSnippet)}\n</selection>`
        : `<selection ${attrs.join(' ')} />`
    }
    case 'file':
      return `<selection ${baseAttrs.join(' ')} />`
  }
}

export function formatArtifactSelectionsPromptContext(
  selections: readonly ArtifactSelectionRef[] | undefined,
  attachments: readonly { id: string; name: string }[] = []
): string {
  if (!selections || selections.length === 0) return ''
  const attachmentNames = new Map(attachments.map((item) => [item.id, item.name] as const))
  const items = selections.map((selection) => formatSelectionItem(selection, attachmentNames))
  return ['<artifact_selections>', ...items, ARTIFACT_SELECTIONS_CLOSE].join('\n')
}
