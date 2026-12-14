import type { TreeNode } from './structured-tree-parser'

export function searchStructuredTree(nodes: TreeNode[], term: string) {
  const matches = new Set<number>()
  const ancestors = new Set<number>()
  if (!term) return { matches, ancestors }
  for (const node of nodes) {
    const scalar =
      node.valueKind === 'circular'
        ? '[Circular]'
        : node.childCount ||
            node.valueKind === 'object' ||
            node.valueKind === 'array' ||
            node.valueKind === 'depthLimit'
          ? ''
          : String(node.value)
    if (!node.key.toLocaleLowerCase().includes(term) && !scalar.toLocaleLowerCase().includes(term))
      continue
    matches.add(node.index)
    let parent = node.parentIndex
    while (parent !== -1 && !ancestors.has(parent)) {
      ancestors.add(parent)
      parent = nodes[parent]?.parentIndex ?? -1
    }
  }
  return { matches, ancestors }
}

export function visibleTreeNodes(
  nodes: TreeNode[],
  collapsed: Set<number>,
  search: ReturnType<typeof searchStructuredTree>,
  filter: boolean
) {
  const visible: TreeNode[] = []
  let hiddenDepth = Infinity
  for (const node of nodes) {
    if (node.depth > hiddenDepth) continue
    hiddenDepth = Infinity
    const ancestor = search.ancestors.has(node.index)
    if (filter && !ancestor && !search.matches.has(node.index)) continue
    visible.push(node)
    if (!ancestor && collapsed.has(node.index)) hiddenDepth = node.depth
  }
  return visible
}

export function collapseTreeAtDepth(nodes: TreeNode[], depth: number) {
  return new Set(
    nodes.filter((node) => node.childCount && node.depth >= depth).map((node) => node.index)
  )
}
