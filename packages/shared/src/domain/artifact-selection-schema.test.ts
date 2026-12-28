import { describe, expect, it } from 'vitest'
import {
  ArtifactExportImageResponseSchema,
  ArtifactRevisionsResponseSchema,
  ArtifactSelectionRefSchema
} from './artifact-selection-schema.js'
import { SendMessageInputSchema } from './message-schema.js'

describe('ArtifactSelectionRefSchema', () => {
  it('parses all 6 cross-modal selection variants', () => {
    const variants = [
      {
        id: 'sel-1',
        kind: 'image-region',
        artifactPath: 'design/hero.png',
        displayPath: './design/hero.png',
        fileName: 'hero.png',
        label: '#1',
        shape: 'rect',
        regionIndex: 1,
        bboxNorm: { x: 0.1, y: 0.2, w: 0.4, h: 0.3 },
        bboxPx: { x: 100, y: 200, w: 380, h: 240 },
        imageSize: { width: 1000, height: 800 },
        previewAttachmentId: 'att-1'
      },
      {
        id: 'sel-2',
        kind: 'video-range',
        artifactPath: 'media/teaser.mp4',
        displayPath: './media/teaser.mp4',
        fileName: 'teaser.mp4',
        label: '00:08.0–00:14.5',
        mode: 'region',
        startSec: 8,
        endSec: 14.5,
        durationSec: 34,
        frameTimeSec: 10.2,
        bboxNorm: { x: 0.2, y: 0.15, w: 0.3, h: 0.25 },
        bboxPx: { x: 384, y: 162, w: 576, h: 270 },
        frameSize: { width: 1920, height: 1080 },
        frameAttachmentId: 'att-2'
      },
      {
        id: 'sel-3',
        kind: 'table-range',
        artifactPath: 'data/q4.csv',
        displayPath: './data/q4.csv',
        fileName: 'q4.csv',
        label: 'C2:D6',
        rangeLabel: 'C2:D6',
        startRow: 1,
        endRow: 5,
        startCol: 2,
        endCol: 3,
        headers: ['Channel', 'Conversion'],
        rowCount: 5,
        sampleRows: [['Search', '4.2%']]
      },
      {
        id: 'sel-4',
        kind: 'text-range',
        artifactPath: 'docs/copy.md',
        displayPath: './docs/copy.md',
        fileName: 'copy.md',
        label: 'L18-24',
        startLine: 18,
        endLine: 24,
        quote: 'Launch faster with Cowoo.',
        contextBefore: '## Hero',
        contextAfter: 'Try it today.'
      },
      {
        id: 'sel-5',
        kind: 'html-element',
        artifactPath: 'web/landing.html',
        displayPath: './web/landing.html',
        fileName: 'landing.html',
        label: 'button.cta-primary',
        selector: 'main > button.cta-primary',
        tagName: 'button',
        textSnippet: 'Get Started'
      },
      {
        id: 'sel-6',
        kind: 'file',
        artifactPath: 'docs/readme.md',
        displayPath: './docs/readme.md',
        fileName: 'readme.md',
        label: 'readme.md'
      }
    ] as const

    for (const item of variants) {
      expect(ArtifactSelectionRefSchema.parse(item).kind).toBe(item.kind)
    }
  })

  it('rejects table-range with more than 10 sample rows and accepts selection-only messages', () => {
    const oversizedTable = {
      id: 'sel-big',
      kind: 'table-range' as const,
      artifactPath: 'data/q4.csv',
      displayPath: './data/q4.csv',
      fileName: 'q4.csv',
      label: 'A1:B20',
      rangeLabel: 'A1:B20',
      startRow: 0,
      endRow: 19,
      startCol: 0,
      endCol: 1,
      headers: ['A', 'B'],
      rowCount: 20,
      sampleRows: Array.from({ length: 11 }, (_, i) => [`r${i}`, `${i}`])
    }
    expect(ArtifactSelectionRefSchema.safeParse(oversizedTable).success).toBe(false)

    const validMessage = SendMessageInputSchema.parse({
      targetAgentId: 'agent-1',
      content: '',
      artifactSelections: [
        {
          id: 'sel-file',
          kind: 'file',
          artifactPath: 'docs/spec.md',
          displayPath: './docs/spec.md',
          fileName: 'spec.md',
          label: 'spec.md'
        }
      ]
    })
    expect(validMessage.artifactSelections).toHaveLength(1)
  })

  it('validates revision and export responses', () => {
    expect(
      ArtifactRevisionsResponseSchema.parse({
        artifactId: 'art-1',
        logicalPath: 'design/hero.png',
        revisions: [
          {
            id: 'rev-1',
            artifactId: 'art-1',
            revNum: 1,
            sizeBytes: 4096,
            mimeType: 'image/png',
            hasBlob: true,
            authorKind: 'agent',
            agentId: 'designer',
            turnId: 'turn-1',
            createdAt: 1000
          }
        ]
      }).revisions
    ).toHaveLength(1)

    expect(
      ArtifactExportImageResponseSchema.parse({
        logicalPath: 'media/frame-00-12.png',
        displayPath: './media/frame-00-12.png',
        fileName: 'frame-00-12.png',
        artifactId: 'art-2'
      }).fileName
    ).toBe('frame-00-12.png')
  })
})
