const CJK_PATTERN = /[\u3400-\u9FFF\uF900-\uFAFF]/
const PLACEHOLDER_PREFIX = '\uE000COWOO_CODE_'
const PLACEHOLDER_SUFFIX = '\uE001'

export const DEFAULT_WEIXIN_SOFT_CHUNK_LIMIT = 3_500
export const DEFAULT_WEIXIN_HARD_CHUNK_LIMIT = 4_000
export const DEFAULT_WEIXIN_MAX_CHUNKS = 5
export const WEIXIN_TRUNCATION_SUFFIX = '\n… (Full response available in Cowoo Desktop)'

function restoreCodeTokens(text: string, tokens: readonly string[]): string {
  return text.replace(
    /\uE000COWOO_CODE_(\d+)\uE001/g,
    (_, idx: string) => tokens[Number(idx)] ?? ''
  )
}

/**
 * Filters Markdown to what WeChat ClawBot renders cleanly:
 * - Protects fenced code blocks and inline code.
 * - Strips inline Markdown images `![alt](url)`.
 * - Strips H5/H6 heading hashes (`##### ` / `###### `) while preserving heading text.
 * - Converts CJK bold-italics (`***中文***`) to bold (`**中文**`).
 * - Strips CJK italics (`*中文*` / `_中文_`) to plain text while preserving English italics & bold.
 */
export function filterWeixinMarkdown(input: string): string {
  if (!input) return ''

  const tokens: string[] = []
  const stash = (segment: string): string => {
    const id = tokens.length
    tokens.push(segment)
    return `${PLACEHOLDER_PREFIX}${id}${PLACEHOLDER_SUFFIX}`
  }

  // 1. Protect fenced code blocks first (multiline ```...```).
  let masked = input.replace(/(^|\n)(```[^\n]*\n[\s\S]*?\n```(?=\n|$))/g, (_m, lead, block) => {
    return `${lead}${stash(block)}`
  })

  // 2. Protect inline code spans (`...`).
  masked = masked.replace(/(`+)(?!`)([\s\S]*?)\1/g, (match) => stash(match))

  // 3. Strip inline Markdown images ![alt](url).
  masked = masked.replace(/!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)/g, '')

  // 4. Strip H5/H6 heading prefixes while keeping text.
  masked = masked.replace(/^(#{5,6})[ \t]+/gm, '')

  // 5. Replace ***...*** containing CJK with **...**.
  masked = masked.replace(/\*\*\*([^*\n]+?)\*\*\*/g, (match, inner: string) => {
    return CJK_PATTERN.test(inner) ? `**${inner}**` : match
  })
  masked = masked.replace(/___([^_\n]+?)___/g, (match, inner: string) => {
    return CJK_PATTERN.test(inner) ? `__${inner}__` : match
  })

  // 6. Strip single *...* or _..._ italics containing CJK (do not touch **bold** or __bold__).
  masked = masked.replace(/(?<!\*)\*(?!\*)([^*\n]+?)(?<!\*)\*(?!\*)/g, (match, inner: string) => {
    return CJK_PATTERN.test(inner) ? inner : match
  })
  masked = masked.replace(/(?<!_)_(?!_)([^_\n]+?)(?<!_)_(?!_)/g, (match, inner: string) => {
    return CJK_PATTERN.test(inner) ? inner : match
  })

  return restoreCodeTokens(masked, tokens)
}

export interface WeixinChunkOptions {
  readonly softLimit?: number
  readonly hardLimit?: number
  readonly maxChunks?: number
  readonly truncationSuffix?: string
}

function trackOpenFence(text: string): string | null {
  let openFenceLang: string | null = null
  const lines = text.split('\n')
  for (const line of lines) {
    const match = /^```([^\s`]*)\s*$/.exec(line)
    if (!match) continue
    if (openFenceLang === null) {
      openFenceLang = match[1] ?? ''
    } else {
      openFenceLang = null
    }
  }
  return openFenceLang
}

