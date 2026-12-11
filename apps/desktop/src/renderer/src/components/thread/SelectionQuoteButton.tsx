import type { MessageQuote } from '@cowoo/shared'
import { Quote } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import {
  positionSelectionPanel,
  SelectionActionButton
} from '@/components/ui/SelectionActionButton'
import { setComposerQuote } from '@/state/composer-quotes'

function sourceElement(node: Node) {
  return (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>(
    '[data-quote-source]'
  )
}

function selectedQuote(root: HTMLElement, selection: Selection) {
  if (!selection.rangeCount || selection.isCollapsed) return
  const range = selection.getRangeAt(0)
  const first = sourceElement(range.startContainer)
  const last = sourceElement(range.endContainer)
  const row = first?.closest('[data-timeline-row]')
  if (!first || !last || !row?.contains(last) || !root.contains(row)) return
  const parts: MessageQuote['parts'] = []
  for (const body of row.querySelectorAll<HTMLElement>('[data-quote-source]')) {
    if (!range.intersectsNode(body)) continue
    const part = document.createRange()
    part.selectNodeContents(body)
    if (body === first) part.setStart(range.startContainer, range.startOffset)
    if (body === last) part.setEnd(range.endContainer, range.endOffset)
    const prefix = document.createRange()
    prefix.selectNodeContents(body)
    prefix.setEnd(part.startContainer, part.startOffset)
    const text = first === last ? selection.toString() : part.toString()
    if (text.trim())
      parts.push({ messageId: body.dataset.quoteSource!, text, offset: prefix.toString().length })
  }
  if (!parts.length) return
  const quote: MessageQuote = { scope: 'selection', sourceMessageId: parts[0]!.messageId, parts }
  return { quote, range: range.cloneRange() }
}

export function SelectionQuoteButton({
  root,
  draftKey
}: {
  root: RefObject<HTMLDivElement | null>
  draftKey: string
}) {
  const { t } = useTranslation()
  const panel = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<ReturnType<typeof selectedQuote>>()
  useEffect(() => {
    function refresh() {
      const selection = window.getSelection()
      setSelected(selection && root.current ? selectedQuote(root.current, selection) : undefined)
    }
    refresh()
    document.addEventListener('selectionchange', refresh)
    return () => document.removeEventListener('selectionchange', refresh)
  }, [root])
  useLayoutEffect(() => {
    const viewport = root.current
    const host = viewport?.parentElement
    if (selected && viewport && host && panel.current) {
      return positionSelectionPanel(host, viewport, panel.current, selected.range)
    }
  }, [root, selected])
  if (!selected) return null
  return (
    <div ref={panel} className="absolute z-10 flex">
      <SelectionActionButton
        icon={Quote}
        label={t('workspace.quoteSelection')}
        onClick={() => {
          setComposerQuote(draftKey, selected.quote)
          window.getSelection()?.removeAllRanges()
          setSelected(undefined)
        }}
      />
    </div>
  )
}
