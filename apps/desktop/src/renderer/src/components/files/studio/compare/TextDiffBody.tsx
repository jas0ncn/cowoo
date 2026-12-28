import { useMemo } from 'react'
import { cn } from '@/lib/class-names'
import { buildSplitDiffRows, computeLineDiff } from '../text-line-diff'

export type TextDiffDisplayMode = 'inline' | 'split'

export function TextDiffBody({
  beforeText,
  currentText,
  mode = 'inline'
}: {
  readonly beforeText: string
  readonly currentText: string
  readonly mode?: TextDiffDisplayMode
}) {
  const diff = useMemo(() => computeLineDiff(beforeText, currentText), [beforeText, currentText])
  const splitRows = useMemo(() => (mode === 'split' ? buildSplitDiffRows(diff) : []), [diff, mode])

  if (mode === 'split') {
    return (
      <div
        data-text-diff-split
        className="min-h-0 flex-1 overflow-auto font-mono text-xs leading-5"
      >
        <div className="min-w-[600px]">
          {splitRows.map((row, index) => (
            <div key={index} className="grid grid-cols-2 border-b border-border/20">
              <div
                className={cn(
                  'flex min-w-0 border-r border-border/40 px-2',
                  row.left?.kind === 'remove' && 'bg-destructive/15 text-foreground',
                  !row.left && 'bg-muted/25'
                )}
              >
                <span className="w-9 shrink-0 select-none pr-2 text-right text-[10px] text-muted-foreground tabular-nums">
                  {row.left?.lineNum ?? ''}
                </span>
                <span className="w-3.5 shrink-0 select-none font-bold opacity-70">
                  {row.left?.kind === 'remove' ? '-' : ' '}
                </span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                  {row.left?.text ?? ''}
                </span>
              </div>
              <div
                className={cn(
                  'flex min-w-0 px-2',
                  row.right?.kind === 'add' && 'bg-status-ready/15 text-foreground',
                  !row.right && 'bg-muted/25'
                )}
              >
                <span className="w-9 shrink-0 select-none pr-2 text-right text-[10px] text-muted-foreground tabular-nums">
                  {row.right?.lineNum ?? ''}
                </span>
                <span className="w-3.5 shrink-0 select-none font-bold opacity-70">
                  {row.right?.kind === 'add' ? '+' : ' '}
                </span>
                <span className="min-w-0 flex-1 whitespace-pre-wrap break-all">
                  {row.right?.text ?? ''}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div data-text-diff-inline className="min-h-0 flex-1 overflow-auto font-mono text-xs leading-5">
      {diff.map((line, index) => (
        <div
          key={index}
          className={cn(
            'flex min-w-max border-b border-border/20 px-2',
            line.kind === 'add' && 'bg-status-ready/15 text-foreground',
            line.kind === 'remove' && 'bg-destructive/15 text-foreground'
          )}
        >
          <span className="w-10 shrink-0 select-none pr-2 text-right text-[10px] text-muted-foreground tabular-nums">
            {line.oldLine ?? ''}
          </span>
          <span className="w-10 shrink-0 select-none pr-2 text-right text-[10px] text-muted-foreground tabular-nums">
            {line.newLine ?? ''}
          </span>
          <span className="w-4 shrink-0 select-none font-bold opacity-70">
            {line.kind === 'add' ? '+' : line.kind === 'remove' ? '-' : ' '}
          </span>
          <span className="whitespace-pre">{line.text}</span>
        </div>
      ))}
    </div>
  )
}
