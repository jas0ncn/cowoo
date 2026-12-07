import type { TFunction } from 'i18next'
import type { MessageStep } from '@cowoo/shared'

type ToolStep = Extract<MessageStep, { kind: 'tool' }>

function shortenPath(raw: string): string {
  const cleaned = raw.replace(/^\/Users\/[^/]+\/\.cowoo\/projects\/[^/]+\/workspace\//, '')
  const parts = cleaned.split('/').filter(Boolean)
  return parts.length <= 3 ? cleaned : parts.slice(-3).join('/')
}

function readStringField(input: unknown, keys: readonly string[]): string | null {
  // Codex passes shell commands as a bare string rather than an object.
  if (typeof input === 'string') return input.trim() || null
  if (Array.isArray(input))
    input = input.find((entry) => typeof entry?.path === 'string' && entry.path.trim())
  if (!input || typeof input !== 'object') return null
  const obj = input as Record<string, unknown>
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) return val.trim()
  }
  return null
}

export type ToolStepKind =
  | 'read'
  | 'edit'
  | 'list'
  | 'search'
  | 'command'
  | 'memory'
  | 'handoff'
  | 'other'

export interface ToolStepDescription {
  readonly kind: ToolStepKind
  readonly verb: string
  readonly target?: string
}

const isFileChange = (lower: string) => lower === 'filechange'

/** Splits a tool call into an action verb and its target for compact trace rows. */
export function describeToolStep(step: ToolStep, t: TFunction): ToolStepDescription {
  const name = step.name
  const lower = name.toLowerCase()

  const isIdentity = lower === 'update_identity' || lower === 'mcp__cowoo__update_identity'
  if (isIdentity || lower === 'write_memory' || lower === 'mcp__cowoo__write_memory') {
    const verb =
      step.status === 'error'
        ? t('trace.memoryFailed')
        : step.status === 'running'
          ? t('trace.memoryUpdating')
          : isIdentity
            ? t('trace.identityUpdated')
            : null
    if (verb) return { kind: 'memory', verb }
    const topic = readStringField(step.input, ['topic'])
    return {
      kind: 'memory',
      verb: topic ? t('trace.memoryUpdatedTopic', { topic }) : t('trace.memoryUpdated')
    }
  }
  if (name === 'mcp__cowoo__read_memory' || lower === 'read_memory') {
    const topic = readStringField(step.input, ['topic'])
    return {
      kind: 'memory',
      verb: t('trace.toolReadMemory'),
      ...(topic && { target: `(${topic})` })
    }
  }
  if (name === 'mcp__cowoo__handoff_to_agent' || lower === 'handoff_to_agent') {
    const target = readStringField(step.input, ['target_agent', 'to'])
    return target
      ? { kind: 'handoff', verb: t('trace.toolHandedOffTo'), target: `@${target}` }
      : { kind: 'handoff', verb: t('trace.toolHandedOff') }
  }
  if (lower === 'read_session_context' || lower === 'mcp__cowoo__read_session_context') {
    const mode = readStringField(step.input, ['mode'])
    return { kind: 'read', verb: 'Read referenced session', ...(mode && { target: `(${mode})` }) }
  }
  if (lower === 'search_session_context' || lower === 'mcp__cowoo__search_session_context') {
    const q = readStringField(step.input, ['query'])
    return {
      kind: 'search',
      verb: 'Searched referenced session',
      ...(q && { target: `"${q.slice(0, 32)}"` })
    }
  }

  if (lower === 'read' || lower === 'view_file' || lower === 'read_file') {
    const file = readStringField(step.input, ['file_path', 'path', 'filePath', 'filepath'])
    return file
      ? { kind: 'read', verb: t('trace.toolRead'), target: shortenPath(file) }
      : { kind: 'read', verb: t('trace.toolReadFile') }
  }
  if (lower === 'edit' || lower === 'write' || lower === 'multiedit' || lower === 'write_file') {
    const file = readStringField(step.input, ['file_path', 'path', 'filePath', 'filepath'])
    return file
      ? { kind: 'edit', verb: t('trace.toolEdited'), target: shortenPath(file) }
      : { kind: 'edit', verb: t('trace.toolEditedFile') }
  }
  if (isFileChange(lower)) {
    const paths = fileChanges(step.input).map((change) => change.path)
    if (paths.length === 0) return { kind: 'edit', verb: t('trace.toolEditedFiles') }
    const more = paths.length > 1 ? ` +${paths.length - 1}` : ''
    return { kind: 'edit', verb: t('trace.toolEdited'), target: `${shortenPath(paths[0]!)}${more}` }
  }
  if (lower === 'glob' || lower === 'list_dir' || lower === 'ls') {
    const target = readStringField(step.input, ['pattern', 'path'])
    return target
      ? { kind: 'list', verb: t('trace.toolListed'), target: shortenPath(target) }
      : { kind: 'list', verb: t('trace.toolListedFiles') }
  }
  if (lower === 'grep' || lower === 'rg' || lower === 'search') {
    const pattern = readStringField(step.input, ['pattern', 'query'])
    return pattern
      ? { kind: 'search', verb: t('trace.toolSearched'), target: `"${pattern.slice(0, 36)}"` }
      : { kind: 'search', verb: t('trace.toolSearchedCodebase') }
  }
  if (lower === 'bash' || lower === 'shell' || lower === 'run_command') {
    const cmd = readStringField(step.input, ['command', 'cmd'])
    return cmd
      ? { kind: 'command', verb: t('trace.toolRan'), target: cmd.replace(/\s+/g, ' ').slice(0, 48) }
      : { kind: 'command', verb: t('trace.toolRanCommand') }
  }
  return { kind: 'other', verb: name.replace(/^mcp__[^_]+__/, '') }
}

