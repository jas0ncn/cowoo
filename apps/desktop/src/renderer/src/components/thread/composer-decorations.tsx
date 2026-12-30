import {
  normalizeAgentNameKey,
  agentMentionPattern,
  maskMarkdownCode,
  structuredAgentMentions,
  workspaceMentions,
  type Agent,
  type WorkspaceMention
} from '@cowoo/shared'
import { Decoration, EditorView, ViewPlugin, WidgetType, type ViewUpdate } from '@codemirror/view'
import { EditorSelection, RangeSetBuilder, type Range } from '@codemirror/state'
import { createRoot, type Root } from 'react-dom/client'
import { TooltipProvider } from '@/components/ui/tooltip'
import { agentToneClass } from '@/components/avatar/AgentAvatar'
import type { BrowserWorkspace } from '@/components/files/use-workspace-file-request'
import { ReferenceLabel } from './ReferenceLabel'

const widgetRoots = new WeakMap<HTMLElement, Root>()

function shouldIgnoreMentionEvent(event: Event): boolean {
  if (event.type !== 'mousedown') return true
  return event.target instanceof Element && Boolean(event.target.closest('button'))
}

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
    element.dataset.composerMention = 'true'
    const root = createRoot(element)
    widgetRoots.set(element, root)
    root.render(
      <TooltipProvider>
        <ReferenceLabel mention={this.mention} workspace={this.workspace} />
      </TooltipProvider>
    )
    return element
  }
  ignoreEvent(event: Event) {
    return shouldIgnoreMentionEvent(event)
  }
  destroy(element: HTMLElement) {
    const root = widgetRoots.get(element)
    widgetRoots.delete(element)
    queueMicrotask(() => root?.unmount())
  }
}

class AgentMentionWidget extends WidgetType {
  constructor(
    readonly name: string,
    readonly tone: string | undefined
  ) {
    super()
  }
  eq(other: AgentMentionWidget) {
    return other.name === this.name && other.tone === this.tone
  }
  toDOM() {
    const element = document.createElement('span')
    element.dataset.composerMention = 'true'
    element.className = this.tone ? `font-semibold ${this.tone}` : 'font-semibold'
    element.textContent = `@${this.name}`
    return element
  }
  ignoreEvent(event: Event) {
    return shouldIgnoreMentionEvent(event)
  }
}

export function buildComposerMentionDecorations(
  text: string,
  agents: readonly Agent[],
  workspace: BrowserWorkspace
) {
  const pattern = agentMentionPattern(agents.map((a) => a.name))
  const tones = new Map(agents.map((a) => [normalizeAgentNameKey(a.name), agentToneClass(a)]))
  const marks = new RangeSetBuilder<Decoration>()
  const replacements: Range<Decoration>[] = []
  for (const { from, to, mention } of workspaceMentions(text)) {
    replacements.push(
      Decoration.replace({ widget: new ReferenceWidget(mention, workspace) }).range(from, to)
    )
  }
  for (const { index, length, name } of structuredAgentMentions(text)) {
    replacements.push(
      Decoration.replace({
        widget: new AgentMentionWidget(name, tones.get(normalizeAgentNameKey(name)))
      }).range(index, index + length)
    )
  }
  replacements.sort((a, b) => a.from - b.from || b.to - a.to)
  const mentions = new RangeSetBuilder<Decoration>()
  let lastTo = -1
  for (const range of replacements) {
    if (range.from < lastTo) continue
    mentions.add(range.from, range.to, range.value)
    lastTo = range.to
  }
  if (pattern) {
    for (const match of maskMarkdownCode(text).matchAll(pattern)) {
      const tone = tones.get(normalizeAgentNameKey(match[1]!))
      const className = tone ? `font-semibold ${tone}` : 'font-semibold'
      marks.add(match.index, match.index + match[0].length, Decoration.mark({ class: className }))
    }
  }
  return { mentions: mentions.finish(), marks: marks.finish() }
}

export function composerDecorations(agents: readonly Agent[], workspace: BrowserWorkspace) {
  const build = (view: EditorView) =>
    buildComposerMentionDecorations(view.state.doc.toString(), agents, workspace)
  const plugin = ViewPlugin.define((view) => ({
    sets: build(view),
    update(update: ViewUpdate) {
      if (update.docChanged) this.sets = build(update.view)
    }
  }))
  const mentionMouseSelection = EditorView.mouseSelectionStyle.of((view, event) => {
    if (event.button !== 0 || event.detail >= 3 || !(event.target instanceof Element)) return null
    if (event.target.closest('button')) return null
    const widgetEl = event.target.closest('[data-composer-mention]')
    if (!widgetEl || !view.contentDOM.contains(widgetEl)) return null
    const pos = view.posAtDOM(widgetEl, 0)
    let atomFrom = -1
    let atomTo = -1
    view.plugin(plugin)?.sets.mentions.between(pos, pos, (from, to) => {
      if (from === pos && atomFrom < 0) {
        atomFrom = from
        atomTo = to
      }
    })
    if (atomFrom < 0) return null
    let startSel = view.state.selection
    return {
      update(update) {
        if (update.docChanged) {
          atomFrom = update.changes.mapPos(atomFrom)
          atomTo = update.changes.mapPos(atomTo, -1)
          startSel = startSel.map(update.changes)
        }
      },
      get(curEvent, extend, multiple) {
        const curTarget =
          curEvent.target instanceof Element
            ? curEvent.target.closest('[data-composer-mention]')
            : null
        const rect = widgetEl.getBoundingClientRect()
        const onStartWidget =
          curTarget === widgetEl ||
          (curEvent.clientX >= rect.left &&
            curEvent.clientX <= rect.right &&
            curEvent.clientY >= rect.top &&
            curEvent.clientY <= rect.bottom)
        if (onStartWidget) {
          const range = EditorSelection.range(atomFrom, atomTo)
          if (extend) return startSel.replaceRange(startSel.main.extend(atomFrom, atomTo))
          return multiple ? startSel.addRange(range) : EditorSelection.create([range])
        }
        const cur = view.posAndSideAtCoords({ x: curEvent.clientX, y: curEvent.clientY }, false)
        if (!cur) return EditorSelection.create([EditorSelection.range(atomFrom, atomTo)])
        if (extend) return startSel.replaceRange(startSel.main.extend(cur.pos, cur.pos, cur.assoc))
        const range =
          cur.pos < atomFrom
            ? EditorSelection.range(atomTo, cur.pos, cur.assoc)
            : EditorSelection.range(atomFrom, cur.pos, cur.assoc)
        return multiple ? startSel.addRange(range) : EditorSelection.create([range])
      }
    }
  })
  return [
    plugin,
    EditorView.decorations.of((view) => view.plugin(plugin)!.sets.mentions),
    EditorView.atomicRanges.of((view) => view.plugin(plugin)!.sets.mentions),
    EditorView.decorations.of((view) => view.plugin(plugin)!.sets.marks),
    mentionMouseSelection
  ]
}
