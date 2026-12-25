import type { DaemonRuntimeInfo } from '@cowoo/shared'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { useCallback, useEffect, useRef, useState } from 'react'
import { getPdfTabPassword, setPdfTabPassword } from '../file-tab-view-state'
import {
  buildRequestForPdfSource,
  classifyPdfLoadError,
  pdfSourceKey,
  readPdfPageBaseSizes,
  type PdfLoadStatus,
  type PdfOutlineNode,
  type PdfSource
} from './pdf-document-source'
import type { PdfPageBaseSize } from './pdf-layout'
import {
  createHardenedPdfLoadingTask,
  markPdfDocDestroyed,
  type HardenedPdfLoadHandle
} from './pdfjs-runtime'

export type { PdfLoadStatus, PdfOutlineNode, PdfSource }

export interface PdfDocumentState {
  readonly status: PdfLoadStatus
  readonly doc: PDFDocumentProxy | null
  readonly numPages: number
  readonly pageSizes: readonly PdfPageBaseSize[]
  readonly outline: readonly PdfOutlineNode[]
  readonly passwordError: boolean
  readonly reloading: boolean
  readonly docVersion: number
  submitPassword(password: string): void
  retry(): void
}

const RELOAD_RETRY_BACKOFF_MS = [300, 700, 1500] as const

export function usePdfDocument({
  tabId,
  source,
  daemon,
  reloadToken,
  onReloaded
}: {
  readonly tabId: string
  readonly source: PdfSource
  readonly daemon: DaemonRuntimeInfo | null
  readonly reloadToken: number
  readonly onReloaded?: (numPages: number) => void
}): PdfDocumentState {
  const [status, setStatus] = useState<PdfLoadStatus>('loading')
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [pageSizes, setPageSizes] = useState<readonly PdfPageBaseSize[]>([])
  const [outline, setOutline] = useState<readonly PdfOutlineNode[]>([])
  const [passwordError, setPasswordError] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [docVersion, setDocVersion] = useState(0)
  const [attemptNonce, setAttemptNonce] = useState(0)

  const activeHandleRef = useRef<HardenedPdfLoadHandle | null>(null)
  const activeDocRef = useRef<PDFDocumentProxy | null>(null)
  const passwordRef = useRef<string | undefined>(getPdfTabPassword(tabId))
  const onReloadedRef = useRef(onReloaded)
  onReloadedRef.current = onReloaded

  const sourceKey = pdfSourceKey(source)

  const submitPassword = useCallback((nextPassword: string) => {
    passwordRef.current = nextPassword
    setPasswordError(false)
    setAttemptNonce((n) => n + 1)
  }, [])

  const retry = useCallback(() => {
    setPasswordError(false)
    setAttemptNonce((n) => n + 1)
  }, [])

  useEffect(() => {
    passwordRef.current = getPdfTabPassword(tabId)
  }, [tabId])

  useEffect(() => {
    if (source.kind !== 'blob' && !daemon) return
    let cancelled = false
    const isLiveReload = activeDocRef.current !== null && reloadToken > 0
    if (isLiveReload) setReloading(true)
    else setStatus('loading')

    const runLoad = async (retryIndex: number): Promise<void> => {
      let handle: HardenedPdfLoadHandle | null = null
      try {
        const password = passwordRef.current
        if (source.kind === 'blob') {
          const data = new Uint8Array(await source.blob.arrayBuffer())
          if (cancelled) return
          handle = await createHardenedPdfLoadingTask({ data, password })
        } else {
          const req = buildRequestForPdfSource(source, daemon)
          if (!req) return
          handle = await createHardenedPdfLoadingTask({ ...req, password })
        }
        if (cancelled) {
          await handle.dispose()
          return
        }
        const loadedDoc = await handle.loadingTask.promise
        if (cancelled) {
          markPdfDocDestroyed(loadedDoc)
          await loadedDoc.cleanup(false).catch(() => undefined)
          await handle.dispose()
          return
        }
        const [sizes, rawOutline] = await Promise.all([
          readPdfPageBaseSizes(loadedDoc),
          loadedDoc.getOutline().catch(() => null)
        ])
        if (cancelled) {
          markPdfDocDestroyed(loadedDoc)
          await loadedDoc.cleanup(false).catch(() => undefined)
          await handle.dispose()
          return
        }
        if (passwordRef.current !== undefined) setPdfTabPassword(tabId, passwordRef.current)
        const prevDoc = activeDocRef.current
        const prevHandle = activeHandleRef.current
        activeDocRef.current = loadedDoc
        activeHandleRef.current = handle
        setDoc(loadedDoc)
        setPageSizes(sizes)
        setOutline((rawOutline as PdfOutlineNode[] | null) ?? [])
        setPasswordError(false)
        setStatus('ready')
        setReloading(false)
        setDocVersion((v) => v + 1)
        if (isLiveReload) onReloadedRef.current?.(loadedDoc.numPages)
        if (prevDoc) {
          markPdfDocDestroyed(prevDoc)
          void prevDoc.cleanup(false).catch(() => undefined)
        }
        if (prevHandle) void prevHandle.dispose().catch(() => undefined)
      } catch (error) {
        if (handle) void handle.dispose().catch(() => undefined)
        if (cancelled) return
        const kind = classifyPdfLoadError(error)
        if (kind === 'password') {
          const wrongPassword =
            error instanceof Error &&
            'code' in error &&
            Number((error as { code?: unknown }).code) === 2
          setPasswordError(wrongPassword || passwordRef.current !== undefined)
          setStatus('password')
          setReloading(false)
          return
        }
        if (isLiveReload && kind === 'corrupt' && retryIndex < RELOAD_RETRY_BACKOFF_MS.length) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, RELOAD_RETRY_BACKOFF_MS[retryIndex]!)
            if (cancelled) {
              clearTimeout(timer)
              resolve()
            }
          })
          if (!cancelled) await runLoad(retryIndex + 1)
          return
        }
        setReloading(false)
        if (!isLiveReload || kind === 'missing' || kind === 'oversized') setStatus(kind)
      }
    }

    void runLoad(0)
    return () => {
      cancelled = true
    }
  }, [sourceKey, daemon, reloadToken, attemptNonce, tabId])

  useEffect(() => {
    return () => {
      const prevDoc = activeDocRef.current
      const prevHandle = activeHandleRef.current
      activeDocRef.current = null
      activeHandleRef.current = null
      if (prevDoc) {
        markPdfDocDestroyed(prevDoc)
        void prevDoc.cleanup(false).catch(() => undefined)
      }
      if (prevHandle) void prevHandle.dispose().catch(() => undefined)
      setDoc(null)
    }
  }, [sourceKey])

  return {
    status,
    doc,
    numPages: doc?.numPages ?? 0,
    pageSizes,
    outline,
    passwordError,
    reloading,
    docVersion,
    submitPassword,
    retry
  }
}
