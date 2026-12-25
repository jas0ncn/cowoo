import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFWorker } from 'pdfjs-dist'
import PdfWorkerCtor from './pdfjs-worker-entry?worker&inline'

export type PdfJsModule = typeof import('pdfjs-dist')
type PdfDocumentInitParams = Exclude<
  Parameters<PdfJsModule['getDocument']>[0],
  string | URL | Uint8Array | ArrayBuffer | undefined
>

const destroyedPdfDocs = new WeakSet<PDFDocumentProxy>()

export function markPdfDocDestroyed(doc: PDFDocumentProxy | null | undefined): void {
  if (doc) destroyedPdfDocs.add(doc)
}

export function isPdfDocDestroyed(doc: PDFDocumentProxy | null | undefined): boolean {
  if (!doc) return true
  return destroyedPdfDocs.has(doc)
}

let pdfjsPromise: Promise<PdfJsModule> | null = null

export function loadPdfJs(): Promise<PdfJsModule> {
  pdfjsPromise ??= import('pdfjs-dist')
  return pdfjsPromise
}

export function resolvePdfJsAssetBaseUrl(): string {
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return 'cowoo-asset://pdfjs/'
  }
  return new URL('./pdfjs/', window.location.href).href
}

export interface HardenedPdfLoadInput {
  readonly url?: string
  readonly httpHeaders?: Record<string, string>
  readonly data?: Uint8Array
  readonly password?: string
}

export interface HardenedPdfLoadHandle {
  readonly pdfjs: PdfJsModule
  readonly worker: PDFWorker
  readonly loadingTask: PDFDocumentLoadingTask
  dispose(): Promise<void>
}

export async function createHardenedPdfLoadingTask(
  input: HardenedPdfLoadInput
): Promise<HardenedPdfLoadHandle> {
  const pdfjs = await loadPdfJs()
  const assetBase = resolvePdfJsAssetBaseUrl()
  const worker = pdfjs.PDFWorker.create({ port: new PdfWorkerCtor() })

  const params: PdfDocumentInitParams & {
    isEvalSupported?: boolean
    enableScripting?: boolean
  } = {
    worker,
    cMapUrl: `${assetBase}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assetBase}standard_fonts/`,
    wasmUrl: `${assetBase}wasm/`,
    useWorkerFetch: true,
    useWasm: true,
    isEvalSupported: false,
    enableScripting: false,
    enableXfa: false,
    disableWorkerRendering: true,
    disableAutoFetch: true,
    disableStream: false,
    rangeChunkSize: 65536,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
    ...(input.url ? { url: input.url } : {}),
    ...(input.httpHeaders ? { httpHeaders: input.httpHeaders } : {}),
    ...(input.data ? { data: input.data } : {}),
    ...(input.password !== undefined ? { password: input.password } : {})
  }

  const loadingTask = pdfjs.getDocument(params)
  let disposed = false

  return {
    pdfjs,
    worker,
    loadingTask,
    async dispose() {
      if (disposed) return
      disposed = true
      await Promise.resolve(loadingTask.destroy()).catch(() => undefined)
      await Promise.resolve(worker.destroy()).catch(() => undefined)
    }
  }
}
