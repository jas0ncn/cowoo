import { structuredAgentMentions } from '@cowoo/shared'
import { describe, expect, it } from 'vitest'
import { formatMessageMarkdownForCopy } from './message-copy-markdown'

const CONTEXT = {
  project: {
    repos: [{ name: 'cowoo', path: '/Users/jason/mindsurge/cowoo', isGit: true }]
  },
  thread: {
    workspaceMode: 'local' as const,
    worktrees: []
  }
}

describe('message copy markdown formatting', () => {
  it('strips both <mention>@Name<mention> and <mention>@Name</mention> tags to plain @Name', () => {
    const raw =
      '<mention>@Lead</mention> check with <mention>@Developer</mention> and <mention>@FE<mention>'
    expect(structuredAgentMentions(raw).map((m) => m.name)).toEqual(['Lead', 'Developer', 'FE'])
    expect(formatMessageMarkdownForCopy(raw, CONTEXT)).toBe('@Lead check with @Developer and @FE')
  })

  it('converts file, folder, skill, and browser mentions into standard markdown links with absolute paths', () => {
    const raw = [
      'Check @[file:cowoo%2Fsrc%2Fapp%20(v2).ts]',
      'and @[folder:cowoo%2Fpackages%2Fshared]',
      'using @[skill:%2Fusers%2Fme%2Fskills%2Freview%2FSKILL.md|code-review]',
      'and @[browser:https%3A%2F%2Fexample.com%2Fdocs|Docs]'
    ].join(' ')
    expect(formatMessageMarkdownForCopy(raw, CONTEXT)).toBe(
      'Check [app (v2).ts](/Users/jason/mindsurge/cowoo/src/app%20%28v2%29.ts) and [shared](/Users/jason/mindsurge/cowoo/packages/shared) using [code-review](/users/me/skills/review/SKILL.md) and [Docs](https://example.com/docs)'
    )
  })

  it('strips file:// scheme from markdown file links outside code blocks', () => {
    const raw =
      'See [notes.md](file:///Users/jason/mindsurge/cowoo/notes.md#L10-L20) and `[x](file:///a.ts)`'
    expect(formatMessageMarkdownForCopy(raw, CONTEXT)).toBe(
      'See [notes.md](/Users/jason/mindsurge/cowoo/notes.md#L10-L20) and `[x](file:///a.ts)`'
    )
  })

  it('preserves mention tags and reference tokens inside inline and fenced code', () => {
    const raw = '`<mention>@Lead</mention>` and `@[file:a.ts]`\n```\n<mention>@FE</mention>\n```'
    expect(formatMessageMarkdownForCopy(raw, CONTEXT)).toBe(raw)
  })
})
