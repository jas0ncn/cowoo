import { syntaxTree } from '@codemirror/language'
import type { Range, Text } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate
} from '@codemirror/view'

class BulletWidget extends WidgetType {
  eq() {
    return true
  }
  toDOM() {
    const element = document.createElement('span')
    element.className = 'md-bullet'
    element.textContent = '•'
    return element
  }
  ignoreEvent() {
    return true
  }
}

const hidden = Decoration.replace({})
const bullet = Decoration.replace({ widget: new BulletWidget() })

function isActive(view: EditorView, from: number, to: number): boolean {
  if (!view.hasFocus) return false
  const line = view.state.doc.lineAt(from).number
  return view.state.selection.ranges.some((range) => {
    if (view.state.doc.lineAt(range.head).number === line) return true
    return range.from < to && range.to > from
  })
}

function withTrailingSpace(doc: Text, to: number): number {
  return doc.sliceString(to, to + 1) === ' ' ? to + 1 : to
}

function isMarkerActive(view: EditorView, from: number, to: number): boolean {
  if (!view.hasFocus) return false
  return view.state.selection.ranges.some((range) => range.head >= from && range.head <= to)
}

export function buildMarkdownDecorations(view: EditorView): DecorationSet {
  const ranges: Range<Decoration>[] = []
  const doc = view.state.doc
  const addLine = (pos: number, className: string) => {
    ranges.push(Decoration.line({ class: className }).range(doc.lineAt(pos).from))
  }
  const addMark = (from: number, to: number, className: string) => {
    if (to > from) ranges.push(Decoration.mark({ class: className }).range(from, to))
  }
  const replace = (from: number, to: number, decoration = hidden) => {
    if (to > from) ranges.push(decoration.range(from, to))
  }

  syntaxTree(view.state).iterate({
    enter(node) {
      const name = node.name
      const active = isActive(view, node.from, node.to)
      const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(name)
      if (heading) {
        addLine(node.from, `md-h${heading[1]}`)
        const mark = node.node.getChild('HeaderMark')
        if (mark && !isMarkerActive(view, mark.from, mark.to))
          replace(mark.from, withTrailingSpace(doc, mark.to))
        return
      }
      if (name === 'StrongEmphasis' || name === 'Emphasis' || name === 'Strikethrough') {
        const first = node.node.firstChild
        const last = node.node.lastChild
        if (!first || !last || first.name !== last.name || !first.name.endsWith('Mark')) return
        const className =
          name === 'StrongEmphasis' ? 'md-strong' : name === 'Emphasis' ? 'md-em' : 'md-strike'
        addMark(first.to, last.from, className)
        if (!active) {
          replace(first.from, first.to)
          replace(last.from, last.to)
        }
        return
      }
      if (name === 'InlineCode') {
        const marks = node.node.getChildren('CodeMark')
        const first = marks[0]
        const last = marks[marks.length - 1]
        if (!first || !last) return
        addMark(first.to, last.from, 'md-code')
        if (!active) {
          replace(first.from, first.to)
          replace(last.from, last.to)
        }
        return
      }
      if (name === 'Link') {
        for (const label of node.node.getChildren('LinkLabel'))
          addMark(label.from, label.to, 'md-link')
        if (!active) {
          const children = [
            ...node.node.getChildren('LinkMark'),
            ...node.node.getChildren('URL'),
            ...node.node.getChildren('LinkTitle')
          ]
          for (const child of children) replace(child.from, child.to)
        }
        return
      }
      if (name === 'Blockquote') {
        for (let n = doc.lineAt(node.from).number; n <= doc.lineAt(node.to).number; n += 1)
          addLine(doc.line(n).from, 'md-quote')
        return
      }
      if (name === 'QuoteMark') {
        if (!isMarkerActive(view, node.from, node.to))
          replace(node.from, withTrailingSpace(doc, node.to))
        return
      }
      if (name === 'ListItem') {
        addLine(node.from, 'md-list-item')
        return
      }
      if (name === 'ListMark') {
        if (/^\d/.test(doc.sliceString(node.from, node.to))) {
          addMark(node.from, node.to, 'md-list-number')
        } else if (!isMarkerActive(view, node.from, node.to)) {
          replace(node.from, node.to, bullet)
        }
        return
      }
      if (name === 'CodeMark' && node.node.parent?.name === 'FencedCode') {
        addLine(node.from, active ? 'md-fence' : 'md-fence md-fence-hidden')
        if (!active) replace(node.from, node.to)
        return
      }
      if (name === 'CodeInfo') {
        if (!active) replace(node.from, node.to)
        return
      }
      if (name === 'CodeText') {
        addLine(node.from, 'md-code-text')
        return
      }
      if (name === 'HorizontalRule') {
        if (active) return
        addLine(node.from, 'md-rule')
        replace(node.from, node.to)
      }
    }
  })

  ranges.sort((a, b) => a.from - b.from || a.to - b.to)
  return Decoration.set(ranges, true)
}

export const markdownDecorations = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.decorations = buildMarkdownDecorations(view)
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.focusChanged)
        this.decorations = buildMarkdownDecorations(update.view)
    }
  },
  { decorations: (value) => value.decorations }
)
