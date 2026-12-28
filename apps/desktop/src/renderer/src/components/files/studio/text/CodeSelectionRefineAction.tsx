import { EditorView } from '@codemirror/view'
import {
  displayWorkspacePath,
  type ArtifactSelectionRef,
  type TextRangeSelection
} from '@cowoo/shared'
import { useEffect, useState, type RefObject } from 'react'
import { setLinkedLine } from '../../code-editor-theme'
import { StudioInlineAskCard } from '../StudioInlineAskCard'
import { StudioSelectionFloatingBar } from '../StudioSelectionFloatingBar'
import { dispatchStudioSelection } from '../studio-dispatch'
import { extractTextContextAnchors } from './text-context-anchor'
import { highlightCodeSelectionLines, type CodeLineSelection } from './use-code-line-selection'

export function applyCodeJumpSelection(
  view: EditorView,
  line: number | undefined,
  focusSelection: ArtifactSelectionRef | undefined
): (() => void) | undefined {
  if (focusSelection?.kind === 'text-range') {
    const start = Math.max(1, Math.min(focusSelection.startLine, view.state.doc.lines))
    const end = Math.max(start, Math.min(focusSelection.endLine, view.state.doc.lines))
    const from = view.state.doc.line(start).from
    const to = view.state.doc.line(end).to
    const lineStarts: number[] = []
    for (let ln = start; ln <= end; ln += 1) lineStarts.push(view.state.doc.line(ln).from)
    view.focus()
    view.dispatch({
      selection: { anchor: from, head: to },
      effects: [EditorView.scrollIntoView(from, { y: 'center' }), setLinkedLine.of(lineStarts)]
    })
    const timeout = window.setTimeout(
      () => view.dispatch({ effects: setLinkedLine.of(null) }),
      4000
    )
    return () => window.clearTimeout(timeout)
  }
  if (line == null) return undefined
  const position = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines))).from
  view.dispatch({
    selection: { anchor: position },
    effects: [EditorView.scrollIntoView(position, { y: 'center' }), setLinkedLine.of(position)]
  })
  const timeout = window.setTimeout(() => view.dispatch({ effects: setLinkedLine.of(null) }), 1000)
  return () => window.clearTimeout(timeout)
}

export function CodeSelectionRefineAction({
  projectId,
  threadId,
  logicalPath,
  fullText,
  editorRef,
  selection,
  archived,
  onClear
}: {
  projectId: string
  threadId: string | null
  logicalPath: string
  fullText: string
  editorRef: RefObject<EditorView | null>
  selection: CodeLineSelection | null
  archived: boolean
  onClear(): void
}) {
  const [asking, setAsking] = useState(false)

  useEffect(() => {
    if (!selection) setAsking(false)
  }, [selection])

  useEffect(() => {
    highlightCodeSelectionLines(editorRef.current, asking ? selection : null)
    return () => {
      if (asking) highlightCodeSelectionLines(editorRef.current, null)
    }
  }, [asking, editorRef, selection])

  if (archived || !selection || !selection.quote.trim()) return null

  const fileName = logicalPath.split(/[\\/]/).pop() ?? logicalPath
  const label =
    selection.startLine === selection.endLine
      ? `L${selection.startLine}`
      : `L${selection.startLine}–${selection.endLine}`

  const ref: TextRangeSelection = {
    id: crypto.randomUUID(),
    kind: 'text-range',
    artifactPath: logicalPath,
    displayPath: displayWorkspacePath(logicalPath),
    fileName,
    label,
    startLine: selection.startLine,
    endLine: selection.endLine,
    quote: selection.quote.slice(0, 4000),
    ...extractTextContextAnchors(fullText, selection.startLine, selection.endLine)
  }

  async function addToComposer() {
    const res = await dispatchStudioSelection({
      mode: 'composer',
      projectId,
      threadId,
      selection: { ref },
      instruction: ''
    })
    if (res.ok) onClear()
  }

  const style = selection.anchor
    ? { top: selection.anchor.top, left: selection.anchor.left }
    : { bottom: 16, right: 16 }

  return (
    <div style={style} className="pointer-events-none absolute z-30 max-w-[calc(100%-24px)]">
      {asking ? (
        <StudioInlineAskCard
          projectId={projectId}
          threadId={threadId}
          selections={[{ ref }]}
          onClose={() => setAsking(false)}
          onSent={() => {
            setAsking(false)
            onClear()
          }}
        />
      ) : (
        <StudioSelectionFloatingBar
          onAsk={() => setAsking(true)}
          onAddToComposer={() => void addToComposer()}
          onClear={onClear}
        />
      )}
    </div>
  )
}