/** Formats a single tool call into a concise Codex / Claude Code style 1-line label. */
export function formatToolStepLabel(step: ToolStep, t: TFunction): string {
  const { verb, target } = describeToolStep(step, t)
  return target ? `${verb} ${target}` : verb
}

function fileChanges(input: unknown): { path: string; diff?: string }[] {
  if (!Array.isArray(input)) return []
  return input.filter(
    (change): change is { path: string; diff?: string } =>
      typeof change?.path === 'string' &&
      (change.diff === undefined || typeof change.diff === 'string')
  )
}

const countLines = (text: unknown) =>
  typeof text === 'string' && text.length > 0 ? text.replace(/\n$/, '').split('\n').length : 0

/** Approximates added/removed line counts from edit tool inputs; null when unknown. */
export function toolStepLineDelta(step: ToolStep): { added: number; removed: number } | null {
  const lower = step.name.toLowerCase()
  const input = step.input as Record<string, unknown> | undefined
  if (isFileChange(lower)) {
    let added = 0
    let removed = 0
    for (const { diff } of fileChanges(step.input)) {
      for (const line of diff?.split('\n') ?? []) {
        if (line.startsWith('+') && !line.startsWith('+++')) added += 1
        else if (line.startsWith('-') && !line.startsWith('---')) removed += 1
      }
    }
    return added + removed > 0 ? { added, removed } : null
  }
  if (!input || typeof input !== 'object') return null
  if (lower === 'edit') {
    return { added: countLines(input['new_string']), removed: countLines(input['old_string']) }
  }
  if (lower === 'multiedit' && Array.isArray(input['edits'])) {
    const edits = input['edits'] as Record<string, unknown>[]
    return {
      added: edits.reduce((sum, edit) => sum + countLines(edit?.['new_string']), 0),
      removed: edits.reduce((sum, edit) => sum + countLines(edit?.['old_string']), 0)
    }
  }
  if (lower === 'write' || lower === 'write_file') {
    const added = countLines(input['content'])
    return added > 0 ? { added, removed: 0 } : null
  }
  return null
}

export function formatDuration(durationMs: number): string {
  const secs = Math.max(0, Math.floor(durationMs / 1000))
  if (secs < 60) return `${secs}s`
  const mins = Math.floor(secs / 60)
  const rem = secs % 60
  return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`
}

/** Builds a concise 1-line summary for a completed or active turn trace. */
export function buildTraceSummary(
  steps: readonly MessageStep[],
  streaming: boolean,
  t: TFunction
): string {
  const toolSteps = steps.filter((s): s is ToolStep => s.kind === 'tool')
  if (streaming) {
    const running = toolSteps.toReversed().find((s) => s.status === 'running')
    return running ? `${formatToolStepLabel(running, t)}…` : t('workspace.thinking')
  }

  let reads = 0
  let searches = 0
  let edits = 0
  let commands = 0
  let memoryUpdates = 0
  let memoryFailed = false
  let other = 0

  for (const step of toolSteps) {
    const lower = step.name.toLowerCase()
    if (lower.includes('update_identity') || lower.includes('write_memory')) {
      if (step.status === 'ok') memoryUpdates += 1
      if (step.status === 'error') memoryFailed = true
    } else if (lower === 'read' || lower === 'view_file' || lower === 'read_file') {
      reads += 1
    } else if (lower === 'glob' || lower === 'grep' || lower === 'ls' || lower === 'list_dir') {
      searches += 1
    } else if (
      lower === 'edit' ||
      lower === 'write' ||
      lower === 'multiedit' ||
      isFileChange(lower)
    ) {
      edits += 1
    } else if (lower === 'bash' || lower === 'shell' || lower === 'run_command') {
      commands += 1
    } else {
      other += 1
    }
  }

  const parts: string[] = []
  const explored = reads + searches
  if (explored > 0) parts.push(t('trace.explored', { count: explored }))
  if (edits > 0) parts.push(t('trace.edited', { count: edits }))
  if (commands > 0) parts.push(t('trace.commands', { count: commands }))
  if (memoryUpdates > 0) parts.push(t('trace.memoryUpdated'))
  if (memoryFailed) parts.push(t('trace.memoryFailed'))
  if (other > 0 && parts.length === 0) parts.push(t('trace.actions', { count: other }))
  return parts.join(' · ')
}
