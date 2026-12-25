export type ArtifactSurface = 'checker' | 'light' | 'dark'
export type ArtifactSurfaceChoice = ArtifactSurface | 'auto'

export interface ArtifactViewportState {
  zoom: number
  tx: number
  ty: number
  surface: ArtifactSurfaceChoice
}

export type PdfZoomMode = 'fit-width' | 'fit-page' | 'custom'
export type PdfRotation = 0 | 90 | 180 | 270
export type PdfSidebarMode = 'none' | 'outline' | 'thumbnails'

export interface PdfViewState {
  page: number
  scrollOffsetRatio: number
  zoomMode: PdfZoomMode
  scale: number
  rotation: PdfRotation
  sidebarMode: PdfSidebarMode
}

export interface FileTabViewState {
  path: string
  preview: boolean
  lineRequest: number | undefined
  viewport?: ArtifactViewportState
  pdf?: PdfViewState
}

const MAX_SESSION_ENTRIES = 64
const sessionViewStates = new Map<string, FileTabViewState>()
const sessionPdfPasswords = new Map<string, string>()

export function getFileTabViewState(tabId: string): FileTabViewState | undefined {
  const existing = sessionViewStates.get(tabId)
  if (!existing) return undefined
  // Refresh LRU order.
  sessionViewStates.delete(tabId)
  sessionViewStates.set(tabId, existing)
  return existing
}

export function setFileTabViewState(tabId: string, state: FileTabViewState): void {
  sessionViewStates.delete(tabId)
  sessionViewStates.set(tabId, state)
  while (sessionViewStates.size > MAX_SESSION_ENTRIES) {
    const oldest = sessionViewStates.keys().next().value
    if (oldest === undefined) break
    sessionViewStates.delete(oldest)
    sessionPdfPasswords.delete(oldest)
  }
}

export function getPdfTabPassword(tabId: string): string | undefined {
  return sessionPdfPasswords.get(tabId)
}

export function setPdfTabPassword(tabId: string, password: string): void {
  sessionPdfPasswords.set(tabId, password)
}

export function deleteFileTabViewState(tabId: string): void {
  sessionViewStates.delete(tabId)
  sessionPdfPasswords.delete(tabId)
}

export function clearAllFileTabViewStates(): void {
  sessionViewStates.clear()
  sessionPdfPasswords.clear()
}
