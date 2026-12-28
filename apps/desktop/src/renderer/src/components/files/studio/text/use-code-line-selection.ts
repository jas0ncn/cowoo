import type { EditorView } from '@codemirror/view'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { setLinkedLine } from '../../code-editor-theme'

export interface CodeSelectionAnchor {
  readonly top: number
  readonly left: number
}

export interface CodeLineSelection {
  readonly startLine: number
  readonly endLine: number
  readonly quote: string
  readonly anchor: CodeSelectionAnchor | null
}

export function highlightCodeSelectionLines(
  view: EditorView | null,
  selection: CodeLineSelection | null
): void {
  if (!view) return
  if (!selection) {
    view.dispatch({ effects: setLinkedLine.of(null) })
    return
  }
  const start = Math.max(1, Math.min(selection.startLine, view.state.doc.lines))
  const end = Math.max(start, Math.min(selection.endLine, view.state.doc.lines))
  const starts: number[] = []
  for (let ln = start; ln <= end; ln += 1) starts.push(view.state.doc.line(ln).from)
  view.dispatch({ effects: setLinkedLine.of(starts) })
}

export function computeCodeSelectionAnchor(
  view: EditorView,
  container: HTMLElement | null,
  from: number,
  to: number
): CodeSelectionAnchor | null {
  if (!container) return null
  const hostRect = container.getBoundingClientRect()
  const endCoords = view.coordsAtPos(to) ?? view.coordsAtPos(from)
  const startCoords = view.coordsAtPos(from) ?? endCoords
  if (!endCoords || !startCoords) return null

  const belowTop = endCoords.bottom - hostRect.top + 6
  const aboveTop = startCoords.top - hostRect.top - 42
  const top = belowTop + 44 <= hostRect.height ? Math.max(8, belowTop) : Math.max(8, aboveTop)
  const rawLeft = Math.min(startCoords.left, endCoords.left) - hostRect.left
  const left = Math.max(12, Math.min(rawLeft, Math.max(12, hostRect.width - 240)))
  return { top, left }
}

export function readCodeSelectionWithAnchor(
  view: EditorView,
  container: HTMLElement | null
): CodeLineSelection | null {
  const main = view.state.selection.main
  if (main.empty) return null
  const quote = view.state.sliceDoc(main.from, main.to)
  if (!quote.trim()) return null
  return {
    startLine: view.state.doc.lineAt(main.from).number,
    endLine: view.state.doc.lineAt(main.to).number,
    quote,
    anchor: computeCodeSelectionAnchor(view, container, main.from, main.to)
  }
}

function lineNumberAtClientY(view: EditorView, clientY: number): number {
  const block = view.lineBlockAtHeight(Math.max(0, clientY - view.documentTop))
  return view.state.doc.lineAt(block.from).number
}

function selectLineRange(view: EditorView, startLine: number, endLine: number) {
  const lo = Math.max(1, Math.min(startLine, endLine, view.state.doc.lines))
  const hi = Math.max(lo, Math.min(Math.max(startLine, endLine), view.state.doc.lines))
  const from = view.state.doc.line(lo).from
  const to = view.state.doc.line(hi).to
  view.focus()
  view.dispatch({ selection: { anchor: from, head: to } })
}

export function useCodeLineSelection(
  editorRef: RefObject<EditorView | null>,
  containerRef: RefObject<HTMLDivElement | null>
) {
  const [selection, setSelection] = useState<CodeLineSelection | null>(null)
  const gutterAnchorRef = useRef<number | null>(null)
  const draggingGutterRef = useRef(false)

  const syncFromView = useCallback(
    (view: EditorView) => {
      setSelection(readCodeSelectionWithAnchor(view, containerRef.current))
    },
    [containerRef]
  )

  const handleGutterMouseDown = useCallback(
    (event: MouseEvent, view: EditorView, lineFrom: number): boolean => {
      if (event.button !== 0) return false
      event.preventDefault()
      const lineNo = view.state.doc.lineAt(lineFrom).number
      if (event.shiftKey && gutterAnchorRef.current !== null) {
        selectLineRange(view, gutterAnchorRef.current, lineNo)
      } else {
        gutterAnchorRef.current = lineNo
        draggingGutterRef.current = true
        selectLineRange(view, lineNo, lineNo)
      }
      return true
    },
    []
  )

  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      if (!draggingGutterRef.current || gutterAnchorRef.current === null) return
      const view = editorRef.current
      if (!view) return
      const lineNo = lineNumberAtClientY(view, event.clientY)
      selectLineRange(view, gutterAnchorRef.current, lineNo)
    }
    const onUp = () => {
      draggingGutterRef.current = false
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [editorRef])

  const clearSelection = useCallback(() => {
    setSelection(null)
    const view = editorRef.current
    if (view) {
      highlightCodeSelectionLines(view, null)
      if (!view.state.selection.main.empty) {
        view.dispatch({ selection: { anchor: view.state.selection.main.head } })
      }
    }
  }, [editorRef])

  return { selection, syncFromView, handleGutterMouseDown, clearSelection }
}
