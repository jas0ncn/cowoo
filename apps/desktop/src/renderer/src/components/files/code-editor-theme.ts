import { StateEffect, StateField } from '@codemirror/state'
import { oneDark } from '@codemirror/theme-one-dark'
import { githubDarkInit, githubLight } from '@uiw/codemirror-theme-github'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'

export const githubDark = githubDarkInit({
  settings: {
    background: 'var(--background)',
    gutterBackground: 'var(--background)',
    lineHighlight: 'rgb(255 255 255 / 4%)'
  }
})

export const editorTheme = EditorView.theme({
  '&': { height: '100%', fontSize: 'var(--code-size)' },
  '.cm-scroller': { overflow: 'auto', fontFamily: 'var(--code-font)', lineHeight: '1.6' },
  '.cm-lineNumbers .cm-gutterElement': { opacity: '0.78' },
  '.cm-content': { padding: '8px 0', cursor: 'text', userSelect: 'text' },
  '.cm-linked-line': { backgroundColor: 'color-mix(in oklch, var(--brand) 24%, transparent)' },
  '.cm-file-find': {
    backgroundColor: 'color-mix(in srgb, var(--status-attention) 32%, transparent)',
    borderRadius: '2px'
  },
  '.cm-file-find-active': {
    backgroundColor: 'color-mix(in srgb, var(--brand) 55%, transparent)',
    outline: '1px solid var(--brand)'
  },
  '.cm-selectionMatch': {
    backgroundColor: 'color-mix(in srgb, var(--brand) 16%, transparent)',
    outline: '1px solid color-mix(in srgb, var(--brand) 45%, transparent)'
  },
  '.cm-selectionMatch-main': {
    backgroundColor: 'color-mix(in srgb, var(--brand) 12%, transparent)'
  }
})

export const setLinkedLine = StateEffect.define<number | readonly number[] | null>()
const linkedLine = Decoration.line({ class: 'cm-linked-line' })
export const linkedLineHighlight = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(highlight, transaction) {
    const effect = transaction.effects.find((item) => item.is(setLinkedLine))
    if (!effect) return highlight.map(transaction.changes)
    if (effect.value == null) return Decoration.none
    const positions = Array.isArray(effect.value) ? effect.value : [effect.value]
    return Decoration.set(
      positions.map((pos) => linkedLine.range(pos)),
      true
    )
  },
  provide: (field) => EditorView.decorations.from(field)
})

export function codeHighlighting() {
  const root = document.documentElement
  switch (root.dataset.codeTheme) {
    case 'githubLight':
      return githubLight
    case 'githubDark':
      return githubDark
    case 'oneDark':
      return oneDark
    default:
      return root.classList.contains('dark') ? githubDark : githubLight
  }
}
