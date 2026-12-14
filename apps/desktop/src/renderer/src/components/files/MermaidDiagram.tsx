import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { currentMermaidTheme, observeMermaidTheme, renderMermaid } from './mermaid-renderer'

export function MermaidDiagram({ code }: { code: string }) {
  const { t } = useTranslation()
  const host = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [theme, setTheme] = useState(currentMermaidTheme)
  const [svg, setSvg] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const element = host.current
    if (!element) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return
        observer.disconnect()
        setVisible(true)
      },
      { rootMargin: '200px' }
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => observeMermaidTheme(setTheme), [])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    renderMermaid(code, theme).then(
      (result) => {
        if (cancelled) return
        setSvg(result)
        setFailed(false)
      },
      () => {
        if (!cancelled) setFailed(true)
      }
    )
    return () => {
      cancelled = true
    }
  }, [visible, code, theme])

  return (
    <div ref={host} className="mermaid-diagram my-2 overflow-x-auto">
      {svg && !failed ? (
        <div dangerouslySetInnerHTML={{ __html: svg }} />
      ) : (
        <>
          <pre>
            <code>{code}</code>
          </pre>
          {failed && (
            <p className="mt-1 text-xs text-destructive">
              {t('files.mermaidError', 'Unable to render this diagram.')}
            </p>
          )}
        </>
      )}
    </div>
  )
}
