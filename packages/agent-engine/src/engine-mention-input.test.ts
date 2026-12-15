import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mentionName, mentionToken, workspaceMentions, type WorkspaceMention } from '@cowoo/shared'
import { engineMentionInput } from './engine-mention-input.js'

describe('engine mention input', () => {
  it('preserves file identity, folder kind and UTF-8 ranges while deduplicating skill inputs', () => {
    const refs: WorkspaceMention[] = [
      { kind: 'file', path: 'first/src/登录 1].ts' },
      { kind: 'file', path: 'second/src/登录 1].ts' },
      { kind: 'folder', path: 'first/src' },
      { kind: 'skill', path: '/skills/review/SKILL.md' }
    ]
    const prompt = '请检查 ' + [...refs, refs[3]!].map(mentionToken).join(' ')
    expect([...workspaceMentions(prompt)].map((x) => x.mention)).toEqual([...refs, refs[3]])
    expect(mentionName(refs[0]!)).toBe('登录 1].ts')
    const input = engineMentionInput(prompt, '/workspace')
    expect(input.codex.slice(1)).toEqual([
      { type: 'skill', name: 'review', path: resolve('/skills/review/SKILL.md') }
    ])
    const text = input.codex[0]!
    if (text.type !== 'text') throw new Error('Expected text input')
    expect(
      text.text_elements.map(({ byteRange }) =>
        Buffer.from(text.text).subarray(byteRange.start, byteRange.end).toString()
      )
    ).toEqual([
      '@first/src/登录 1].ts',
      '@second/src/登录 1].ts',
      '@first/src/',
      '[$review](/skills/review/SKILL.md)',
      '[$review](/skills/review/SKILL.md)'
    ])
  })
  it('resolves saved mount-qualified file and folder mentions from a single mount', () => {
    const prompt = [
      mentionToken({ kind: 'folder', path: 'api-2' }),
      mentionToken({ kind: 'file', path: 'api-2/src/服务.ts' })
    ].join(' ')
    expect(engineMentionInput(prompt, '/worktree/api-2', 'api-2').text).toBe('@./ @src/服务.ts')
    expect(engineMentionInput(prompt, '/workspace').text).toBe('@api-2/ @api-2/src/服务.ts')
  })
  it('preserves ordinary text and malformed references', () => {
    const text = 'Ask @Cowoo about @[file:%xx]'
    expect(engineMentionInput(text, '/workspace').text).toBe(text)
  })
  it('round-trips and expands open browser tab mentions with tab_id', () => {
    const ref: WorkspaceMention = {
      kind: 'browser',
      path: 'http://localhost:3000/dashboard',
      name: 'Local Dashboard',
      tabId: 'tab-42'
    }
    const token = mentionToken(ref)
    expect([...workspaceMentions(`Check ${token}`)].map((x) => x.mention)).toEqual([ref])
    expect(engineMentionInput(`Check ${token}`, '/workspace').text).toBe(
      'Check [Browser Tab: Local Dashboard (http://localhost:3000/dashboard) tab_id=tab-42]'
    )
  })
})

it('expands virtual thread workspace references relative to the engine cwd', () => {
  const token = mentionToken({ kind: 'file', path: '__cowoo_workspace__/design/report.md' })
  expect(engineMentionInput(token, '/workspace', 'repo').text).toBe('@design/report.md')
})
