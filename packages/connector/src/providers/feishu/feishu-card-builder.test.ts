import { describe, expect, it } from 'vitest'
import {
  buildFeishuInteractiveCard,
  FEISHU_CARD_MAX_BYTES,
  FEISHU_CARD_MAX_PATCH_AGE_MS,
  fitFeishuCardContent,
  isCardWithinPatchAge,
  truncateDesktopPromptQuote
} from './feishu-card-builder.js'

import { parseFeishuMessageContent } from './feishu-inbound-parser.js'

function parseCard(cardJson: string) {
  return JSON.parse(cardJson) as {
    schema: string
    config: unknown
    body: {
      direction: string
      elements: Array<{
        tag: string
        content?: string
        text_size?: string
        rows?: Record<string, string>[]
      }>
    }
  }
}

describe('feishu-card-builder', () => {
  it('renders desktop quote header and speaker fallback prefix cleanly', () => {
    const card = parseCard(
      buildFeishuInteractiveCard({
        markdown: 'Investigated the reconnect timer.',
        desktopQuote: truncateDesktopPromptQuote('Fix   wake-up   refresh\nbug'),
        speakerFallbackName: 'BE',
        footerNote: 'Finished *locally*'
      })
    )

    expect(card.schema).toBe('2.0')
    expect(card.config).toEqual({ update_multi: true, width_mode: 'fill' })
    expect(card.body).toEqual({
      direction: 'vertical',
      elements: [
        {
          tag: 'markdown',
          text_size: 'notation',
          content: '💻 From Desktop: Fix wake-up refresh bug'
        },
        { tag: 'markdown', content: '**🤖 @BE**' },
        { tag: 'markdown', content: 'Investigated the reconnect timer.' },
        { tag: 'markdown', text_size: 'notation', content: 'Finished \\*locally\\*' }
      ]
    })
  })

  it('promotes only six H1 and H2 headings and bolds smaller or excess headings', () => {
    const markdown = [
      '# H1',
      '## H2',
      '### H3',
      '#### H4',
      '##### H5',
      '###### H6',
      '# A',
      '## B',
      '# C',
      '## D',
      '## Excess',
      'Following paragraph'
    ].join('\n')
    const { elements } = parseCard(buildFeishuInteractiveCard({ markdown })).body

    expect(
      elements
        .filter((element) => element.text_size === 'heading-2')
        .map((element) => element.content)
    ).toEqual(['H1', 'H2', 'A', 'B', 'C', 'D'])
    expect(elements[2]?.content).toBe('**H3**\n\n**H4**\n\n**H5**\n\n**H6**')
    expect(elements.at(-1)?.content).toContain('**Excess**')
  })

  it('renders native tables, falls back after five, and includes table text in card reads', () => {
    const table = '| Item | Value |\n| --- | --- |\n| a \\| b | **yes** |'
    const markdown = [table, table, table, table, table, table.replace('**yes**', 'sixth')].join(
      '\n\n'
    )
    const card = buildFeishuInteractiveCard({ markdown, headerTitle: 'Results' })
    const { elements } = parseCard(card).body

    expect(elements.filter((element) => element.tag === 'table')).toHaveLength(5)
    expect(elements[0]).toMatchObject({
      row_height: 'auto',
      row_max_height: '300px',
      columns: [
        { name: 'c0', display_name: 'Item', data_type: 'lark_md' },
        { name: 'c1', display_name: 'Value', data_type: 'lark_md' }
      ],
      rows: [{ c0: 'a | b', c1: '**yes**' }]
    })
    expect(elements[5]?.content).toBe('Item · Value\na | b · sixth')
    expect(parseFeishuMessageContent('interactive', card).rawText).toBe(
      'Results\nItem | Value\na | b | **yes**\nItem · Value\na | b · sixth'
    )
  })

  it('lifts nested fences, closes unfinished fences, and preserves literal code', () => {
    const markdown = [
      '1. List context',
      '   ```ts',
      '   // ## literal',
      '   ',
      '   // ![keep](path)',
      '   ```',
      '',
      '   Continued after the code.',
      '   Still in the list item.',
      '2. Next item',
      '',
      '> Quoted context',
      '> ```sh',
      '> echo https://example.com/a_b~c',
      '> ```',
      '',
      '\\`\\`\\`js',
      'const ok = true',
      '\\`\\`\\`',
      'After the escaped fence',
      '~~~',
      '\\`\\`\\`',
      '### still code'
    ].join('\n')
    const { elements } = parseCard(buildFeishuInteractiveCard({ markdown })).body

    expect(elements.map(({ content }) => content)).toEqual([
      '1. List context',
      '```ts\n// ## literal\n\n// ![keep](path)\n```',
      'Continued after the code.\nStill in the list item.\n2. Next item\n\n> Quoted context',
      '```sh\necho https://example.com/a_b~c\n```',
      '```js\nconst ok = true\n```',
      'After the escaped fence',
      '```\n\\`\\`\\`\n### still code\n```'
    ])
  })

  it('repairs adjacent CJK bold and protects links and image keys outside literal code', () => {
    const markdown = [
      '**说明：**正文',
      '([open](https://example.com/a_b~c(x))) https://example.com/a_b~c(x).',
      '![remote](https://example.com/a.png) ![local](file.png) ![valid](img_v3_key-123)',
      'https://example.com/_section_/metrics **https://example.com/other~path**',
      '[![nested](file.png)](https://example.com/plain)',
      '`**说明：**正文 ![literal](local.png) https://example.com/a_b~c(x)`'
    ].join('\n\n')
    const [{ content } = {}] = parseCard(buildFeishuInteractiveCard({ markdown })).body.elements

    expect(content).toBe(
      [
        '**说明**：正文',
        '([open](https://example.com/a_b~c%28x%29)) [example.com/…](https://example.com/a_b~c%28x%29).',
        'remote local ![valid](img_v3_key-123)',
        '[example.com/…](https://example.com/_section_/metrics) **[example.com/…](https://example.com/other~path)**',
        '[nested](https://example.com/plain)',
        '`**说明：**正文 ![literal](local.png) https://example.com/a_b~c(x)`'
      ].join('\n\n')
    )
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
    const preview = parseCard(fitted.cardJson).body.elements[1]?.content ?? ''
    expect(hugeMarkdown.startsWith(preview + '\n')).toBe(true)
    expect(preview.length).toBeGreaterThan(25_000)
  })

  it('keeps code fences atomic and accounts for multibyte text and escaped JSON', () => {
    const code = '```ts\nconst value = "测试"\n```'
    const markdown = `# Result\n\n${code}\n\n${'"测试\n'.repeat(8000)}`
    const { cardJson, overflowMarkdown } = fitFeishuCardContent({ markdown, footerNote: 'Done' })
    expect(overflowMarkdown).toBe(markdown)
    expect(Buffer.byteLength(cardJson)).toBeLessThanOrEqual(FEISHU_CARD_MAX_BYTES)
    expect(parseCard(cardJson).body.elements[1]?.content).toBe(code)
    expect(cardJson).toContain('Done · Full response attached as .md')

    const small = fitFeishuCardContent({ markdown, desktopQuote: 'X'.repeat(50_000) }, 240)
    expect(Buffer.byteLength(small.cardJson)).toBeLessThanOrEqual(240)
    expect(
      parseCard(small.cardJson).body.elements.every((element) => !element.content?.includes('```'))
    ).toBe(true)
    expect(small.overflowMarkdown).toBe(markdown)
  })

  it('sanitizes structured mention tags in desktop prompt quotes and card markdown while preserving code', () => {
    expect(
      truncateDesktopPromptQuote('<mention>@Lead</mention> why did it stop? <mention>@QA<mention>')
    ).toBe('@Lead why did it stop? @QA')
    expect(truncateDesktopPromptQuote('<mention>@Lead</mention> short text', 16)).toBe(
      '@Lead short text'
    )
    expect(truncateDesktopPromptQuote('<mention>@Lead</mention> short text', 15)).toBe(
      '@Lead short te…'
    )
    expect(
      truncateDesktopPromptQuote('<mention>@Lead</mention> keep `<mention>@QA</mention>` literal')
    ).toBe('@Lead keep `<mention>@QA</mention>` literal')

    const card = parseCard(
      buildFeishuInteractiveCard({
        desktopQuote: '<mention>@Lead</mention> check status',
        markdown:
          '<mention>@Developer</mention> please fix `<mention>@QA</mention>`\n\n```md\n<mention>@Lead</mention>\n```'
      })
    )
    expect(card.body.elements[0]?.content).toBe('💻 From Desktop: @Lead check status')
    expect(card.body.elements[1]?.content).toBe('@Developer please fix `<mention>@QA</mention>`')
    expect(card.body.elements[2]?.content).toBe('```md\n<mention>@Lead</mention>\n```')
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
