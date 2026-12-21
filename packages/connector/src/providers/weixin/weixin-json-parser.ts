const UINT64_KEYS = new Set(['message_id', 'msg_id', 'svr_id'])

function isJsonWhitespace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n'
}

function isDigit(ch: string): boolean {
  return ch >= '0' && ch <= '9'
}

/**
 * State-machine JSON pre-scanner that quotes bare uint64 numeric values for
 * `message_id`, `msg_id`, and `svr_id` outside JSON string literals before `JSON.parse`.
 * Prevents IEEE-754 precision loss on 64-bit WeChat server IDs without touching message text.
 */
export function quoteWeixinUint64Ids(rawText: string): string {
  const len = rawText.length
  let out = ''
  let i = 0

  while (i < len) {
    const ch = rawText[i]!
    if (ch !== '"') {
      out += ch
      i += 1
      continue
    }

    const start = i
    i += 1
    let keyContent = ''
    let hasEscape = false
    while (i < len) {
      const c = rawText[i]!
      if (c === '\\') {
        hasEscape = true
        i += 2
        continue
      }
      if (c === '"') {
        i += 1
        break
      }
      if (!hasEscape && keyContent.length < 16) {
        keyContent += c
      }
      i += 1
    }

    out += rawText.slice(start, i)

    if (hasEscape || !UINT64_KEYS.has(keyContent)) {
      continue
    }

    // Check if this string token is a JSON object property key followed by `:` and a bare integer.
    let wsEnd = i
    while (wsEnd < len && isJsonWhitespace(rawText[wsEnd]!)) wsEnd += 1
    if (wsEnd >= len || rawText[wsEnd] !== ':') {
      continue
    }

    let valStart = wsEnd + 1
    while (valStart < len && isJsonWhitespace(rawText[valStart]!)) valStart += 1
    if (valStart >= len || !isDigit(rawText[valStart]!)) {
      continue
    }

    let valEnd = valStart
    while (valEnd < len && isDigit(rawText[valEnd]!)) valEnd += 1

    // Ensure it is an integer literal (not a float or scientific notation).
    const nextChar = rawText[valEnd]
    if (nextChar === '.' || nextChar === 'e' || nextChar === 'E') {
      continue
    }

    out += rawText.slice(i, valStart)
    out += `"${rawText.slice(valStart, valEnd)}"`
    i = valEnd
  }

  return out
}

export function parseWeixinApiJson<T>(rawText: string): T {
  const sanitized = quoteWeixinUint64Ids(rawText)
  return JSON.parse(sanitized) as T
}
