import { constants } from 'node:fs'
import { open, realpath, stat, type FileHandle } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { workspacePath, type FileWorkspace } from './workspace-file-paths.js'

export async function openCanonicalRegularFile(canonicalPath: string) {
  if ((await realpath(canonicalPath)) !== canonicalPath) {
    throw new Error('File path changed')
  }
  const handle = await open(
    canonicalPath,
    constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW
  )
  try {
    const info = await handle.stat()
    const current = await stat(canonicalPath)
    if (
      !info.isFile() ||
      info.ino !== current.ino ||
      info.dev !== current.dev ||
      (await realpath(canonicalPath)) !== canonicalPath
    ) {
      throw new Error('File unavailable')
    }
    return { handle, info }
  } catch (error) {
    await handle.close()
    throw error
  }
}

export async function openWorkspaceRegularFile(workspace: FileWorkspace, path: string) {
  if ((await realpath(path)) !== path || !(await workspacePath(workspace, path))) {
    throw new Error('File outside workspace')
  }
  return openCanonicalRegularFile(path)
}

export function parseMediaRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header)
  if (!match || (!match[1] && !match[2]) || size < 1) return null
  const [first, last] = match.slice(1)
  const start = first ? Number(first) : Math.max(0, size - Number(last))
  const end = first && last ? Math.min(size - 1, Number(last)) : size - 1
  if (!(start <= end && start < size)) return null
  return { start, end }
}

export async function streamRegularFileRange({
  handle,
  size,
  maxBytes,
  mimeType,
  request,
  extraHeaders
}: {
  readonly handle: FileHandle
  readonly size: number
  readonly maxBytes: number
  readonly mimeType: string
  readonly request: Request
  readonly extraHeaders?: Record<string, string>
}): Promise<Response> {
  const headers = new Headers({
    'Content-Type': mimeType,
    'Accept-Ranges': 'bytes',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'private, no-store',
    ...extraHeaders
  })
  if (size > maxBytes) {
    await handle.close()
    return new Response(null, { status: 413, headers })
  }
  const rangeHeader = request.headers.get('range')
  const range = rangeHeader === null ? undefined : parseMediaRange(rangeHeader, size)
  if (range === null) {
    await handle.close()
    headers.set('Content-Range', `bytes */${size}`)
    return new Response(null, { status: 416, headers })
  }
  if (range) {
    headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
  }
  headers.set('Content-Length', String(range ? range.end - range.start + 1 : size))
  const status = range ? 206 : 200
  if (request.method === 'HEAD') {
    await handle.close()
    return new Response(null, { status, headers })
  }
  const stream = handle.createReadStream(range)
  stream.once('error', () => {
    void handle.close().catch(() => {})
  })
  return new Response(Readable.toWeb(stream) as ReadableStream, { status, headers })
}
