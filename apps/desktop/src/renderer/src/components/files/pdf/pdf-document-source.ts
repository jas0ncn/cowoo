import type { DaemonRuntimeInfo } from '@cowoo/shared'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import type { PdfPageBaseSize } from './pdf-layout'

export type PdfSource =
  | {
      readonly kind: 'workspace'
      readonly projectId: string
      readonly threadId: string | null
      readonly path: string
    }
  | {
      readonly kind: 'attachment'
      readonly threadId: string
      readonly attachmentId: string
    }
  | {
      readonly kind: 'blob'
      readonly blob: Blob
      readonly localId: string
    }

export type PdfLoadStatus = 'loading' | 'ready' | 'password' | 'corrupt' | 'missing' | 'oversized'

export interface PdfOutlineNode {
  readonly title: string
  readonly dest: string | unknown[] | null
  readonly items: readonly PdfOutlineNode[]
}

export function pdfSourceKey(source: PdfSource): string {
  if (source.kind === 'blob') return `blob:${source.localId}:${source.blob.size}`
  if (source.kind === 'attachment') return `att:${source.threadId}:${source.attachmentId}`
  return `ws:${source.projectId}:${source.threadId ?? ''}:${source.path}`
}

export function buildRequestForPdfSource(
  source: PdfSource,
  daemon: DaemonRuntimeInfo | null
): { url: string; httpHeaders: Record<string, string> } | null {
  if (source.kind === 'blob' || !daemon) return null
  const httpHeaders = { Authorization: `Bearer ${daemon.token}` }
  if (source.kind === 'attachment') {
    return {
      url: `http://${daemon.host}:${daemon.port}/api/threads/${encodeURIComponent(source.threadId)}/attachments/${encodeURIComponent(source.attachmentId)}`,
      httpHeaders
    }
  }
  const params = new URLSearchParams({ path: source.path })
  if (source.threadId) params.set('threadId', source.threadId)
  return {
    url: `http://${daemon.host}:${daemon.port}/api/projects/${encodeURIComponent(source.projectId)}/files/pdf?${params}`,
    httpHeaders
  }
}

export function classifyPdfLoadError(
  error: unknown
): 'password' | 'missing' | 'oversized' | 'corrupt' {
  if (error && typeof error === 'object') {
    const name = 'name' in error ? String(error.name) : ''
    const status = 'status' in error ? Number(error.status) : 0
    if (name === 'PasswordException') return 'password'
    if (status === 404) return 'missing'
    if (status === 413) return 'oversized'
  }
  return 'corrupt'
}

export async function readPdfPageBaseSizes(doc: PDFDocumentProxy): Promise<PdfPageBaseSize[]> {
  const sizes: PdfPageBaseSize[] = []
  const first = await doc.getPage(1)
  const firstVp = first.getViewport({ scale: 1 })
  sizes.push({ width: firstVp.width, height: firstVp.height })
  const eagerLimit = Math.min(doc.numPages, 40)
  for (let i = 2; i <= eagerLimit; i += 1) {
    const page = await doc.getPage(i)
    const vp = page.getViewport({ scale: 1 })
    sizes.push({ width: vp.width, height: vp.height })
  }
  for (let i = eagerLimit + 1; i <= doc.numPages; i += 1) {
    sizes.push({ width: firstVp.width, height: firstVp.height })
  }
  return sizes
}
