import type { PageViewport, PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { useEffect, useState } from 'react'
import { useBrowserStore } from '@/state/browser-store'
import { isPdfDocDestroyed } from './pdfjs-runtime'

interface SafePdfLink {
  readonly id: string
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
  readonly url?: string
  readonly dest?: string | unknown[]
}

function parseSafeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href
    }
    return null
  } catch {
    return null
  }
}

async function resolveDestPage(
  doc: PDFDocumentProxy,
  dest: string | unknown[]
): Promise<number | null> {
  try {
    const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest
    if (!Array.isArray(explicit) || !explicit[0]) return null
    const ref = explicit[0]
    if (typeof ref === 'number') return ref + 1
    const index = await doc.getPageIndex(ref as { num: number; gen: number })
    return index + 1
  } catch {
    return null
  }
}

export function PdfLinkLayer({
  doc,
  page,
  viewport,
  onNavigatePage
}: {
  readonly doc: PDFDocumentProxy
  readonly page: PDFPageProxy | null
  readonly viewport: PageViewport | null
  onNavigatePage(page: number): void
}) {
  const [links, setLinks] = useState<readonly SafePdfLink[]>([])

  useEffect(() => {
    if (!page || !viewport || isPdfDocDestroyed(doc)) {
      setLinks([])
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const annotations = await page.getAnnotations({ intent: 'display' })
        if (cancelled) return
        const next: SafePdfLink[] = []
        for (let i = 0; i < annotations.length; i += 1) {
          const ann = annotations[i] as {
            subtype?: string
            rect?: [number, number, number, number]
            url?: unknown
            unsafeUrl?: unknown
            dest?: string | unknown[]
            id?: string
          }
          if (ann.subtype !== 'Link' || !Array.isArray(ann.rect) || ann.rect.length !== 4) continue
          const [x1, y1] = viewport.convertToViewportPoint(ann.rect[0], ann.rect[1]) as [
            number,
            number
          ]
          const [x2, y2] = viewport.convertToViewportPoint(ann.rect[2], ann.rect[3]) as [
            number,
            number
          ]
          const left = Math.min(x1, x2)
          const top = Math.min(y1, y2)
          const width = Math.abs(x2 - x1)
          const height = Math.abs(y2 - y1)
          if (width < 1 || height < 1) continue

          const safeUrl = parseSafeHttpUrl(ann.url ?? ann.unsafeUrl)
          if (safeUrl) {
            next.push({ id: ann.id ?? `link-${i}`, left, top, width, height, url: safeUrl })
          } else if (ann.dest) {
            next.push({ id: ann.id ?? `dest-${i}`, left, top, width, height, dest: ann.dest })
          }
        }
        setLinks(next)
      } catch {
        if (!cancelled) setLinks([])
      }
    })()
    return () => {
      cancelled = true
    }
  }, [doc, page, viewport])

  if (links.length === 0) return null

  return (
    <div className="pdf-link-layer">
      {links.map((link) => (
        <a
          key={link.id}
          href={link.url ?? '#'}
          title={link.url}
          className="pdf-link-anchor"
          style={{
            left: `${link.left}px`,
            top: `${link.top}px`,
            width: `${link.width}px`,
            height: `${link.height}px`
          }}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            if (link.url) {
              useBrowserStore.getState().openUrl(link.url, event.shiftKey)
            } else if (link.dest) {
              void resolveDestPage(doc, link.dest).then((targetPage) => {
                if (targetPage !== null) onNavigatePage(targetPage)
              })
            }
          }}
        />
      ))}
    </div>
  )
}
