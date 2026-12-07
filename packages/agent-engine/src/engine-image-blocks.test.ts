import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildAcpPromptBlocks, buildClaudePromptInput } from './engine-image-blocks.js'

describe('engine-image-blocks', () => {
  it('preserves exact attachment order for both Claude SDK and ACP prompts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cowoo-img-order-'))
    try {
      const firstPath = join(dir, 'first.png')
      const secondPath = join(dir, 'second.jpg')
      const firstBytes = Buffer.from('image-one')
      const secondBytes = Buffer.from('image-two')
      await writeFile(firstPath, firstBytes)
      await writeFile(secondPath, secondBytes)

      const images = [
        { name: 'first.png', mimeType: 'image/png' as const, path: firstPath },
        { name: 'second.jpg', mimeType: 'image/jpeg' as const, path: secondPath }
      ]

      const claudePrompt = await buildClaudePromptInput('Compare image 1 and image 2', images, 's1')
      expect(typeof claudePrompt).not.toBe('string')
      const claudeMessages = []
      if (typeof claudePrompt !== 'string') {
        for await (const msg of claudePrompt) {
          claudeMessages.push(msg)
        }
      }
      expect(claudeMessages).toHaveLength(1)
      expect(claudeMessages[0]!.message.content).toEqual([
        {
          type: 'image',
          source: { type: 'base64', media_type: 'image/png', data: firstBytes.toString('base64') }
        },
        {
          type: 'image',
          source: { type: 'base64', media_type: 'image/jpeg', data: secondBytes.toString('base64') }
        },
        { type: 'text', text: 'Compare image 1 and image 2' }
      ])

      const acpBlocks = await buildAcpPromptBlocks('Compare image 1 and image 2', images)
      expect(acpBlocks).toEqual([
        { type: 'image', mimeType: 'image/png', data: firstBytes.toString('base64') },
        { type: 'image', mimeType: 'image/jpeg', data: secondBytes.toString('base64') },
        { type: 'text', text: 'Compare image 1 and image 2' }
      ])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
