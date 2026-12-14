type MermaidApi = (typeof import('mermaid'))['default']
export type MermaidTheme = 'default' | 'dark'

const CACHE_LIMIT = 50
const cache = new Map<string, string>()
let api: MermaidApi | null = null
let apiPromise: Promise<MermaidApi> | null = null
let queue: Promise<unknown> = Promise.resolve()
let counter = 0

export function currentMermaidTheme(): MermaidTheme {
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
    return api
  })
  return apiPromise
}

export async function renderMermaid(
  code: string,
  theme: MermaidTheme,
  { htmlLabels }: { htmlLabels?: boolean } = {}
): Promise<string> {
  const key = `${theme}\u0000${htmlLabels}\u0000${code}`
  const cached = cache.get(key)
  if (cached) {
    cache.delete(key)
    cache.set(key, cached)
    return cached
  }
  const run = queue.then(async () => {
    const instance = await loadMermaid()
    const renderId = `cowoo-mermaid-${++counter}`
    instance.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme,
      ...(htmlLabels === false ? { htmlLabels: false, flowchart: { htmlLabels: false } } : {})
    })
    try {
      const { svg } = await instance.render(renderId, code)
      remember(key, svg)
      return svg
    } finally {
      document.getElementById(renderId)?.remove()
      document.getElementById(`d${renderId}`)?.remove()
    }
  })
  queue = run.catch(() => undefined)
  return run
}

export function observeMermaidTheme(onChange: (theme: MermaidTheme) => void) {
  const observer = new MutationObserver(() => onChange(currentMermaidTheme()))
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'data-code-theme']
  })
  return () => observer.disconnect()
}
