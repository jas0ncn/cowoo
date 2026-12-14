import { z } from 'zod'

export const WorkspaceFileEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  directory: z.boolean()
})
export const WorkspaceDirectorySchema = z.object({ entries: z.array(WorkspaceFileEntrySchema) })
export const FileLocationSchema = z.object({
  path: z.string(),
  workspacePath: z.string().nullable(),
  localPath: z.string().optional(),
  isDirectory: z.boolean().optional()
})
export const FilePreviewSchema = FileLocationSchema.extend({
  revision: z.string(),
  content: z.string()
})
export const SaveFileInputSchema = z.object({
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  content: z.string().max(2 * 1024 * 1024)
})
export type SaveFileInput = z.infer<typeof SaveFileInputSchema>
export type WorkspaceDirectory = z.infer<typeof WorkspaceDirectorySchema>
export type WorkspaceFileEntry = z.infer<typeof WorkspaceFileEntrySchema>
export const FileArtifactPreviewKindSchema = z.enum([
  'markdown',
  'html',
  'svg',
  'mermaid',
  'csv',
  'tsv',
  'json',
  'yaml'
])
export type FileArtifactPreviewKind = z.infer<typeof FileArtifactPreviewKindSchema>

export const ImagePreviewFallbackReasonSchema = z.enum(['exceeds_text_limit'])
export type ImagePreviewFallbackReason = z.infer<typeof ImagePreviewFallbackReasonSchema>

export const FileBrowserPreviewSchema = z.union([
  FilePreviewSchema,
  FileLocationSchema.extend({
    kind: z.literal('image'),
    fallbackReason: ImagePreviewFallbackReasonSchema.optional()
  }),
  FileLocationSchema.extend({ kind: z.literal('unsupported') })
])
export const WorkspaceFileWatchInputSchema = z.object({ path: z.string().min(1) })
export const WorkspaceFileWatchResponseSchema = z.object({ watchId: z.string().nullable() })
export type WorkspaceFileWatchInput = z.infer<typeof WorkspaceFileWatchInputSchema>
export type WorkspaceFileWatchResponse = z.infer<typeof WorkspaceFileWatchResponseSchema>
export type FileBrowserPreview = z.infer<typeof FileBrowserPreviewSchema>
export type FileLocation = z.infer<typeof FileLocationSchema>
export type FilePreview = z.infer<typeof FilePreviewSchema>

export const WorkspaceFileResolveResponseSchema = z.object({
  localPath: z.string()
})
export type WorkspaceFileResolveResponse = z.infer<typeof WorkspaceFileResolveResponseSchema>

export const FileManagerOpenModeSchema = z.enum(['reveal', 'open_dir'])
export type FileManagerOpenMode = z.infer<typeof FileManagerOpenModeSchema>

export const FileManagerOpenRequestSchema = z.object({
  path: z.string().min(1),
  mode: FileManagerOpenModeSchema
})
export type FileManagerOpenRequest = z.infer<typeof FileManagerOpenRequestSchema>

export const FileManagerOpenErrorCodeSchema = z.enum([
  'invalid_path',
  'not_found',
  'permission_denied',
  'not_a_directory',
  'open_failed'
])
export type FileManagerOpenErrorCode = z.infer<typeof FileManagerOpenErrorCodeSchema>

export const FileManagerOpenResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), effectiveMode: FileManagerOpenModeSchema }),
  z.object({ ok: z.literal(false), code: FileManagerOpenErrorCodeSchema })
])
export type FileManagerOpenResult = z.infer<typeof FileManagerOpenResultSchema>

export const LOCAL_HTML_FILE_EXT_RE = /\.html?$/i

export function isLocalHtmlFilePath(path: string): boolean {
  return LOCAL_HTML_FILE_EXT_RE.test(path)
}

const previewExtensions: Record<FileArtifactPreviewKind, RegExp> = {
  markdown: /\.(?:md|markdown|mdown)$/i,
  html: LOCAL_HTML_FILE_EXT_RE,
  svg: /\.svg$/i,
  mermaid: /\.(?:mmd|mermaid)$/i,
  csv: /\.csv$/i,
  tsv: /\.tsv$/i,
  json: /\.json$/i,
  yaml: /\.ya?ml$/i
}

export function isSvgFilePath(path: string): boolean {
  return previewExtensions.svg.test(path)
}

export function resolveFilePreviewKind(path: string): FileArtifactPreviewKind | null {
  return (
    FileArtifactPreviewKindSchema.options.find((kind) => previewExtensions[kind].test(path)) ?? null
  )
}

export const LocalHtmlBrowserOpenRequestSchema = z.object({
  path: z.string().min(1),
  search: z.string().max(4096).optional(),
  hash: z.string().max(4096).optional()
})
export type LocalHtmlBrowserOpenRequest = z.infer<typeof LocalHtmlBrowserOpenRequestSchema>

export const LocalHtmlBrowserOpenErrorCodeSchema = z.enum([
  'invalid_path',
  'not_found',
  'permission_denied',
  'not_html_file',
  'open_failed'
])
export type LocalHtmlBrowserOpenErrorCode = z.infer<typeof LocalHtmlBrowserOpenErrorCodeSchema>

export const LocalHtmlBrowserOpenResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), code: LocalHtmlBrowserOpenErrorCodeSchema })
])
export type LocalHtmlBrowserOpenResult = z.infer<typeof LocalHtmlBrowserOpenResultSchema>

export function displayWorkspacePath(path: string, singleMount?: string) {
  const relative =
    singleMount && path.startsWith(`${singleMount}/`) ? path.slice(singleMount.length + 1) : path
  return `./${relative}`
}
