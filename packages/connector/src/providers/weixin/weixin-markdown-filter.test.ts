import { describe, expect, it } from 'vitest'
import {
  WEIXIN_TRUNCATION_SUFFIX,
  chunkWeixinText,
  filterWeixinMarkdown
} from './weixin-markdown-filter.js'

describe('weixin-markdown-filter', () => {
  it('strips CJK italics, converts CJK bold-italics to bold, removes H5/H6 & images, and protects code', () => {
    const input = [
      '##### 五级标题',
      '###### Six Level',
      '普通 *中文斜体* 和 _另一段中文_ 以及 ***加粗斜体中文***。',
      'English *italic* and **中文粗体** stay intact.',
      'Image ![preview](https://example.com/a.png) removed.',
      'Inline `*代码内中文* ![x](y)` protected.',
      '```ts',
      '// *代码块中文* ##### heading ![img](url)',
      'const x = "*中文*"',
      '```'
    ].join('\n')

    const filtered = filterWeixinMarkdown(input)

    expect(filtered).toContain('五级标题')
    expect(filtered).not.toContain('##### 五级标题')
    expect(filtered).toContain('Six Level')
    expect(filtered).not.toContain('###### Six Level')
    expect(filtered).toContain('普通 中文斜体 和 另一段中文 以及 **加粗斜体中文**。')
    expect(filtered).toContain('English *italic* and **中文粗体** stay intact.')
    expect(filtered).toContain('Image  removed.')
    expect(filtered).toContain('Inline `*代码内中文* ![x](y)` protected.')
    expect(filtered).toContain('// *代码块中文* ##### heading ![img](url)')
    expect(filtered).toContain('const x = "*中文*"')
  })

  it('chunks long text within hardLimit, preserves fenced code blocks across splits, and caps at 5 chunks', () => {
    const codeLines = Array.from({ length: 120 }, (_, i) => `const line_${i} = ${i};`).join('\n')
    const fenced = `Intro\n\n\`\`\`ts\n${codeLines}\n\`\`\`\n\nOutro`
    const chunks = chunkWeixinText(fenced, { softLimit: 350, hardLimit: 400, maxChunks: 5 })

    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.length).toBeLessThanOrEqual(5)
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(400)
      const fenceCount = (chunk.match(/^```/gm) ?? []).length
      expect(fenceCount % 2).toBe(0)
    }

    // Overflow beyond 5 chunks appends truncation suffix within hardLimit
    const huge = Array.from({ length: 200 }, (_, i) => `Paragraph ${i}: ${'x'.repeat(120)}`).join(
      '\n\n'
    )
    const capped = chunkWeixinText(huge, { softLimit: 350, hardLimit: 400, maxChunks: 5 })
    expect(capped).toHaveLength(5)
    expect(capped[4]?.endsWith(WEIXIN_TRUNCATION_SUFFIX)).toBe(true)
    for (const chunk of capped) {
      expect(chunk.length).toBeLessThanOrEqual(400)
    }
  })
})
