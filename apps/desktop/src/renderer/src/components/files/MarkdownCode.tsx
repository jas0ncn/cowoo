import { LanguageDescription } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { classHighlighter, highlightTree } from '@lezer/highlight'
import { useMemo, useEffect, useRef, useState, type ReactNode } from 'react'

export function MarkdownCode({
  text,
  language,
  firstLine
}: {
  text: string
  language: string
  firstLine?: number
}) {
  const element = useRef<HTMLElement>(null)
  const [tokens, setTokens] = useState<{ from: number; to: number; classes: string }[]>([])
  useEffect(() => {
    if (!language) {
      return
    }
    const description = LanguageDescription.matchLanguageName(languages, language)
    if (!element.current || !description) return
    let current = true
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        observer.disconnect()
        void description
          .load()
          .then(({ language: syntax }) => {
            if (!current) return
            const parts: typeof tokens = []
            highlightTree(syntax.parser.parse(text), classHighlighter, (from, to, classes) => {
              parts.push({ from, to, classes })
            })
            setTokens(parts)
          })
          .catch(() => {})
      },
      { rootMargin: '150px' }
    )
    observer.observe(element.current)
    return () => {
      current = false
      observer.disconnect()
    }
  }, [text, language])
  const content = useMemo(() => {
    if (!tokens.length && firstLine == null) {
      return text
    }
    let token = 0
    let offset = 0
    return (text.match(/[^\n]*\n|[^\n]+$/g) ?? []).map((line, index) => {
      const parts: ReactNode[] = []
      const end = offset + line.length
      while (offset < end) {
        const next = tokens[token]
        if (!next || next.from > offset) {
          const stop = Math.min(next?.from ?? end, end)
          parts.push(text.slice(offset, stop))
          offset = stop
        } else {
          const stop = Math.min(next.to, end)
          parts.push(
            <span key={offset} className={next.classes}>
              {text.slice(offset, stop)}
            </span>
          )
          offset = stop
          if (offset === next.to) {
            token++
          }
        }
      }
      return (
        <span key={index} data-source-line={firstLine == null ? undefined : firstLine + index}>
          {parts}
        </span>
      )
    })
  }, [text, tokens, firstLine])
  return <code ref={element}>{content}</code>
}
