import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { ArtifactPreviewProps } from '../file-preview-registry'
import { useDebouncedValue } from '../use-debounced-value'
import { ArtifactCopyButton } from './ArtifactCopyButton'
import { ArtifactLoading, ArtifactNoticeBar, ArtifactStatusCard } from './ArtifactStatusCard'
import { StructuredTreeToolbar } from './StructuredTreeToolbar'
import { StructuredTreeRow } from './StructuredTreeRow'
import { parseStructuredTree, serializeNodeValue, type TreeNode } from './structured-tree-parser'
import {
  collapseTreeAtDepth,
  searchStructuredTree,
  visibleTreeNodes
} from './structured-tree-search'
import { useArtifactCopy } from './use-artifact-copy'

type ParseResult = Awaited<ReturnType<typeof parseStructuredTree>>

export default function FileStructuredTreePreview(props: ArtifactPreviewProps) {
  const { t } = useTranslation()
  const { content, kind, onSwitchToSource } = props
  const [result, setResult] = useState<{ content: string; parsed: ParseResult }>()
  useEffect(() => {
    let live = true
    void parseStructuredTree(content, kind === 'yaml' ? 'yaml' : 'json').then((parsed) => {
      if (live) setResult({ content, parsed })
    })
    return () => {
      live = false
    }
  }, [content, kind])
  const parsed = result?.content === content ? result.parsed : undefined
  if (!parsed) return <ArtifactLoading>{t('files.loading')}</ArtifactLoading>
  if (parsed.status === 'empty') {
    return (
      <ArtifactStatusCard
        title={t('artifactPreview.treeEmpty', 'No structured data')}
        onSwitchToSource={onSwitchToSource}
      />
    )
  }
  if (parsed.status === 'error') {
    return (
      <ArtifactStatusCard
        title={
          kind === 'yaml'
            ? t('artifactPreview.invalidYaml', 'Invalid YAML')
            : t('artifactPreview.invalidJson', 'Invalid JSON')
        }
        diagnostic={parsed.diagnostic}
        onSwitchToSource={onSwitchToSource}
      />
    )
  }
  return <StructuredTree {...props} {...parsed} />
}

function StructuredTree({
  nodes,
  maxDepth,
  limited,
  searchInputRef,
  onSwitchToSource
}: ArtifactPreviewProps & {
  nodes: TreeNode[]
  maxDepth: number
  limited: boolean
}) {
  const { t } = useTranslation()
  const scroll = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState(true)
  const [selected, setSelected] = useState<number>()
  const [match, setMatch] = useState<number>()
  const [expandNotice, setExpandNotice] = useState(false)
  const [limitDismissed, setLimitDismissed] = useState(false)
  const [collapsed, setCollapsed] = useState(() =>
    collapseTreeAtDepth(nodes, nodes.length > 5000 || maxDepth > 30 ? 1 : 2)
  )
  const term = useDebouncedValue(query.toLocaleLowerCase(), 150)
  const search = useMemo(() => searchStructuredTree(nodes, term), [nodes, term])
  const visible = useMemo(
    () => visibleTreeNodes(nodes, collapsed, search, Boolean(term) && filter),
    [nodes, collapsed, search, term, filter]
  )
  const matchIndices = useMemo(() => Array.from(search.matches), [search])
  const matchIndex = match === undefined ? -1 : matchIndices.indexOf(match)
  const { copied, copy } = useArtifactCopy()
  const virtualizer = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scroll.current,
    estimateSize: () => 24,
    overscan: 16
  })
  const active = selected !== undefined ? nodes[selected] : undefined

  function step(delta: number) {
    if (!matchIndices.length) return
    const next =
      matchIndex < 0 && delta < 0
        ? matchIndices.length - 1
        : (matchIndex + delta + matchIndices.length) % matchIndices.length
    const node = matchIndices[next]
    const offset = visible.findIndex((item) => item.index === node)
    setMatch(node)
    if (offset >= 0) virtualizer.scrollToIndex(offset, { align: 'center' })
  }
  function toggle(node: TreeNode) {
    setCollapsed((current) => {
      const next = new Set(current)
      if (!next.delete(node.index)) next.add(node.index)
      return next
    })
  }
  function copyNode(node: TreeNode, field: 'path' | 'value') {
    void copy(`${node.index}:${field}`, field === 'path' ? node.path : serializeNodeValue(node))
  }
  return (
    <div className="@container flex h-full min-h-0 min-w-0 flex-col">
      <StructuredTreeToolbar
        inputRef={searchInputRef}
        query={query}
        onQuery={(next) => {
          setQuery(next)
          setMatch(undefined)
        }}
        filter={filter}
        onFilter={setFilter}
        matchIndex={matchIndex}
        matchCount={search.matches.size}
        searching={Boolean(term)}
        nodeCount={nodes.length}
        onStep={step}
        onExpand={() => {
          setCollapsed(nodes.length > 2000 ? collapseTreeAtDepth(nodes, 3) : new Set())
          setExpandNotice(nodes.length > 2000)
        }}
        onCollapse={() => {
          setCollapsed(collapseTreeAtDepth(nodes, 1))
          setExpandNotice(false)
        }}
      />
      {expandNotice && (
        <ArtifactNoticeBar onDismiss={() => setExpandNotice(false)}>
          {t(
            'artifactPreview.expandLimit',
            'Expanded the first three levels. Open individual branches to see more.'
          )}
        </ArtifactNoticeBar>
      )}
      {limited && !limitDismissed && (
        <ArtifactNoticeBar
          onDismiss={() => setLimitDismissed(true)}
          onSwitchToSource={onSwitchToSource}
        >
          {t('artifactPreview.treeLimit', 'This tree exceeds the preview depth or node limit.')}
        </ArtifactNoticeBar>
      )}
      <div ref={scroll} className="min-h-0 flex-1 overflow-auto">
        {visible.length ? (
          <div className="relative min-w-0" style={{ height: virtualizer.getTotalSize() }}>
            {virtualizer.getVirtualItems().map((item) => {
              const node = visible[item.index]
              if (!node) return null
              return (
                <div
                  key={node.index}
                  className="absolute inset-x-0 top-0"
                  style={{ transform: `translateY(${item.start}px)` }}
                >
                  <StructuredTreeRow
                    node={node}
                    term={search.matches.has(node.index) ? term : ''}
                    collapsed={collapsed.has(node.index) && !search.ancestors.has(node.index)}
                    selected={selected === node.index}
                    currentMatch={!filter && match === node.index}
                    copied={copied}
                    onSelect={() => setSelected(node.index)}
                    onToggle={() => toggle(node)}
                    onCopy={(field) => copyNode(node, field)}
                  />
                </div>
              )
            })}
          </div>
        ) : (
          <p className="p-4 text-center text-xs text-muted-foreground">
            {t('artifactPreview.noMatches', 'No matches')}
          </p>
        )}
      </div>
      {active && (
        <div className="flex min-h-7 shrink-0 items-center gap-1 border-t border-border bg-muted/35 px-2">
          <span
            className="max-h-20 min-w-0 flex-1 select-text overflow-auto break-all font-mono text-xs"
            title={active.path}
          >
            {active.path}
          </span>
          <ArtifactCopyButton
            label={t('artifactPreview.copyPath', 'Copy path')}
            copied={copied === `${active.index}:path`}
            onCopy={() => copyNode(active, 'path')}
          />
          <ArtifactCopyButton
            label={t('artifactPreview.copyValue', 'Copy value')}
            copied={copied === `${active.index}:value`}
            onCopy={() => copyNode(active, 'value')}
          />
        </div>
      )}
    </div>
  )
}
