import type { Agent, DiscussionMessage, ThreadDiscussion } from '@cowoo/shared'
import { Quote } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import {
  SelectionActionButton,
  positionSelectionPanel
} from '@/components/ui/SelectionActionButton'
import { setComposerQuote } from '@/state/composer-quotes'
import { buildDiscussionQuote } from './discussion-quote-builder'

function source(node: Node) {
  return (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>(
    '[data-discussion-quote-msg]'
  )
}
function selectionIn(root: HTMLElement | null) {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return
  const range = selection.getRangeAt(0)
  const first = source(range.startContainer)
  const text = selection.toString()
  if (!first || !root?.contains(first) || first !== source(range.endContainer) || !text.trim())
    return
  return { id: first.dataset.discussionQuoteMsg, text, range: range.cloneRange() }
}
export function DiscussionSelectionQuoteButton({
  root,
  discussion,
  messages,
  agents,
  draftKey
}: {
  root: RefObject<HTMLDivElement | null>
  discussion: ThreadDiscussion
  messages: readonly DiscussionMessage[]
  agents: readonly Agent[]
  draftKey: string
}) {
  const { t } = useTranslation()
  const panel = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState<ReturnType<typeof selectionIn>>()
  useEffect(() => {
    const refresh = () => setSelected(selectionIn(root.current))
    document.addEventListener('selectionchange', refresh)
    return () => document.removeEventListener('selectionchange', refresh)
  }, [root])
  useLayoutEffect(() => {
    const viewport = root.current
    if (selected && viewport?.parentElement && panel.current)
      return positionSelectionPanel(viewport.parentElement, viewport, panel.current, selected.range)
  }, [root, selected])
  const message = selected && messages.find((m) => m.id === selected.id)
  if (!selected || !message) return null
  return (
    <div ref={panel} className="absolute z-10 flex">
      <SelectionActionButton
        icon={Quote}
        label={t('discussion.quoteSelection')}
        onClick={() => {
          setComposerQuote(
            draftKey,
            buildDiscussionQuote(discussion, message, agents, selected.text)
          )
          window.getSelection()?.removeAllRanges()
          setSelected(undefined)
        }}
      />
    </div>
  )
}
