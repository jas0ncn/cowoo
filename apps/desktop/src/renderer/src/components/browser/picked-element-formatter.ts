import type { PickedBrowserElement } from '@cowoo/shared'

export function formatPickedElementContext(element: PickedBrowserElement): string {
  const lines = [
    `[Browser Element: \`${element.selector}\` on ${element.pageUrl}]`,
    `Tag: \`<${element.tagName}>\` (${element.boundingRect.width}x${element.boundingRect.height}px)`
  ]
  const styleKeys = [
    'display',
    'color',
    'backgroundColor',
    'fontSize',
    'fontWeight',
    'padding',
    'margin'
  ] as const
  const styles = styleKeys
    .map((key) => (element.computedStyles?.[key] ? `${key}: ${element.computedStyles[key]}` : null))
    .filter((entry): entry is string => Boolean(entry))
  if (styles.length > 0) {
    lines.push(`Styles: \`${styles.join('; ')}\``)
  }
  if (element.sourceHint?.filePath) {
    const location = element.sourceHint.line
      ? `${element.sourceHint.filePath}:${element.sourceHint.line}`
      : element.sourceHint.filePath
    const comp = element.sourceHint.componentName ? ` (${element.sourceHint.componentName})` : ''
    lines.push(`Source: \`${location}\`${comp}`)
  }
  if (element.textSnippet) {
    lines.push(`Text: "${element.textSnippet.slice(0, 160)}"`)
  }
  if (element.outerHtmlSnippet) {
    lines.push('```html', element.outerHtmlSnippet.slice(0, 600), '```')
  }
  return lines.join('\n')
}
