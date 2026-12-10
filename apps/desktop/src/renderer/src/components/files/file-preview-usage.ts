import { isLocalHtmlFilePath, usageDuration, type FileBrowserPreview } from '@cowoo/shared'

export const markdownPath = /\.(?:md|markdown|mdown)$/i

export function recordFilePreview(
  hasLine: boolean,
  result: { data: FileBrowserPreview } | { error: string },
  elapsedMs: number
) {
  const common = {
    name: 'file_preview_finished',
    has_line: hasLine,
    load_time: usageDuration(elapsedMs)
  } as const
  if ('error' in result) {
    window.cowooDesktop?.recordUsage({
      ...common,
      file_type: 'unknown',
      outcome: 'failure',
      failure_kind: result.error.includes('Daemon 404') ? 'not_found' : 'request_failed'
    })
    return
  }
  const file = result.data
  const fileType =
    'kind' in file
      ? file.kind
      : markdownPath.test(file.path)
        ? 'markdown'
        : isLocalHtmlFilePath(file.path)
          ? 'html'
          : 'text'
  window.cowooDesktop?.recordUsage({
    ...common,
    file_type: fileType,
    outcome: fileType === 'unsupported' ? 'failure' : 'success'
  })
}
