import { displayStructuredAgentMentions } from '@cowoo/shared'
import type { Code, Definition, PhrasingContent, Root, RootContent, Table } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table'
import { gfmTable } from 'micromark-extension-gfm-table'
import { renderFeishuInlineRange } from './feishu-card-inline.js'

export interface FeishuMarkdownElement {
  readonly tag: 'markdown'
  readonly content: string
  readonly text_size?: 'heading-2' | 'notation'
}

interface FeishuTableElement {
  readonly tag: 'table'
  readonly row_height: 'auto'
  readonly row_max_height: '300px'
  readonly page_size: number
  readonly columns: { name: string; display_name: string; data_type: 'lark_md'; width: 'auto' }[]
  readonly rows: Record<string, string>[]
}

export type FeishuCardElement = FeishuMarkdownElement | FeishuTableElement

export interface FeishuMarkdownBlock {
  readonly element: FeishuCardElement
  readonly canTrimLines?: boolean
}

const parserOptions = { extensions: [gfmTable()], mdastExtensions: [gfmTableFromMarkdown()] }

function visit(node: Root | RootContent, callback: (node: Root | RootContent) => void): void {
  callback(node)
  if ('children' in node) {
    for (const child of node.children) visit(child, callback)
  }
}

function unescapeFenceLines(source: string, tree: Root): string {
  const literals: NonNullable<RootContent['position']>[] = []
  visit(tree, (node) => {
    if (
      (node.type === 'code' || node.type === 'inlineCode' || node.type === 'html') &&
      node.position
    ) {
      literals.push(node.position)
    }
  })
  let index = 0
  return source.replace(
    /^([ \t]*(?:(?:>|[-+*]|\d+[.)])[ \t]+)*)(?:\\`){3,}[^\n`]*$/gm,
    (line: string, prefix: string, offset: number) => {
      const fenceStart = offset + prefix.length
      while (literals[index] && literals[index]!.end.offset! <= fenceStart) index++
      const literal = literals[index]
      if (literal && literal.start.offset! <= fenceStart) return line
      return line.replace(/\\`/g, '`')
    }
  )
}

function codeMarkdown(node: Code): string {
  let length = 3
  for (const run of node.value.matchAll(/`+/g)) length = Math.max(length, run[0].length + 1)
  const fence = '`'.repeat(length)
  const language = node.lang?.match(/^[\w+.-]+$/)?.[0] ?? ''
  return `${fence}${language}\n${node.value ? node.value + '\n' : ''}${fence}`
}

function nativeTable(cells: string[][], align: Table['align']): FeishuTableElement {
  const [header, ...rows] = cells
  const columns = header!.map((cell, index) => ({
    name: `c${index}`,
    display_name: cell || ' ',
    data_type: 'lark_md' as const,
    width: 'auto' as const,
    ...(align?.[index] && { horizontal_align: align[index] })
  }))
  return {
    tag: 'table',
    row_height: 'auto',
    row_max_height: '300px',
    page_size: Math.min(10, Math.max(1, rows.length)),
    columns,
    rows: rows.map((row) => Object.fromEntries(columns.map(({ name }, i) => [name, row[i] ?? ''])))
  }
}

export function renderFeishuMarkdown(markdown: string): FeishuMarkdownBlock[] {
  let source = displayStructuredAgentMentions(markdown.replace(/\r\n?/g, '\n'))
  let tree = fromMarkdown(source, parserOptions)
  if (source.includes('\\`\\`\\`')) {
    const unescaped = unescapeFenceLines(source, tree)
    if (unescaped !== source) {
      source = unescaped
      tree = fromMarkdown(source, parserOptions)
    }
  }

  const definitions = new Map<string, Definition>()
  visit(tree, (node) => {
    if (node.type === 'definition' && !definitions.has(node.identifier))
      definitions.set(node.identifier, node)
  })
  const inline = (children: PhrasingContent[]) =>
    renderFeishuInlineRange(
      children,
      source,
      definitions,
      children[0]?.position?.start.offset ?? 0,
      children.at(-1)?.position?.end.offset ?? 0
    )
  const blocks: FeishuMarkdownBlock[] = []
  const prose: string[] = []
  let cursor = 0
  let headings = 0
  let tables = 0

  const replace = (start: number, end: number, content: string) => {
    prose.push(source.slice(cursor, start), content)
    cursor = end
  }
  const flush = () => {
    const content = prose
      .join('')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    prose.length = 0
    if (content) blocks.push({ element: { tag: 'markdown', content }, canTrimLines: true })
  }
  const emit = (start: number, end: number, element: FeishuCardElement) => {
    // Remove the list or quote prefix on the line whose block is lifted.
    replace(source.lastIndexOf('\n', start - 1) + 1, end, '')
    flush()
    blocks.push({ element })
  }

  const render = (node: RootContent) => {
    const position = node.position!
    const start = position.start.offset!
    const end = position.end.offset!
    switch (node.type) {
      case 'heading': {
        const content = inline(node.children)
          .replace(/\s*\n\s*/g, ' ')
          .trim()
        if (content && node.depth <= 2 && headings < 6) {
          headings++
          emit(start, end, { tag: 'markdown', text_size: 'heading-2', content })
        } else {
          const prefix = position.start.column === 1 ? '\n\n' : ''
          replace(start, end, content ? `${prefix}**${content}**\n\n` : '')
        }
        break
      }
      case 'code':
        emit(start, end, { tag: 'markdown', content: codeMarkdown(node) })
        break
      case 'paragraph':
        replace(start, end, renderFeishuInlineRange(node.children, source, definitions, start, end))
        break
      case 'table': {
        const cells = node.children.map((row) =>
          row.children.map((cell) => inline(cell.children).replace(/\\\|/g, '|'))
        )
        if (tables < 5 && cells[0]!.length <= 50) {
          tables++
          emit(start, end, nativeTable(cells, node.align))
        } else {
          const content = cells.map((row) => row.join(' · ')).join('\n')
          replace(start, end, `\n\n${content}\n\n`)
        }
        break
      }
      case 'definition':
        replace(start, end, '')
        break
      case 'blockquote':
      case 'list':
        for (const child of node.children) render(child)
        break
      case 'listItem': {
        const startBlockCount = blocks.length
        for (const child of node.children) {
          const childStart = child.position!.start.offset!
          if (
            child.type === 'paragraph' &&
            blocks.length > startBlockCount &&
            /^\s*$/.test(source.slice(cursor, childStart))
          ) {
            // A continuation after a lifted block has no list marker in this component.
            const indentation = child.position!.start.column - 1
            const content = inline(child.children).replace(
              new RegExp(`\\n[ \t]{${indentation}}`, 'g'),
              '\n'
            )
            replace(cursor, child.position!.end.offset!, content)
          } else {
            render(child)
          }
        }
        break
      }
    }
  }

  for (const node of tree.children) render(node)
  prose.push(source.slice(cursor))
  flush()
  return blocks
}
