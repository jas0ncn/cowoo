import { resolve } from 'node:path'
import { mentionName, stripThreadWorkspacePrefix, workspaceMentions } from '@cowoo/shared'

export function engineMentionInput(prompt: string, cwd: string, singleMountName?: string) {
  const skills = new Map<string, { type: 'skill'; name: string; path: string }>()
  const elements: { byteRange: { start: number; end: number }; placeholder: string }[] = []
  let text = '',
    end = 0,
    bytes = 0
  for (const { from, to, mention } of workspaceMentions(prompt)) {
    const before = prompt.slice(end, from)
    text += before
    bytes += Buffer.byteLength(before)
    const name = mentionName(mention)
    const path = stripThreadWorkspacePrefix(mention.path)
    const filePath =
      singleMountName && path.startsWith(`${singleMountName}/`)
        ? path.slice(singleMountName.length + 1)
        : path === singleMountName
          ? '.'
          : path
    const value =
      mention.kind === 'skill'
        ? `[$${name}](${encodeURI(mention.path)})`
        : mention.kind === 'browser'
          ? `[Browser Tab: ${name} (${mention.path})${mention.tabId ? ` tab_id=${mention.tabId}` : ''}]`
          : mention.kind === 'session'
            ? `@[Session: ${name}]`
            : `@${filePath}${mention.kind === 'folder' ? '/' : ''}`
    const start = bytes
    bytes += Buffer.byteLength(value)
    elements.push({ byteRange: { start, end: bytes }, placeholder: value })
    if (mention.kind === 'skill')
      skills.set(mention.path, { type: 'skill', name, path: resolve(cwd, mention.path) })
    text += value
    end = to
  }
  text += prompt.slice(end)
  return {
    text,
    codex: [{ type: 'text' as const, text, text_elements: elements }, ...skills.values()]
  }
}
