import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { open, realpath, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { Readable } from 'node:stream'
import type { MediaTicketResponse } from '@cowoo/shared'
import {
  maxVideoPreviewBytes,
  resolveWorkspaceFileCanonicalPath,
  videoTypes,
  workspacePath,
  type FileWorkspace
} from './workspace-file-browser.js'

interface MediaTicket {
  workspace: FileWorkspace
  path: string
  mimeType: string
  expiresAt: number
}

export async function openWorkspaceRegularFile(workspace: FileWorkspace, path: string) {
  if ((await realpath(path)) !== path || !(await workspacePath(workspace, path))) {
    throw new Error('File outside workspace')
  }
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const info = await handle.stat()
    const current = await stat(path)
    if (
      !info.isFile() ||
      info.ino !== current.ino ||
      info.dev !== current.dev ||
      (await realpath(path)) !== path
    )
      throw new Error('File unavailable')
    return { handle, info }
  } catch (error) {
    await handle.close()
    throw error
  }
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

export class MediaTicketStore {
  private readonly tickets = new Map<string, MediaTicket>()

  async mint(workspace: FileWorkspace, input: string): Promise<MediaTicketResponse> {
    const path = await resolveWorkspaceFileCanonicalPath(workspace, input)
    const mimeType = videoTypes[extname(path).toLowerCase()]
    if (!mimeType) throw new Error('Unsupported video')
    const { handle, info } = await openWorkspaceRegularFile(workspace, path)
    await handle.close()
    if (info.size > maxVideoPreviewBytes) throw new Error('Video exceeds preview limit')
    const ticket = randomBytes(32).toString('hex')
    const expiresAt = Date.now() + 30 * 60_000
    if (this.tickets.size >= 256) this.tickets.delete(this.tickets.keys().next().value!)
    this.tickets.set(ticket, { workspace, path, mimeType, expiresAt })
    return { url: '/api/media/' + ticket, mimeType, sizeBytes: info.size, expiresAt }
  }

  async serve(key: string, request: Request): Promise<Response> {
    const ticket = this.tickets.get(key)
    if (!ticket || ticket.expiresAt <= Date.now()) {
      this.tickets.delete(key)
      return new Response(null, { status: 401 })
    }
    this.tickets.delete(key)
    this.tickets.set(key, ticket)
    const opened = await openWorkspaceRegularFile(ticket.workspace, ticket.path).catch(() => null)
    if (!opened) return new Response(null, { status: 404 })
    const {
      handle,
      info: { size }
    } = opened
    const headers = new Headers({
      'Content-Type': ticket.mimeType,
      'Accept-Ranges': 'bytes',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'private, no-store'
    })
    const header = request.headers.get('range')
    const range = header === null ? undefined : parseMediaRange(header, size)
    if (size > maxVideoPreviewBytes || range === null) {
      await handle.close()
      headers.set('Content-Range', `bytes */${size}`)
      return new Response(null, { status: 416, headers })
    }
    if (range) headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
    headers.set('Content-Length', String(range ? range.end - range.start + 1 : size))
    const status = range ? 206 : 200
    if (request.method === 'HEAD') {
      await handle.close()
      return new Response(null, { status, headers })
    }
    const stream = handle.createReadStream(range)
    return new Response(Readable.toWeb(stream), { status, headers })
  }
}
