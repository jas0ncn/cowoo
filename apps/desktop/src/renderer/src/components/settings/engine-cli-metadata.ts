export function engineVersionLabel(output: string | null): string | undefined {
  return output?.match(/\bv?(\d+(?:\.\d+)+(?:[-+][\w.-]+)*)\b/i)?.[1]
}

export function formatEnvLines(env: Readonly<Record<string, string>>): string {
  return Object.entries(env)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')
}

export function parseEnvLines(text: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      continue
    }
    const eqIndex = trimmed.indexOf('=')
    if (eqIndex <= 0) {
      continue
    }
    const key = trimmed.slice(0, eqIndex).trim()
    const value = trimmed.slice(eqIndex + 1).trim()
    if (key) {
      result[key] = value
    }
  }
  return result
}

export function formatEngineExecutablePath(path: string, macHomeDirectory?: string): string {
  const home = macHomeDirectory?.replace(/\/+$/, '')
  if (!home?.startsWith('/')) return path
  if (path === home) return '~'
  if (path.startsWith(`${home}/`) && !path.split('/').includes('..')) {
    return `~${path.slice(home.length)}`
  }
  return path
}
