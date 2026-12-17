import { Check, ChevronDown, CircleAlert, Copy } from 'lucide-react'
import { isValidElement, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExtraProps } from 'react-markdown'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'

export const CHAT_CODE_BLOCK_MAX_LINES = 10

function extractCodeText(children: ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') return String(children)
  if (Array.isArray(children)) return children.map(extractCodeText).join('')
  if (isValidElement<{ children?: ReactNode }>(children))
    return extractCodeText(children.props.children)
  return ''
}

export function MarkdownCodeBlock({
  children,
  node,
  maxLines
}: ExtraProps & { children?: ReactNode; maxLines?: number }) {
  const { t } = useTranslation()
  const codeBlock = useRef<HTMLPreElement>(null)
  const [feedback, setFeedback] = useState<'copied' | 'failed' | null>(null)
  const [expanded, setExpanded] = useState(false)

  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(null), 1500)
    return () => window.clearTimeout(timer)
  }, [feedback])

  if (!node?.children.some((child) => child.type === 'element' && child.tagName === 'code')) {
    return <pre>{children}</pre>
  }

  const codeText = extractCodeText(children).replace(/\n$/, '')
  const lineCount = codeText ? codeText.split('\n').length : 0
  const collapsible = maxLines != null && lineCount > maxLines
  const collapsed = collapsible && !expanded

  const copyLabel = t('workspace.copyCode', 'Copy code')
  const status =
    feedback === 'copied'
      ? t('workspace.copiedMarkdown', 'Copied')
      : feedback === 'failed'
        ? t('workspace.copyCodeFailed', 'Could not copy code')
        : ''
  const Icon = feedback === 'copied' ? Check : feedback === 'failed' ? CircleAlert : Copy

  async function copyCode() {
    if (!codeBlock.current) return
    // Markdown adds a final newline to the rendered code element.
    const code = (codeBlock.current.textContent ?? '').replace(/\n$/, '')
    try {
      await navigator.clipboard.writeText(code)
      setFeedback('copied')
    } catch {
      setFeedback('failed')
    }
  }

  return (
    <div className="markdown-code-block relative min-w-0">
      <pre
        ref={codeBlock}
        style={
          collapsed
            ? {
                maxHeight: `calc(${maxLines} * 1.55em + 1.5rem + 2px)`,
                overflowY: 'hidden'
              }
            : undefined
        }
      >
        {children}
      </pre>
      <Button
        size="icon-sm"
        variant="ghost"
        className="absolute right-2.5 top-2.5 select-none"
        aria-label={copyLabel}
        title={status || copyLabel}
        onClick={() => void copyCode()}
      >
        <Icon className="size-3.5" aria-hidden="true" />
      </Button>
      {collapsible && (
        <div className="mt-1 flex justify-end">
          <Button
            size="xs"
            variant="ghost"
            aria-expanded={expanded}
            className="gap-1 select-none"
            onClick={() => setExpanded((value) => !value)}
          >
            {t(
              expanded ? 'workspace.collapseCodeBlock' : 'workspace.expandCodeBlock',
              expanded ? 'Collapse' : 'Expand'
            )}
            <ChevronDown
              className={cn('size-3 transition-transform', expanded && 'rotate-180')}
              aria-hidden="true"
            />
          </Button>
        </div>
      )}
      <span role="status" className="sr-only">
        {status}
      </span>
    </div>
  )
}
