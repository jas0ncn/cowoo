import { sourceDiagnostic, sourcePosition, type ArtifactDiagnostic } from './artifact-diagnostic'

const MAX_TREE_DEPTH = 64
const MAX_TREE_NODES = 200_000

type ValueKind =
  | 'object'
  | 'array'
  | 'string'
  | 'number'
  | 'boolean'
  | 'null'
  | 'circular'
  | 'depthLimit'
type TreeNode = {
  index: number
  parentIndex: number
  key: string
  path: string
  depth: number
  value: unknown
  valueKind: ValueKind
  childCount: number
  isDocRoot: boolean
}
export type { TreeNode }

type StructuredParse =
  | { status: 'empty' }
  | { status: 'error'; diagnostic: ArtifactDiagnostic }
  | { status: 'ready'; nodes: TreeNode[]; maxDepth: number; limited: boolean }

export function formatJsonPath(parent: string, key: string, isArrayItem: boolean) {
  if (isArrayItem) return `${parent}[${key}]`
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key)) return `${parent}.${key}`
  return `${parent}[${JSON.stringify(key)}]`
}

function valueKind(value: unknown): ValueKind {
  if (value == null) return 'null'
  if (Array.isArray(value)) return 'array'
  const type = typeof value
  if (type === 'object' || type === 'string' || type === 'number' || type === 'boolean') return type
  return 'string'
}

export function flattenStructuredDocs(docs: unknown[]) {
  const nodes: TreeNode[] = []
  const parents = new Set<object>()
  let maxDepth = 0
  let limited = false

  function visit(value: unknown, key: string, parentIndex: number, docIndex?: number) {
    if (nodes.length >= MAX_TREE_NODES) {
      limited = true
      return
    }
    const parent = nodes[parentIndex] as TreeNode | undefined
    const depth = parent ? parent.depth + 1 : 0
    maxDepth = Math.max(maxDepth, depth)
    const container = value !== null && typeof value === 'object' ? value : undefined
    const kind =
      container && parents.has(container)
        ? 'circular'
        : container && depth >= MAX_TREE_DEPTH
          ? 'depthLimit'
          : valueKind(value)
    const index = nodes.length
    const canExpand = container && kind !== 'circular' && kind !== 'depthLimit'
    const keys = canExpand ? Object.keys(container) : []
    nodes.push({
      index,
      parentIndex,
      key,
      depth,
      value,
      valueKind: kind,
      childCount: keys.length,
      get path() {
        if (parent) return formatJsonPath(parent.path, key, parent.valueKind === 'array')
        return docIndex == null ? '$' : `$[doc:${docIndex}]`
      },
      isDocRoot: docIndex !== undefined
    })
    if (kind === 'depthLimit') limited = true
    if (!canExpand) return
    parents.add(container)
    for (const child of keys) {
      visit((container as Record<string, unknown>)[child], child, index)
      if (nodes.length >= MAX_TREE_NODES) {
        limited = true
        break
      }
    }
    parents.delete(container)
  }

  docs.forEach((value, index) => visit(value, '$', -1, docs.length > 1 ? index : undefined))
  return { nodes, maxDepth, limited }
}

export function serializeNodeValue(node: TreeNode) {
  if (node.valueKind === 'circular') return '[Circular]'
  if (node.value === null) return 'null'
  if (typeof node.value !== 'object' || node.value === undefined) return String(node.value)
  const ancestors: object[] = []
  return JSON.stringify(
    node.value,
    function (_key, value: unknown) {
      if (typeof value !== 'object' || !value) return value
      while (ancestors.length && ancestors.at(-1) !== this) ancestors.pop()
      if (ancestors.includes(value)) return '[Circular]'
      if (ancestors.length >= MAX_TREE_DEPTH) return '[…]'
      ancestors.push(value)
      return value
    },
    2
  )
}

function jsonDiagnostic(content: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  const explicit = /line\s+(\d+)\s+column\s+(\d+)/i.exec(message)
  if (explicit) return sourceDiagnostic(content, message, Number(explicit[1]), Number(explicit[2]))
  const offset = /position\s+(\d+)/i.exec(message)?.[1]
  const tokenOffset =
    offset !== undefined ? Number(offset) : unexpectedTokenOffset(content, message)
  if (tokenOffset === undefined) return sourceDiagnostic(content, message)
  const point = sourcePosition(content, tokenOffset)
  return sourceDiagnostic(content, message, point.line, point.column)
}

function unexpectedTokenOffset(content: string, message: string) {
  if (/unexpected end of json/i.test(message)) return content.length
  const token = /^Unexpected token '(.)'/s.exec(message)?.[1]
  if (!token) return undefined
  // V8 omits offsets for some unexpected tokens. Ignore characters inside valid strings.
  const outsideStrings = content.replace(/"(?:[^"\\]|\\.)*"/gs, (match) => ' '.repeat(match.length))
  if (token === ']' || token === '}') {
    const trailingComma = /,\s*([}\]])/.exec(outsideStrings)
    if (trailingComma?.[1] === token) return trailingComma.index + trailingComma[0].length - 1
  }
  const first = outsideStrings.indexOf(token)
  return first >= 0 && first === outsideStrings.lastIndexOf(token) ? first : undefined
}

export async function parseStructuredTree(
  content: string,
  kind: 'json' | 'yaml'
): Promise<StructuredParse> {
  const source = content.replace(/^\uFEFF/, '')
  if (!source.trim()) return { status: 'empty' }
  let values: unknown[]
  if (kind === 'json') {
    try {
      values = [JSON.parse(source)]
    } catch (error) {
      return { status: 'error', diagnostic: jsonDiagnostic(source, error) }
    }
  } else {
    try {
      const { parseAllDocuments, LineCounter, isScalar } = await import('yaml')
      const lineCounter = new LineCounter()
      const documents = parseAllDocuments(source, { prettyErrors: false, lineCounter })
      const error = documents.find((doc) => doc.errors.length)?.errors[0]
      if (error) {
        const { line, col } = lineCounter.linePos(error.pos[0])
        return { status: 'error', diagnostic: sourceDiagnostic(source, error.message, line, col) }
      }
      while (documents.length) {
        const node = documents.at(-1)?.contents
        if (node != null && !(isScalar(node) && node.value === null && node.source === '')) break
        documents.pop()
      }
      values = documents.map((doc) => doc.toJS({ maxAliasCount: 100 }))
    } catch (error) {
      return {
        status: 'error',
        diagnostic: { message: error instanceof Error ? error.message : String(error) }
      }
    }
  }
  if (!values.length) return { status: 'empty' }
  const result = flattenStructuredDocs(values)
  if (result.nodes.length === 1 && ['array', 'object'].includes(result.nodes[0]!.valueKind)) {
    return { status: 'empty' }
  }
  return { status: 'ready', ...result }
}
