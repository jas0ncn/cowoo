import { StateEffect, StateField } from '@codemirror/state'
import { RegExpCursor } from '@codemirror/search'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'
import { CODE_FIND_LIMIT, type FileFindQuery, type FileFindResult } from './file-find'

export interface FindRange {
  from: number
  to: number
}

export interface CodeFindState {
  ranges: FindRange[]
  truncated: boolean
  active: number
}

const setFindMatches = StateEffect.define<{ ranges: FindRange[]; active: number }>()
const findMark = Decoration.mark({ class: 'cm-file-find' })
const findActiveMark = Decoration.mark({ class: 'cm-file-find cm-file-find-active' })

const findHighlight = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(highlight, transaction) {
    const effect = transaction.effects.find((item) => item.is(setFindMatches))
    if (!effect) return highlight.map(transaction.changes)
    const { ranges, active } = effect.value
    return Decoration.set(
      ranges.map((range, index) =>
        (index === active ? findActiveMark : findMark).range(range.from, range.to)
      )
    )
  },
  provide: (field) => EditorView.decorations.from(field)
})

export const findExtension = findHighlight

export function createCodeFindState(): CodeFindState {
  return { ranges: [], truncated: false, active: -1 }
}

function report(state: CodeFindState, onResult: (result: FileFindResult) => void): void {
  onResult({ total: state.ranges.length, active: state.active, truncated: state.truncated })
}

function apply(view: EditorView, state: CodeFindState): void {
  const effects: StateEffect<unknown>[] = [
    setFindMatches.of({ ranges: state.ranges, active: state.active })
  ]
  const range = state.ranges[state.active]
  if (range) {
    effects.push(EditorView.scrollIntoView(range.from, { y: 'center' }))
    view.dispatch({ effects, selection: { anchor: range.from, head: range.to } })
  } else {
    view.dispatch({ effects })
  }
}

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g

/**
 * CodeMirror's RegExpCursor builds its own flag set, so the pattern is passed as a source string
 * without unicode property escapes; whole-word matching therefore uses ASCII word boundaries.
 */
function codeFindSource(query: FileFindQuery): string {
  let source = query.regex ? query.query : query.query.replace(REGEX_SPECIAL, '\\$&')
  if (query.wholeWord) source = `\\b(?:${source})\\b`
  return source
}

export function runCodeFind(
  view: EditorView,
  state: CodeFindState,
  query: FileFindQuery,
  onResult: (result: FileFindResult) => void
): void {
  if (!query.query) {
    resetCodeFind(view, state, onResult)
    return
  }
  const ranges: FindRange[] = []
  let truncated = false
  try {
    const cursor = new RegExpCursor(view.state.doc, codeFindSource(query), {
      ignoreCase: !query.caseSensitive
    })
    for (let step = cursor.next(); !step.done; step = cursor.next()) {
      ranges.push({ from: step.value.from, to: step.value.to })
      if (ranges.length >= CODE_FIND_LIMIT) {
        truncated = true
        break
      }
    }
  } catch {
    /* An invalid pattern simply yields no matches. */
  }
  state.ranges = ranges
  state.truncated = truncated
  state.active = ranges.length > 0 ? 0 : -1
  apply(view, state)
  report(state, onResult)
}

export function stepCodeFind(
  view: EditorView,
  state: CodeFindState,
  forward: boolean,
  onResult: (result: FileFindResult) => void
): void {
  const count = state.ranges.length
  if (count === 0) return
  state.active = (state.active + (forward ? 1 : -1) + count) % count
  apply(view, state)
  report(state, onResult)
}

export function resetCodeFind(
  view: EditorView,
  state: CodeFindState,
  onResult: (result: FileFindResult) => void
): void {
  state.ranges = []
  state.truncated = false
  state.active = -1
  view.dispatch({ effects: setFindMatches.of({ ranges: [], active: -1 }) })
  report(state, onResult)
}
