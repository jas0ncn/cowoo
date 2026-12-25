import type { PDFDocumentProxy } from 'pdfjs-dist'
import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import type { PdfOutlineNode } from './use-pdf-document'

async function resolveOutlinePage(
  doc: PDFDocumentProxy,
  dest: string | unknown[] | null
): Promise<number | null> {
  if (!dest) return null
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

function OutlineBranch({
  nodes,
  depth,
  doc,
  onSelectPage
}: {
  readonly nodes: readonly PdfOutlineNode[]
  readonly depth: number
  readonly doc: PDFDocumentProxy
  onSelectPage(page: number): void
}) {
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({})

  return (
    <ul className="space-y-0.5">
      {nodes.map((node, idx) => {
        const hasChildren = Array.isArray(node.items) && node.items.length > 0
        const isCollapsed = Boolean(collapsed[idx])
        return (
          <li key={`${depth}-${idx}-${node.title}`}>
            <div
              className="flex items-center rounded-md hover:bg-accent"
              style={{ paddingLeft: `${depth * 12 + 4}px` }}
            >
              {hasChildren ? (
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  className="inline-flex size-5 shrink-0 items-center justify-center text-muted-foreground"
                  onClick={() => setCollapsed((prev) => ({ ...prev, [idx]: !prev[idx] }))}
                >
                  <ChevronRight
                    className={cn('size-3 transition-transform', !isCollapsed && 'rotate-90')}
                  />
                </button>
              ) : (
                <span className="inline-block w-5 shrink-0" />
              )}
              <button
                type="button"
                title={node.title}
                className="min-w-0 flex-1 truncate py-1 pr-2 text-left text-xs text-foreground"
                onClick={() => {
                  void resolveOutlinePage(doc, node.dest).then((targetPage) => {
                    if (targetPage !== null) onSelectPage(targetPage)
                  })
                }}
              >
                {node.title}
              </button>
            </div>
            {hasChildren && !isCollapsed && (
              <OutlineBranch
                nodes={node.items}
                depth={depth + 1}
                doc={doc}
                onSelectPage={onSelectPage}
              />
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function PdfOutlineTree({
  doc,
  outline,
  onSelectPage,
  onSwitchToThumbnails
}: {
  readonly doc: PDFDocumentProxy
  readonly outline: readonly PdfOutlineNode[]
  onSelectPage(page: number): void
  onSwitchToThumbnails(): void
}) {
  const { t } = useTranslation()

  if (outline.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center">
        <p className="text-xs text-muted-foreground">
          {t('pdfPreview.noOutline', 'This document has no outline.')}
        </p>
        <Button type="button" variant="outline" size="xs" onClick={onSwitchToThumbnails}>
          {t('pdfPreview.switchToThumbnails', 'View thumbnails')}
        </Button>
      </div>
    )
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
      <OutlineBranch nodes={outline} depth={0} doc={doc} onSelectPage={onSelectPage} />
    </div>
  )
}
