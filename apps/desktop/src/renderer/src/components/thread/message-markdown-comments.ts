import type { MarkdownComment } from '@/state/markdown-comments'

// Composer comments are appended as fenced blocks. Read only a contiguous suffix so regular
// Markdown elsewhere in a message keeps its original rendering, including nested code fences.
export function splitMessageComments(content: string) {
  const comments: MarkdownComment[] = []
  const lines = content.trimEnd().split('\n')
  let end = lines.length - 1

  while (/^`{3,}$/.test(lines[end] ?? '')) {
    const fence = lines[end]!
    let start = end - 1
    while (
      start >= 0 &&
      lines[start] !== fence &&
      !lines[start]!.startsWith(`${fence}cowoo-comment `)
    ) {
      start--
    }
    if (start < 0 || (start > 0 && lines[start - 1] !== '')) {
      break
    }

    const info = lines[start]!.slice(fence.length)
    const sizes = /^cowoo-comment (\d+)(?: (\d+))?$/.exec(info)
    const location = /^(.+):(\d+)(?:-(\d+))?$/.exec(lines[start + 1] ?? '')
    if (!location || lines[start + 2] !== '' || (info && !sizes)) {
      break
    }
    if (!sizes && !/\.(?:md|markdown|mdown)$/i.test(location[1]!)) {
      break
    }

    const body = lines.slice(start + 3, end).join('\n')
    const separator = '\n\nComment: '
    const boundary = sizes ? Number(sizes[1]) : body.indexOf(separator)
    if (boundary <= 0 || !body.startsWith(separator, boundary)) {
      break
    }

    const quote = body.slice(0, boundary)
    const comment = body.slice(boundary + separator.length)
    if (!comment.trim()) {
      break
    }

    comments.push({
      id: String(start),
      path: location[1]!,
      start: Number(location[2]),
      end: Number(location[3] ?? location[2]),
      quote,
      comment,
      anchor: sizes?.[2] ? { offset: Number(sizes[2]), text: quote } : undefined
    })
    end = Math.max(-1, start - 2)
  }

  return {
    text: comments.length ? lines.slice(0, end + 1).join('\n') : content,
    comments: comments.toReversed()
  }
}
