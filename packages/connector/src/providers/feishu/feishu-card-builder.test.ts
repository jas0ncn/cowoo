import { describe, expect, it } from 'vitest'
import {
  buildFeishuInteractiveCard,
  FEISHU_CARD_MAX_BYTES,
  FEISHU_CARD_MAX_PATCH_AGE_MS,
  fitFeishuCardContent,
  isCardWithinPatchAge,
  truncateDesktopPromptQuote
} from './feishu-card-builder.js'

describe('feishu-card-builder', () => {
  it('renders desktop quote header and speaker fallback prefix cleanly', () => {
    const cardJson = buildFeishuInteractiveCard({
      markdown: 'Investigated the reconnect timer.',
      desktopQuote: truncateDesktopPromptQuote('Fix   wake-up   refresh\nbug'),
      speakerFallbackName: 'BE'
    })
    const parsed = JSON.parse(cardJson) as {
      elements: Array<{ tag: string; content?: string; elements?: Array<{ content: string }> }>
    }

    expect(parsed.elements[0]?.tag).toBe('note')
    expect(parsed.elements[0]?.elements?.[0]?.content).toBe(
      '💻 From Desktop: Fix wake-up refresh bug'
    )
    expect(parsed.elements[1]?.tag).toBe('markdown')
    expect(parsed.elements[1]?.content).toContain('**🤖 @BE**')
    expect(parsed.elements[1]?.content).toContain('Investigated the reconnect timer.')
  })

  it('truncates oversized markdown within the 26 KB budget and flags .md attachment overflow', () => {
    const hugeMarkdown = Array.from({ length: 600 }, (_, i) => `Line ${i}: ${'x'.repeat(80)}`).join(
      '\n'
    )
    const fitted = fitFeishuCardContent({
      markdown: hugeMarkdown,
      speakerFallbackName: 'Developer'
    })

    expect(fitted.truncated).toBe(true)
    expect(fitted.overflowMarkdown).toBe(hugeMarkdown)
    expect(Buffer.byteLength(fitted.cardJson, 'utf8')).toBeLessThanOrEqual(FEISHU_CARD_MAX_BYTES)
    expect(fitted.cardJson).toContain('Full response attached as .md')
  })

  it('enforces the 13.5-day patch age safety cutoff', () => {
    const createdAt = 1_700_000_000_000
    expect(isCardWithinPatchAge(createdAt, createdAt + FEISHU_CARD_MAX_PATCH_AGE_MS - 1000)).toBe(
      true
    )
    expect(isCardWithinPatchAge(createdAt, createdAt + FEISHU_CARD_MAX_PATCH_AGE_MS + 1000)).toBe(
      false
    )
  })
})
