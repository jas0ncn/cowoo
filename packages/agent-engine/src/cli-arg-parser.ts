/** Splits a shell-style argument string into tokens without invoking a shell. */
export function splitCliArgs(raw: string): string[] {
  const args: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null
  let escaped = false

  for (const ch of raw) {
    if (escaped) {
      current += ch
      escaped = false
      continue
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true
      continue
    }
    if (quote) {
      if (ch === quote) {
        quote = null
      } else {
        current += ch
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        args.push(current)
        current = ''
      }
      continue
    }
    current += ch
  }

  if (current.length > 0) {
    args.push(current)
  }
  return args
}

/** Converts "--flag value" / "--flag=value" tokens into Claude SDK's extraArgs flag map. */
export function toSdkExtraArgsRecord(tokens: readonly string[]): Record<string, string | null> {
  const record: Record<string, string | null> = {}
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (!token || !token.startsWith('--')) {
      continue
    }
    const stripped = token.slice(2)
    const eqIndex = stripped.indexOf('=')
    if (eqIndex > 0) {
      record[stripped.slice(0, eqIndex)] = stripped.slice(eqIndex + 1)
      continue
    }
    const next = tokens[i + 1]
    if (next && !next.startsWith('-')) {
      record[stripped] = next
      i += 1
    } else {
      record[stripped] = null
    }
  }
  return record
}
