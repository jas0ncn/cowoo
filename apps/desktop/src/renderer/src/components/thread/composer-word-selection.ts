import { EditorSelection, type EditorState, type Extension } from '@codemirror/state'
import { EditorView, type KeyBinding } from '@codemirror/view'

const segmenter: Intl.Segmenter | null =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter(undefined, { granularity: 'word' })
    : null

const wordChar = /[\p{Alphabetic}\p{Number}_]/u
const blankChar = /\s/u

interface Segment {
  readonly from: number
  readonly to: number
  readonly blank: boolean
}

interface WordRange {
  readonly from: number
  readonly to: number
}

function fallbackSegments(text: string): Segment[] {
  const segments: Segment[] = []
  let start = 0
  let kind = -1
  for (let index = 0; index < text.length; index += 1) {
    const char = String.fromCodePoint(text.codePointAt(index)!)
    const next = blankChar.test(char) ? 1 : wordChar.test(char) ? 0 : 2
    if (kind >= 0 && next !== kind) {
      segments.push({ from: start, to: index, blank: kind === 1 })
      start = index
    }
    kind = next
    index += char.length - 1
  }
  if (text.length) segments.push({ from: start, to: text.length, blank: kind === 1 })
  return segments
}

function lineSegments(text: string): Segment[] {
  if (!segmenter) return fallbackSegments(text)
  const segments: Segment[] = []
  for (const { segment, index } of segmenter.segment(text))
    segments.push({ from: index, to: index + segment.length, blank: !/\S/u.test(segment) })
  return segments
}

function segmentAt(segments: readonly Segment[], pos: number): number {
  for (let index = 0; index < segments.length; index += 1)
    if (pos < segments[index]!.to) return index
  return segments.length - 1
}

function segmentEndingAt(segments: readonly Segment[], pos: number): number {
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]!
    if (pos > segment.from && pos <= segment.to) return index
  }
  return -1
}

export function wordBoundary(state: EditorState, pos: number, direction: 1 | -1): number {
  const line = state.doc.lineAt(pos)
  if (direction > 0) {
    if (pos >= line.to) return line.number < state.doc.lines ? line.to + 1 : line.to
    const segments = lineSegments(line.text)
    if (!segments.length) return line.to
    const current = segments[segmentAt(segments, pos - line.from)]!
    if (!current.blank && pos - line.from < current.to) return line.from + current.to
    for (let index = segmentAt(segments, pos - line.from); index < segments.length; index += 1) {
      const segment = segments[index]!
      if (!segment.blank) return line.from + segment.to
    }
    return line.to
  }
  if (pos <= line.from) return pos > 0 ? pos - 1 : 0
  const segments = lineSegments(line.text)
  if (!segments.length) return line.from
  const current = segmentEndingAt(segments, pos - line.from)
  if (current < 0) return line.from
  if (!segments[current]!.blank && pos - line.from > segments[current]!.from)
    return line.from + segments[current]!.from
  for (let index = current; index >= 0; index -= 1) {
    const segment = segments[index]!
    if (!segment.blank) return line.from + segment.from
  }
  return line.from
}

export function wordRangeAt(state: EditorState, pos: number): WordRange {
  const line = state.doc.lineAt(pos)
  const segments = lineSegments(line.text)
  if (!segments.length) return { from: pos, to: pos }
  const segment = segments[segmentAt(segments, Math.max(0, pos - line.from))]!
  return { from: line.from + segment.from, to: line.from + segment.to }
}

function atomicRangeSets(view: EditorView) {
  return view.state.facet(EditorView.atomicRanges).map((provider) => provider(view))
}

function snapAtomicPos(view: EditorView, pos: number, bias: -1 | 1): number {
  const sets = atomicRangeSets(view)
  if (!sets.length) return pos
  let current = pos
  for (;;) {
    let moved = false
    for (const set of sets) {
      set.between(current, current, (from, to) => {
        if (current > from && current < to) {
          current = bias < 0 ? from : to
          moved = true
        }
      })
    }
    if (!moved) return current
  }
}

function atomicWordBoundary(view: EditorView, startPos: number, direction: 1 | -1): number {
  const { state } = view
  const raw = wordBoundary(state, startPos, direction)
  const sets = atomicRangeSets(view)
  if (!sets.length || raw === startPos) return raw
  let target = snapAtomicPos(view, raw, direction)
  const lo = Math.min(startPos, target)
  const hi = Math.max(startPos, target)
  for (const set of sets) {
    set.between(lo, hi, (from, to) => {
      if (direction < 0) {
        if (to < startPos && target < to && /\S/u.test(state.sliceDoc(to, startPos))) {
          target = Math.max(target, to)
        } else if (target > from && target < to) {
          target = from
        }
      } else if (from > startPos && target > from && /\S/u.test(state.sliceDoc(startPos, from))) {
        target = Math.min(target, from)
      } else if (target > from && target < to) {
        target = to
      }
    })
  }
  return target
}

function moveWord(view: EditorView, direction: 1 | -1, extend: boolean): boolean {
  const { state } = view
  view.dispatch(
    state.changeByRange((range) => {
      if (!extend && !range.empty) {
        const collapsed = direction > 0 ? range.to : range.from
        return { range: EditorSelection.cursor(collapsed) }
      }
      const head = atomicWordBoundary(view, range.head, direction)
      return {
        range: extend ? EditorSelection.range(range.anchor, head) : EditorSelection.cursor(head)
      }
    })
  )
  return true
}

function deleteWord(view: EditorView, direction: 1 | -1): boolean {
  if (view.state.readOnly) return false
  view.dispatch(
    view.state.changeByRange((range) => {
      if (!range.empty) {
        const from = snapAtomicPos(view, range.from, -1)
        const to = snapAtomicPos(view, range.to, 1)
        return {
          changes: { from, to },
          range: EditorSelection.cursor(from)
        }
      }
      const target = atomicWordBoundary(view, range.head, direction)
      const from = Math.min(target, range.head)
      const to = Math.max(target, range.head)
      return { changes: { from, to }, range: EditorSelection.cursor(from) }
    })
  )
  return true
}

export const wordSelectionKeymap: readonly KeyBinding[] = [
  {
    key: 'Mod-ArrowLeft',
    mac: 'Alt-ArrowLeft',
    run: (view) => moveWord(view, -1, false),
    shift: (view) => moveWord(view, -1, true),
    preventDefault: true
  },
  {
    key: 'Mod-ArrowRight',
    mac: 'Alt-ArrowRight',
    run: (view) => moveWord(view, 1, false),
    shift: (view) => moveWord(view, 1, true),
    preventDefault: true
  },
  {
    key: 'Mod-Backspace',
    mac: 'Alt-Backspace',
    run: (view) => deleteWord(view, -1),
    preventDefault: true
  },
  {
    key: 'Mod-Delete',
    mac: 'Alt-Delete',
    run: (view) => deleteWord(view, 1),
    preventDefault: true
  }
]

export const wordSelectionClick: Extension = EditorView.domEventHandlers({
  dblclick(event, view) {
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
    if (pos == null) return false
    const raw = wordRangeAt(view.state, pos)
    const from = snapAtomicPos(view, raw.from, -1)
    const to = snapAtomicPos(view, raw.to, 1)
    if (to > from) view.dispatch({ selection: EditorSelection.range(from, to) })
    return false
  }
})
