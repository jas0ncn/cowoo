import { EditorState, RangeSet, RangeValue } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { wordBoundary, wordRangeAt, wordSelectionKeymap } from './composer-word-selection'

class AtomicRange extends RangeValue {}
const atomicValue = new AtomicRange()

function editor(doc: string, anchor = doc.length, atoms: readonly [number, number][] = []) {
  const extensions = atoms.length
    ? [
        EditorView.atomicRanges.of(() =>
          RangeSet.of(atoms.map(([from, to]) => atomicValue.range(from, to)))
        )
      ]
    : []
  let state = EditorState.create({ doc, selection: { anchor }, extensions })
  const view = {
    get state() {
      return state
    },
    dispatch(spec: Parameters<EditorState['update']>[0]) {
      state = state.update(spec).state
    }
  } as unknown as EditorView
  return view
}

function binding(key: string) {
  const found = wordSelectionKeymap.find((entry) => entry.key === key)
  if (!found) throw new Error(`missing binding ${key}`)
  return found
}

function run(key: string, view: EditorView, shift = false) {
  const found = binding(key)
  const handler = shift ? found.shift : found.run
  if (!handler) throw new Error(`missing handler ${key}`)
  return handler(view)
}

const SENTENCE =
  '这是一个用于测试分词性能的中文句子，包含标点、English words and 123 numbers。NextWORD 测试a b c。'

describe('composer word selection', () => {
  it('steps forward one ICU word at a time like a textarea', () => {
    const state = EditorState.create({ doc: SENTENCE })
    const stops: number[] = []
    let pos = 0
    for (let i = 0; i < 12; i += 1) {
      pos = wordBoundary(state, pos, 1)
      stops.push(pos)
    }
    expect(stops).toEqual([1, 2, 4, 6, 8, 10, 12, 13, 15, 17, 18, 20])
  })

  it('skips whitespace when moving across words', () => {
    const state = EditorState.create({ doc: SENTENCE })
    expect(wordBoundary(state, 30, 1)).toBe(36)
    expect(wordBoundary(state, 32, 1)).toBe(36)
    expect(wordBoundary(state, 36, -1)).toBe(31)
    expect(wordBoundary(state, 31, -1)).toBe(23)
  })

  it('crosses lines at the line boundary', () => {
    const state = EditorState.create({ doc: '中文\n测试 ab\ncd' })
    expect(wordBoundary(state, 2, 1)).toBe(3)
    expect(wordBoundary(state, 3, -1)).toBe(2)
  })

  it('selects the word under the pointer for double click', () => {
    const state = EditorState.create({ doc: '中文测试分词abc' })
    expect(wordRangeAt(state, 3)).toEqual({ from: 2, to: 4 })
    expect(wordRangeAt(state, 0)).toEqual({ from: 0, to: 2 })
    expect(wordRangeAt(state, 7)).toEqual({ from: 6, to: 9 })
  })

  it('moves and extends the caret with word keybindings', () => {
    const view = editor(SENTENCE, 0)
    const right = binding('Mod-ArrowRight')
    expect(right.run!(view)).toBe(true)
    expect(view.state.selection.main.head).toBe(1)
    right.shift!(view)
    expect(view.state.selection.main.from).toBe(1)
    expect(view.state.selection.main.to).toBe(2)
  })

  it('deletes one word backward and forward', () => {
    const backward = editor('中文测试 abc def', 4)
    expect(run('Mod-Backspace', backward)).toBe(true)
    expect(backward.state.doc.toString()).toBe('中文 abc def')

    const spaced = editor('中文 abc def', 7)
    expect(run('Mod-Backspace', spaced)).toBe(true)
    expect(spaced.state.doc.toString()).toBe('中文 def')

    const forward = editor('中文测试 abc', 2)
    expect(run('Mod-Delete', forward)).toBe(true)
    expect(forward.state.doc.toString()).toBe('中文 abc')
  })

  it('deletes and skips entire atomic mention ranges without exposing raw tags', () => {
    const mention = '<mention>@Lead<mention>'
    const backwardWithSpace = editor(`${mention} `, mention.length + 1, [[0, mention.length]])
    expect(run('Mod-Backspace', backwardWithSpace)).toBe(true)
    expect(backwardWithSpace.state.doc.toString()).toBe('')

    const backwardAdjacent = editor(mention, mention.length, [[0, mention.length]])
    expect(run('Mod-Backspace', backwardAdjacent)).toBe(true)
    expect(backwardAdjacent.state.doc.toString()).toBe('')

    const forward = editor(`${mention} hi`, 0, [[0, mention.length]])
    expect(run('Mod-Delete', forward)).toBe(true)
    expect(forward.state.doc.toString()).toBe(' hi')

    const move = editor(`hi ${mention} bye`, `hi ${mention} `.length, [[3, 3 + mention.length]])
    expect(run('Mod-ArrowLeft', move)).toBe(true)
    expect(move.state.selection.main.head).toBe(3)
    expect(run('Mod-ArrowRight', move)).toBe(true)
    expect(move.state.selection.main.head).toBe(3 + mention.length)
  })
})
