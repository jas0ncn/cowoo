import { ChevronDown, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { ArtifactCopyButton } from './ArtifactCopyButton'
import type { TreeNode } from './structured-tree-parser'

export function StructuredTreeRow({
  node,
  term,
  collapsed,
  selected,
  currentMatch,
  copied,
  onSelect,
  onToggle,
  onCopy
}: {
  node: TreeNode
  term: string
  collapsed: boolean
  selected: boolean
  currentMatch: boolean
  copied?: string
  onSelect(): void
  onToggle(): void
  onCopy(kind: 'path' | 'value'): void
}) {
  const { t } = useTranslation()
  const key = node.isDocRoot
    ? t('artifactPreview.document', 'Document {{number}}', {
        number: Number(node.path.match(/\d+/)?.[0]) + 1
      })
    : node.key
  const value = nodeLabel(node, t)
  return (
    <div
      className={cn(
        'group flex h-6 min-w-0 items-center border-b border-border/35 pr-1 text-xs',
        selected && 'bg-brand-soft',
        currentMatch && 'ring-1 ring-inset ring-ring'
      )}
      style={{ paddingLeft: Math.min(node.depth, 20) * 12 + 4 }}
    >
      {node.childCount > 0 ? (
        <Button
          size="icon-xs"
          variant="ghost"
          aria-expanded={!collapsed}
          aria-label={t(collapsed ? 'artifactPreview.expandNode' : 'artifactPreview.collapseNode', {
            key
          })}
          className="size-5 shrink-0"
          onClick={onToggle}
        >
          {collapsed ? <ChevronRight /> : <ChevronDown />}
        </Button>
      ) : (
        <span className="w-5 shrink-0" />
      )}
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className="min-w-0 flex-1 truncate border-l border-border/70 pl-1 text-left font-mono focus-visible:outline-ring"
      >
        <span className="artifact-tree-key">{highlight(key, term)}</span>
        <span className="text-muted-foreground">{': '}</span>
        <span className={`artifact-tree-${node.valueKind}`}>{highlight(value, term)}</span>
      </button>
      <div
        className={cn(
          'ml-auto flex shrink-0 gap-0.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
          (selected || copied?.startsWith(`${node.index}:`)) && 'opacity-100'
        )}
      >
        <ArtifactCopyButton
          label={t('artifactPreview.copyPath', 'Copy path')}
          copied={copied === `${node.index}:path`}
          onCopy={() => onCopy('path')}
        />
        <ArtifactCopyButton
          label={t('artifactPreview.copyValue', 'Copy value')}
          copied={copied === `${node.index}:value`}
          onCopy={() => onCopy('value')}
        />
      </div>
    </div>
  )
}

function nodeLabel(node: TreeNode, t: ReturnType<typeof useTranslation>['t']) {
  switch (node.valueKind) {
    case 'array':
      return t('artifactPreview.arrayInfo', '[ {{count}} items ]', { count: node.childCount })
    case 'object':
      return t('artifactPreview.objectInfo', '{ {{count}} keys }', { count: node.childCount })
    case 'circular':
      return t('artifactPreview.circular', '[Circular]')
    case 'depthLimit':
      return '[…]'
    case 'string':
      return JSON.stringify(node.value)
    default:
      return String(node.value)
  }
}

function highlight(value: string, term: string) {
  if (!term) return value
  const lower = value.toLocaleLowerCase()
  const start = lower.indexOf(term)
  if (start < 0) return value
  const parts: React.ReactNode[] = []
  let index = start
  let cursor = 0
  while (index >= 0 && parts.length < 40) {
    parts.push(value.slice(cursor, index))
    cursor = index + term.length
    parts.push(
      <mark key={index} className="bg-brand-soft text-brand-text">
        {value.slice(index, cursor)}
      </mark>
    )
    index = lower.indexOf(term, cursor)
  }
  parts.push(value.slice(cursor))
  return parts
}
