import { expect, it } from 'vitest'
import {
  flattenStructuredDocs,
  formatJsonPath,
  parseStructuredTree,
  serializeNodeValue
} from './structured-tree-parser'
import {
  collapseTreeAtDepth,
  searchStructuredTree,
  visibleTreeNodes
} from './structured-tree-search'

it('parses JSON and generates paths for identifiers, special keys and array entries', async () => {
  const result = await parseStructuredTree('{"service":{"x-request-id":[42]}}', 'json')
  expect(result).toMatchObject({ status: 'ready', maxDepth: 3 })
  if (result.status !== 'ready') throw new Error('Expected tree')
  expect(result.nodes.map((node) => node.path)).toEqual([
    '$',
    '$.service',
    '$.service["x-request-id"]',
    '$.service["x-request-id"][0]'
  ])
  expect(formatJsonPath('$', 'a"b', false)).toBe('$["a\\"b"]')
})

it('reports the source location for malformed JSON and YAML', async () => {
  await expect(parseStructuredTree('{\n  "a": @\n}', 'json')).resolves.toMatchObject({
    status: 'error',
    diagnostic: { line: 2, column: 8 }
  })
  await expect(parseStructuredTree('one: 1\none: 2\n', 'yaml')).resolves.toMatchObject({
    status: 'error',
    diagnostic: { line: 2, column: 1 }
  })
})

it('parses single and multiple YAML documents while ignoring trailing empty documents', async () => {
  const single = await parseStructuredTree('port: 9999', 'yaml')
  expect(single).toMatchObject({
    status: 'ready',
    nodes: [{ path: '$' }, { path: '$.port', value: 9999 }]
  })
  const multi = await parseStructuredTree('---\na: 1\n---\nb: 2\n---\n', 'yaml')
  expect(multi).toMatchObject({
    status: 'ready',
    nodes: [
      { path: '$[doc:0]', isDocRoot: true },
      { path: '$[doc:0].a' },
      { path: '$[doc:1]', isDocRoot: true },
      { path: '$[doc:1].b' }
    ]
  })
})

it('handles YAML cycles and caps alias expansion', async () => {
  const result = await parseStructuredTree('loop: &a [*a]', 'yaml')
  if (result.status !== 'ready') throw new Error('Expected tree')
  expect(result.nodes.at(-1)).toMatchObject({ valueKind: 'circular', path: '$.loop[0]' })
  expect(JSON.parse(serializeNodeValue(result.nodes[0]!))).toEqual({ loop: ['[Circular]'] })
  await expect(
    parseStructuredTree(`root: &x [1]\nitems: [${Array(110).fill('*x').join(', ')}]`, 'yaml')
  ).resolves.toMatchObject({
    status: 'error',
    diagnostic: { message: expect.stringMatching(/alias/i) }
  })
})

it('filters matches with their ancestors and expands matched paths in highlight mode', () => {
  const { nodes } = flattenStructuredDocs([
    { jobs: [{ service: 'Alpha' }, { service: 'Beta' }], other: true }
  ])
  const search = searchStructuredTree(nodes, 'beta')
  const collapsed = collapseTreeAtDepth(nodes, 1)
  const filter = visibleTreeNodes(nodes, collapsed, search, true)
  const highlight = visibleTreeNodes(nodes, collapsed, search, false)
  expect(filter.map((node) => node.path)).toEqual(['$', '$.jobs', '$.jobs[1]', '$.jobs[1].service'])
  expect(highlight.map((node) => node.path)).toEqual([
    '$',
    '$.jobs',
    '$.jobs[0]',
    '$.jobs[1]',
    '$.jobs[1].service',
    '$.other'
  ])
})

it.each(['', ' \n', '{}', '[]'])('shows an empty state for JSON input %j', async (input) => {
  await expect(parseStructuredTree(input, 'json')).resolves.toEqual({ status: 'empty' })
})
