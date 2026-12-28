import { z } from 'zod'
import { ArtifactAuthorKindSchema } from './thread-artifact-schema.js'

const SelectionBaseSchema = z.object({
  id: z.string().min(1),
  artifactPath: z.string().min(1),
  displayPath: z.string().min(1),
  fileName: z.string().min(1),
  label: z.string().min(1).max(160)
})

const NormalizedRectSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().min(0).max(1),
  h: z.number().min(0).max(1)
})

export const ImageRegionSelectionSchema = SelectionBaseSchema.extend({
  kind: z.literal('image-region'),
  shape: z.enum(['rect', 'lasso', 'point']),
  regionIndex: z.number().int().positive().optional(),
  bboxNorm: NormalizedRectSchema,
  bboxPx: z.object({
    x: z.number().int().nonnegative(),
    y: z.number().int().nonnegative(),
    w: z.number().int().nonnegative(),
    h: z.number().int().nonnegative()
  }),
  imageSize: z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive()
  }),
  polygonNorm: z
    .array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]))
    .max(256)
    .optional(),
  previewAttachmentId: z.string().min(1).optional(),
  maskAttachmentId: z.string().min(1).optional()
})

export const VideoRangeSelectionSchema = SelectionBaseSchema.extend({
  kind: z.literal('video-range'),
  mode: z.enum(['point', 'range', 'region']),
  startSec: z.number().nonnegative(),
  endSec: z.number().nonnegative().optional(),
  durationSec: z.number().nonnegative().optional(),
  frameTimeSec: z.number().nonnegative().optional(),
  bboxNorm: NormalizedRectSchema.optional(),
  bboxPx: z
    .object({
      x: z.number().int().nonnegative(),
      y: z.number().int().nonnegative(),
      w: z.number().int().nonnegative(),
      h: z.number().int().nonnegative()
    })
    .optional(),
  frameSize: z
    .object({
      width: z.number().int().positive(),
      height: z.number().int().positive()
    })
    .optional(),
  frameAttachmentId: z.string().min(1).optional(),
  endFrameAttachmentId: z.string().min(1).optional()
})

export const TableRangeSelectionSchema = SelectionBaseSchema.extend({
  kind: z.literal('table-range'),
  rangeLabel: z.string().min(1).max(64),
  startRow: z.number().int().nonnegative(),
  endRow: z.number().int().nonnegative(),
  startCol: z.number().int().nonnegative(),
  endCol: z.number().int().nonnegative(),
  headers: z.array(z.string().max(120)).max(64),
  rowCount: z.number().int().nonnegative(),
  sampleRows: z.array(z.array(z.string().max(300)).max(32)).max(10)
})

export const TextRangeSelectionSchema = SelectionBaseSchema.extend({
  kind: z.literal('text-range'),
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  quote: z.string().min(1).max(4000),
  contextBefore: z.string().max(600).optional(),
  contextAfter: z.string().max(600).optional()
})

export const HtmlElementSelectionSchema = SelectionBaseSchema.extend({
  kind: z.literal('html-element'),
  selector: z.string().min(1).max(512),
  tagName: z.string().min(1).max(64),
  textSnippet: z.string().max(400),
  bboxNorm: NormalizedRectSchema.optional()
})

export const FileArtifactSelectionSchema = SelectionBaseSchema.extend({
  kind: z.literal('file')
})

export const ArtifactSelectionRefSchema = z.discriminatedUnion('kind', [
  ImageRegionSelectionSchema,
  VideoRangeSelectionSchema,
  TableRangeSelectionSchema,
  TextRangeSelectionSchema,
  HtmlElementSelectionSchema,
  FileArtifactSelectionSchema
])

export type ImageRegionSelection = z.infer<typeof ImageRegionSelectionSchema>
export type VideoRangeSelection = z.infer<typeof VideoRangeSelectionSchema>
export type TableRangeSelection = z.infer<typeof TableRangeSelectionSchema>
export type TextRangeSelection = z.infer<typeof TextRangeSelectionSchema>
export type HtmlElementSelection = z.infer<typeof HtmlElementSelectionSchema>
export type FileArtifactSelection = z.infer<typeof FileArtifactSelectionSchema>
export type ArtifactSelectionRef = z.infer<typeof ArtifactSelectionRefSchema>

export const ArtifactRevisionSummarySchema = z.object({
  id: z.string().min(1),
  artifactId: z.string().min(1),
  revNum: z.number().int().positive(),
  sizeBytes: z.number().int().nonnegative(),
  mimeType: z.string().min(1),
  hasBlob: z.boolean(),
  authorKind: ArtifactAuthorKindSchema,
  agentId: z.string().nullable(),
  turnId: z.string().nullable(),
  createdAt: z.number().int()
})

export const ArtifactRevisionsResponseSchema = z.object({
  artifactId: z.string().min(1),
  logicalPath: z.string().min(1),
  revisions: z.array(ArtifactRevisionSummarySchema)
})

export const ArtifactRestoreRevisionResponseSchema = z.object({
  ok: z.literal(true),
  artifactId: z.string().min(1),
  restoredToRevNum: z.number().int().positive(),
  newRevNum: z.number().int().positive()
})

export const ArtifactExportImageResponseSchema = z.object({
  logicalPath: z.string().min(1),
  displayPath: z.string().min(1),
  fileName: z.string().min(1),
  artifactId: z.string().min(1)
})

export type ArtifactRevisionSummary = z.infer<typeof ArtifactRevisionSummarySchema>
export type ArtifactRevisionsResponse = z.infer<typeof ArtifactRevisionsResponseSchema>
export type ArtifactRestoreRevisionResponse = z.infer<typeof ArtifactRestoreRevisionResponseSchema>
export type ArtifactExportImageResponse = z.infer<typeof ArtifactExportImageResponseSchema>