function findSplitIndex(remaining: string, softLimit: number, hardLimit: number): number {
  const windowLimit = Math.min(remaining.length, softLimit)
  const hardWindow = Math.min(remaining.length, hardLimit)

  const paraBreak = remaining.lastIndexOf('\n\n', windowLimit)
  if (paraBreak > Math.floor(softLimit * 0.35)) {
    return paraBreak + 2
  }

  const lineBreak = remaining.lastIndexOf('\n', windowLimit)
  if (lineBreak > Math.floor(softLimit * 0.35)) {
    return lineBreak + 1
  }

  const hardLineBreak = remaining.lastIndexOf('\n', hardWindow)
  if (hardLineBreak > Math.floor(softLimit * 0.5)) {
    return hardLineBreak + 1
  }

  const spaceBreak = remaining.lastIndexOf(' ', hardWindow)
  if (spaceBreak > Math.floor(softLimit * 0.5)) {
    return spaceBreak + 1
  }

  return hardWindow
}

/**
 * Splits text into WeChat-safe chunks (<= hardLimit, max maxChunks),
 * preserving fenced code blocks across splits.
 */
export function chunkWeixinText(text: string, options: WeixinChunkOptions = {}): string[] {
  const trimmed = text.trim()
  if (!trimmed) return []

  const hardLimit = Math.max(64, options.hardLimit ?? DEFAULT_WEIXIN_HARD_CHUNK_LIMIT)
  const softLimit = Math.min(
    hardLimit,
    Math.max(32, options.softLimit ?? DEFAULT_WEIXIN_SOFT_CHUNK_LIMIT)
  )
  const maxChunks = Math.max(1, options.maxChunks ?? DEFAULT_WEIXIN_MAX_CHUNKS)
  const truncationSuffix = options.truncationSuffix ?? WEIXIN_TRUNCATION_SUFFIX

  if (trimmed.length <= hardLimit) {
    return [trimmed]
  }

  const chunks: string[] = []
  let remaining = trimmed
  const fenceClose = '\n```'

  while (remaining.length > 0 && chunks.length < maxChunks) {
    const isLastAllowedChunk = chunks.length === maxChunks - 1

    if (remaining.length <= hardLimit) {
      chunks.push(remaining)
      remaining = ''
      break
    }

    if (isLastAllowedChunk) {
      const budget = Math.max(0, hardLimit - truncationSuffix.length - fenceClose.length)
      let cut = remaining.slice(0, budget)
      const openFence = trackOpenFence(cut)
      if (openFence !== null) {
        cut = cut.trimEnd() + fenceClose
      } else {
        // We didn't need fenceClose, so we can use up to hardLimit - truncationSuffix.length.
        const fullBudget = Math.max(0, hardLimit - truncationSuffix.length)
        const expanded = remaining.slice(0, fullBudget)
        if (trackOpenFence(expanded) === null) {
          cut = expanded.trimEnd()
        } else {
          cut = cut.trimEnd()
        }
      }
      chunks.push(`${cut}${truncationSuffix}`)
      remaining = ''
      break
    }

    // Reserve room for fence closing just in case this split lands inside a code fence.
    const safeHardLimit = Math.max(32, hardLimit - fenceClose.length)
    const safeSoftLimit = Math.min(softLimit, safeHardLimit)
    const splitAt = findSplitIndex(remaining, safeSoftLimit, safeHardLimit)

    let piece = remaining.slice(0, splitAt)
    let rest = remaining.slice(splitAt)

    const openFence = trackOpenFence(piece)
    if (openFence !== null) {
      piece = `${piece.replace(/\n$/, '')}${fenceClose}`
      rest = `\`\`\`${openFence}\n${rest.replace(/^\n/, '')}`
    } else {
      piece = piece.trimEnd()
      rest = rest.trimStart()
    }

    if (piece.length > 0) {
      chunks.push(piece)
    }
    remaining = rest
  }

  return chunks
}
