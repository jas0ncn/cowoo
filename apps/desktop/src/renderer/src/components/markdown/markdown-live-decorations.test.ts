import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { buildMarkdownDecorations } from './markdown-live-decorations'

function decorationsFor(doc: string, cursor = 0, hasFocus = true) {
  const state = EditorState.create({
    doc,
    selection: { anchor: cursor },
    extensions: [markdown({ base: markdownLanguage })]
  })
  return buildMarkdownDecorations({ state, hasFocus } as unknown as EditorView)
}

describe('buildMarkdownDecorations', () => {
  it('renders common markdown blocks without throwing', () => {
    const doc = [
      '# Title',
      '',
      'A **bold**, *em*, ~~del~~ and `code` with a [link](https://cowoo.dev).',
      '',
      '> quoted',
      '',
      '- bullet',
      '1. ordered',
      '',
      '```ts',
      'const value = 1',
      '```',
      ''
    ].join('\n')

    const decorations = decorationsFor(doc, 0)
    expect(decorations.size).toBeGreaterThan(0)
  })

  it('reveals syntax on the cursor line instead of hiding it', () => {
    const doc = '# Heading\n\nA **bold** line\n'

    const elsewhere = decorationsFor(doc, 0)
    const onMark = decorationsFor(doc, doc.indexOf('bold'))

    expect(onMark.size).toBeLessThan(elsewhere.size)
  })

  it('hides syntax markers while the editor is not focused', () => {
    const doc = '# Heading\n\n- bullet\n'

    expect(decorationsFor(doc, 0, false).size).toBeGreaterThan(decorationsFor(doc, 0, true).size)
  })
})
