import type { ExtraProps } from 'react-markdown'

type Element = NonNullable<ExtraProps['node']>

// Keep source lines on rendered text so nested formatting and soft breaks retain their location.
function visit(parent: Pick<Element, 'children'>) {
  parent.children = parent.children.flatMap((node): Element['children'] => {
    const position = node.position
    if (node.type === 'element') {
      if (position) {
        node.properties['data-source-line'] = position.start.line
        node.properties['data-source-end'] = position.end.line
      }
      if (!['code', 'pre', 'math'].includes(node.tagName)) {
        visit(node)
      }
    } else if (node.type === 'text' && position) {
      const lines = node.value.split('\n')
      return lines.map((value, index) => ({
        type: 'element',
        tagName: 'span',
        properties: {
          'data-source-line': Math.min(position.start.line + index, position.end.line)
        },
        children: [{ type: 'text', value: value + (index < lines.length - 1 ? '\n' : '') }]
      }))
    }
    return [node]
  })
}

export function markdownSourceLines() {
  return visit
}

export function markdownLineTarget(root: HTMLElement, line: number) {
  let target: HTMLElement | undefined
  let distance = Infinity
  let span = Infinity
  for (const element of root.querySelectorAll<HTMLElement>('[data-source-line]')) {
    const start = Number(element.dataset.sourceLine)
    const end = Number(element.dataset.sourceEnd ?? start)
    const gap = Math.max(start - line, line - end, 0)
    if (gap < distance || (gap === distance && end - start <= span)) {
      target = element
      distance = gap
      span = end - start
    }
  }
  return target
}
