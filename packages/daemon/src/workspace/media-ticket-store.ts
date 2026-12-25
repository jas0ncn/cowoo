import { randomBytes } from 'node:crypto'
import { extname } from 'node:path'
import type { MediaTicketResponse } from '@cowoo/shared'
import {
  openWorkspaceRegularFile,
  parseMediaRange,
  streamRegularFileRange
} from './file-range-stream.js'
import {
  maxVideoPreviewBytes,
  resolveWorkspaceFileCanonicalPath,
  videoTypes,
  type FileWorkspace
} from './workspace-file-browser.js'

export { openWorkspaceRegularFile, parseMediaRange }

interface MediaTicket {
  workspace: FileWorkspace
  path: string
  mimeType: string
  expiresAt: number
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
    return streamRegularFileRange({
      handle: opened.handle,
      size: opened.info.size,
      maxBytes: maxVideoPreviewBytes,
      mimeType: ticket.mimeType,
      request
    })
  }
}
