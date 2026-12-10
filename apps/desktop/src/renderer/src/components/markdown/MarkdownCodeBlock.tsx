import { Check, CircleAlert, Copy } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ExtraProps } from 'react-markdown'
import { Button } from '@/components/ui/button'

export function MarkdownCodeBlock({ children, node }: ExtraProps & { children?: ReactNode }) {
  const { t } = useTranslation()
  const codeBlock = useRef<HTMLPreElement>(null)
  const [feedback, setFeedback] = useState<'copied' | 'failed' | null>(null)

  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(null), 1500)
    return () => window.clearTimeout(timer)
  }, [feedback])

  if (!node?.children.some((child) => child.type === 'element' && child.tagName === 'code')) {
    return <pre>{children}</pre>
  }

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
      <pre ref={codeBlock}>{children}</pre>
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
      <span role="status" className="sr-only">
        {status}
      </span>
    </div>
  )
}
