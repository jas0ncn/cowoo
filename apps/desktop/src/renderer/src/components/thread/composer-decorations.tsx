import {
  agentMentionPattern,
  maskMarkdownCode,
  structuredAgentMentions,
  workspaceMentions,
  type Agent,
  type WorkspaceMention
} from '@cowoo/shared'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import { RangeSetBuilder } from '@codemirror/state'
import { createRoot, type Root } from 'react-dom/client'
import { TooltipProvider } from '@/components/ui/tooltip'
import { agentToneClass } from '@/components/sidebar/AgentAvatar'
import type { BrowserWorkspace } from '@/components/files/use-workspace-file-request'
import { ReferenceLabel } from './ReferenceLabel'

const widgetRoots = new WeakMap<HTMLElement, Root>()

class ReferenceWidget extends WidgetType {
  constructor(
    readonly mention: WorkspaceMention,
    readonly workspace: BrowserWorkspace
  ) {
    super()
  }
  eq(other: ReferenceWidget) {
    return (
      other.mention.kind === this.mention.kind &&
      other.mention.path === this.mention.path &&
      other.workspace.projectId === this.workspace.projectId &&
      other.workspace.threadId === this.workspace.threadId
    )
  }
  toDOM() {
    const element = document.createElement('span')
    const root = createRoot(element)
    widgetRoots.set(element, root)
    root.render(
      <TooltipProvider>
        <ReferenceLabel mention={this.mention} workspace={this.workspace} />
      </TooltipProvider>
    )
    return element
  }
  destroy(element: HTMLElement) {
    const root = widgetRoots.get(element)
    widgetRoots.delete(element)
    queueMicrotask(() => root?.unmount())
  }
}

export function composerDecorations(agents: readonly Agent[], workspace: BrowserWorkspace) {
  const pattern = agentMentionPattern(agents.map((a) => a.name))
  const tones = new Map(agents.map((a) => [a.name.toLowerCase(), agentToneClass(a)]))
  function build(view: EditorView) {
    const text = view.state.doc.toString()
    const refs = new RangeSetBuilder<Decoration>()
    const marks = new RangeSetBuilder<Decoration>()
    const tokens = new RangeSetBuilder<Decoration>()
    const marksToAdd = []
    for (const { from, to, mention } of workspaceMentions(text))
      refs.add(from, to, Decoration.replace({ widget: new ReferenceWidget(mention, workspace) }))
    for (const { index, length, name } of structuredAgentMentions(text)) {
      const delimiterLength = '<mention>'.length
      tokens.add(index, index + delimiterLength, Decoration.replace({}))
      tokens.add(index + length - delimiterLength, index + length, Decoration.replace({}))
      marksToAdd.push({
        from: index + delimiterLength,
        to: index + length - delimiterLength,
        tone: tones.get(name.toLowerCase())
      })
    }
    if (pattern) {
      for (const match of maskMarkdownCode(text).matchAll(pattern)) {
        marksToAdd.push({
          from: match.index,
          to: match.index + match[0].length,
          tone: tones.get(match[1]!.toLowerCase())
        })
      }
    }
    for (const { from, to, tone } of marksToAdd.toSorted((a, b) => a.from - b.from)) {
      marks.add(from, to, Decoration.mark({ class: tone }))
    }
    return { refs: refs.finish(), marks: marks.finish(), tokens: tokens.finish() }
  }
  const plugin = ViewPlugin.define((view) => ({
    sets: build(view),
    update(update: import('@codemirror/view').ViewUpdate) {
      if (update.docChanged) this.sets = build(update.view)
    }
  }))
  return [
    plugin,
    EditorView.decorations.of((view) => view.plugin(plugin)!.sets.refs),
    EditorView.atomicRanges.of((view) => view.plugin(plugin)!.sets.refs),
    EditorView.decorations.of((view) => view.plugin(plugin)!.sets.tokens),
    EditorView.atomicRanges.of((view) => view.plugin(plugin)!.sets.tokens),
    EditorView.decorations.of((view) => view.plugin(plugin)!.sets.marks)
  ]
}
