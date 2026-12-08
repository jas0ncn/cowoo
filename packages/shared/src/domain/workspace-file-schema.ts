import { z } from 'zod'

export const WorkspaceFileEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
  directory: z.boolean()
})
export const WorkspaceDirectorySchema = z.object({ entries: z.array(WorkspaceFileEntrySchema) })
export const FileLocationSchema = z.object({
  path: z.string(),
  workspacePath: z.string().nullable()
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
export const FileBrowserPreviewSchema = z.union([
  FilePreviewSchema,
  FileLocationSchema.extend({ kind: z.enum(['image', 'unsupported']) })
])
export const WorkspaceFileWatchInputSchema = z.object({ path: z.string().min(1) })
export const WorkspaceFileWatchResponseSchema = z.object({ watchId: z.string().nullable() })
export type WorkspaceFileWatchInput = z.infer<typeof WorkspaceFileWatchInputSchema>
export type WorkspaceFileWatchResponse = z.infer<typeof WorkspaceFileWatchResponseSchema>
export type FileBrowserPreview = z.infer<typeof FileBrowserPreviewSchema>
export type FileLocation = z.infer<typeof FileLocationSchema>
export type FilePreview = z.infer<typeof FilePreviewSchema>

export function displayWorkspacePath(path: string, singleMount?: string) {
  const relative =
    singleMount && path.startsWith(`${singleMount}/`) ? path.slice(singleMount.length + 1) : path
  return `./${relative}`
}
