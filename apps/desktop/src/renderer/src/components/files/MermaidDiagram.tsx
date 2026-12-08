import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

type MermaidApi = (typeof import('mermaid'))['default']
type MermaidTheme = 'default' | 'dark'

const CACHE_LIMIT = 50
const cache = new Map<string, string>()
let api: MermaidApi | null = null
let apiPromise: Promise<MermaidApi> | null = null
let queue: Promise<unknown> = Promise.resolve()
let counter = 0

function currentMermaidTheme(): MermaidTheme {
  const root = document.documentElement
  switch (root.dataset.codeTheme) {
    case 'githubLight':
      return 'default'
    case 'githubDark':
    case 'oneDark':
      return 'dark'
    default:
      return root.classList.contains('dark') ? 'dark' : 'default'
  }
}

function remember(key: string, svg: string): void {
  cache.set(key, svg)
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}

async function loadMermaid(): Promise<MermaidApi> {
  if (api) return api
  apiPromise ??= import('mermaid').then((mod) => {
    api = mod.default
    api.initialize({ startOnLoad: false, securityLevel: 'strict' })
    return api
  })
  return apiPromise
}

async function renderMermaid(code: string, theme: MermaidTheme): Promise<string> {
  const key = `${theme}\u0000${code}`
  const cached = cache.get(key)
  if (cached) {
    cache.delete(key)
    cache.set(key, cached)
    return cached
  }
  const run = queue.then(async () => {
    const instance = await loadMermaid()
    instance.initialize({ startOnLoad: false, securityLevel: 'strict', theme })
    const { svg } = await instance.render(`cowoo-mermaid-${++counter}`, code)
    return svg
  })
  queue = run.catch(() => undefined)
  const svg = await run
  remember(key, svg)
  return svg
}

export function MermaidDiagram({ code }: { code: string }) {
  const { t } = useTranslation()
  const host = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [theme, setTheme] = useState<MermaidTheme>(currentMermaidTheme)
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

  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(currentMermaidTheme()))
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-code-theme']
    })
    return () => observer.disconnect()
  }, [])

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
