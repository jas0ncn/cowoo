import { EditorView } from '@codemirror/view'

const selection = 'oklch(from var(--brand) l c h / 0.22)'

export const markdownEditorTheme = EditorView.theme({
  '&': { height: '100%', color: 'var(--foreground)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--ui-font)',
    fontSize: '12px',
    lineHeight: '1.7',
    overflow: 'auto'
  },
  '.cm-content': { padding: '12px', caretColor: 'var(--foreground)', minHeight: '100%' },
  '.cm-line': { padding: '0 2px' },
  '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--foreground)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    backgroundColor: selection
  },
  '.cm-activeLine': { backgroundColor: 'transparent' },
  '.cm-placeholder': { color: 'var(--muted-foreground)' },
  '.md-strong': { fontWeight: '700' },
  '.md-em': { fontStyle: 'italic' },
  '.md-strike': { textDecoration: 'line-through', color: 'var(--muted-foreground)' },
  '.md-code': {
    fontFamily: 'var(--code-font)',
    backgroundColor: 'var(--muted)',
    borderRadius: '3px',
    padding: '1px 3px'
  },
  '.md-link': { color: 'var(--brand-text)', textDecoration: 'underline' },
  '.md-quote': {
    borderLeft: '2px solid var(--border)',
    paddingLeft: '10px',
    color: 'var(--muted-foreground)'
  },
  '.md-list-item': { paddingLeft: '4px' },
  '.md-bullet': { color: 'var(--muted-foreground)', fontWeight: '700' },
  '.md-list-number': { color: 'var(--muted-foreground)', fontWeight: '600' },
  '.md-code-text': {
    fontFamily: 'var(--code-font)',
    backgroundColor: 'var(--muted)',
    paddingLeft: '10px',
    paddingRight: '10px'
  },
  '.md-fence': { color: 'var(--muted-foreground)', fontFamily: 'var(--code-font)' },
  '.cm-line.md-fence-hidden': {
    height: '0',
    minHeight: '0',
    lineHeight: '0',
    fontSize: '0',
    padding: '0',
    overflow: 'hidden'
  },
  '.md-h1': { fontSize: '1.5em', fontWeight: '700', lineHeight: '1.35' },
  '.md-h2': { fontSize: '1.3em', fontWeight: '700', lineHeight: '1.4' },
  '.md-h3': { fontSize: '1.15em', fontWeight: '700' },
  '.md-h4, .md-h5, .md-h6': { fontWeight: '700' },
  '.md-rule': { color: 'var(--muted-foreground)' }
})
