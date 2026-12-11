import { EditorView } from '@codemirror/view'

const selection = 'oklch(from var(--brand) l c h / 0.22)'
const tintedMuted = 'color-mix(in oklch, var(--muted) 60%, transparent)'

export const markdownEditorTheme = EditorView.theme({
  '&': { height: '100%', color: 'var(--foreground)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--ui-font)',
    fontSize: '13px',
    lineHeight: '1.75',
    overflow: 'auto'
  },
  '.cm-content': {
    padding: '14px 16px',
    caretColor: 'var(--foreground)',
    minHeight: '100%'
  },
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
    fontSize: '0.92em',
    backgroundColor: tintedMuted,
    borderRadius: '4px',
    padding: '1px 4px'
  },
  '.md-link': { color: 'var(--brand-text)', textDecoration: 'underline' },
  '.md-h1': {
    fontSize: '1.45em',
    fontWeight: '700',
    lineHeight: '1.4',
    letterSpacing: '-0.01em',
    paddingTop: '14px'
  },
  '.md-h2': {
    fontSize: '1.22em',
    fontWeight: '700',
    lineHeight: '1.45',
    letterSpacing: '-0.01em',
    paddingTop: '12px'
  },
  '.md-h3': { fontSize: '1.08em', fontWeight: '600', paddingTop: '8px' },
  '.md-h4, .md-h5, .md-h6': { fontWeight: '600' },
  '.cm-line.md-h1:first-child, .cm-line.md-h2:first-child, .cm-line.md-h3:first-child': {
    paddingTop: '0'
  },
  '.md-quote': {
    borderLeft: '3px solid var(--border)',
    backgroundColor: tintedMuted,
    paddingLeft: '12px',
    paddingRight: '8px',
    color: 'var(--muted-foreground)',
    borderRadius: '0 4px 4px 0'
  },
  '.md-list-item': { paddingLeft: '6px' },
  '.md-bullet': { color: 'var(--muted-foreground)', fontWeight: '700' },
  '.md-list-number': { color: 'var(--muted-foreground)', fontWeight: '600' },
  '.md-code-text': {
    fontFamily: 'var(--code-font)',
    fontSize: '0.92em',
    backgroundColor: 'var(--muted)',
    paddingLeft: '12px',
    paddingRight: '12px'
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
  '.cm-line.md-rule': {
    borderTop: '1px solid var(--border)',
    height: '0',
    minHeight: '0',
    lineHeight: '0',
    fontSize: '0',
    padding: '8px 0 0',
    overflow: 'hidden'
  }
})
