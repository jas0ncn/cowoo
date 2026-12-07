import type {
  ApprovalDecisionKind,
  ApprovalOption,
  AskUserOption,
  AskUserQuestion,
  InteractionResponseInput
} from '@cowoo/shared'

export const STANDARD_APPROVAL_OPTIONS: readonly ApprovalOption[] = [
  { id: 'allow_once', label: 'Allow once', kind: 'allow_once' },
  { id: 'allow_session', label: 'Allow for session', kind: 'allow_session' },
  { id: 'deny', label: 'Deny', kind: 'deny' }
]

/** Shared pending-interaction resolver map used across all engine adapters. */
export class InteractionWaiterMap {
  private readonly waiters = new Map<string, (response: InteractionResponseInput) => void>()

  wait(
    requestId: string,
    signal: AbortSignal,
    fallback: InteractionResponseInput
  ): Promise<InteractionResponseInput> {
    return new Promise<InteractionResponseInput>((resolveDecision) => {
      const onAbort = () => {
        this.waiters.delete(requestId)
        resolveDecision(fallback)
      }
      this.waiters.set(requestId, (response) => {
        signal.removeEventListener('abort', onAbort)
        resolveDecision(response)
      })
      if (signal.aborted) {
        onAbort()
      } else {
        signal.addEventListener('abort', onAbort, { once: true })
      }
    })
  }

  resolve(requestId: string, response: InteractionResponseInput): boolean {
    const waiter = this.waiters.get(requestId)
    if (!waiter) {
      return false
    }
    this.waiters.delete(requestId)
    waiter(response)
    return true
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

function parseOptions(raw: unknown): AskUserOption[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const options: AskUserOption[] = []
  for (const item of raw) {
    const rec = asRecord(item)
    const label = typeof rec?.['label'] === 'string' ? rec['label'].trim() : ''
    if (!label) continue
    options.push({
      label,
      ...(typeof rec?.['description'] === 'string' && rec['description'].trim()
        ? { description: rec['description'].trim() }
        : {}),
      ...(typeof rec?.['preview'] === 'string' && rec['preview'].trim()
        ? { preview: rec['preview'] }
        : {})
    })
  }
  return options
}

export function parseClaudeAskUserQuestions(toolInput: unknown): AskUserQuestion[] {
  const rec = asRecord(toolInput)
  const rawList = Array.isArray(rec?.['questions']) ? rec['questions'] : []
  const questions: AskUserQuestion[] = []
  for (let i = 0; i < rawList.length; i++) {
    const item = asRecord(rawList[i])
    const question = typeof item?.['question'] === 'string' ? item['question'].trim() : ''
    if (!question) continue
    const header =
      typeof item?.['header'] === 'string' && item['header'].trim()
        ? item['header'].trim()
        : `Question ${i + 1}`
    questions.push({
      // Claude AskUserQuestion keys answers by the exact question text.
      id: question,
      header,
      question,
      options: parseOptions(item?.['options']),
      multiSelect: item?.['multiSelect'] === true,
      allowOther: true,
      isSecret: false
    })
  }
  return questions
}

export function buildClaudeAskUserAnswers(
  questions: readonly AskUserQuestion[],
  response: InteractionResponseInput
): Record<string, string> {
  if (response.kind !== 'ask_user') {
    return {}
  }
  const answers: Record<string, string> = {}
  for (const q of questions) {
    const selected = response.answers[q.id] ?? []
    const cleaned = selected.map((v) => v.trim()).filter(Boolean)
    if (cleaned.length > 0) {
      answers[q.question] = cleaned.join(', ')
    }
  }
  return answers
}

export function formatClaudeApprovalTitle(toolName: string, toolInput: unknown): string {
  const rec = asRecord(toolInput)
  if (toolName === 'Bash' && typeof rec?.['command'] === 'string') {
    return `Run shell command: ${rec['command'].slice(0, 100)}`
  }
  if ((toolName === 'Edit' || toolName === 'Write') && typeof rec?.['file_path'] === 'string') {
    return `${toolName} file: ${rec['file_path']}`
  }
  return `Approve tool: ${toolName}`
}

export function parseCodexUserInputQuestions(params: unknown): AskUserQuestion[] {
  const rec = asRecord(params)
  const rawList = Array.isArray(rec?.['questions']) ? rec['questions'] : []
  const questions: AskUserQuestion[] = []
  for (let i = 0; i < rawList.length; i++) {
    const item = asRecord(rawList[i])
    const id = typeof item?.['id'] === 'string' ? item['id'].trim() : `q-${i + 1}`
    const question = typeof item?.['question'] === 'string' ? item['question'].trim() : ''
    if (!question) continue
    const header =
      typeof item?.['header'] === 'string' && item['header'].trim()
        ? item['header'].trim()
        : `Question ${i + 1}`
    const options = parseOptions(item?.['options'])
    questions.push({
      id,
      header,
      question,
      options,
      multiSelect: false,
      allowOther: item?.['isOther'] === true || options.length === 0,
      isSecret: item?.['isSecret'] === true
    })
  }
  return questions
}

export function buildCodexUserInputResponse(
  questions: readonly AskUserQuestion[],
  response: InteractionResponseInput
): { answers: Record<string, { answers: string[] }> } {
  const answers: Record<string, { answers: string[] }> = {}
  if (response.kind !== 'ask_user' || response.cancelled) {
    return { answers }
  }
  for (const q of questions) {
    const selected = (response.answers[q.id] ?? []).map((v) => v.trim()).filter(Boolean)
    answers[q.id] = { answers: selected }
  }
  return { answers }
}

export function formatCodexApprovalTitle(method: string, params: unknown): string {
  const rec = asRecord(params)
  if (typeof rec?.['command'] === 'string' && rec['command'].trim()) {
    return `Run command: ${rec['command'].trim().slice(0, 100)}`
  }
  if (typeof rec?.['reason'] === 'string' && rec['reason'].trim()) {
    return rec['reason'].trim().slice(0, 120)
  }
  if (method.includes('fileChange') || method.includes('Patch')) {
    return 'Approve file changes'
  }
  return `Approve ${method}`
}

export function mapCodexApprovalDecision(
  response: InteractionResponseInput
): 'accept' | 'acceptForSession' | 'decline' {
  if (response.kind !== 'approval') {
    return 'decline'
  }
  if (response.decision === 'allow_session') {
    return 'acceptForSession'
  }
  if (response.decision === 'allow_once') {
    return 'accept'
  }
  return 'decline'
}

function mapAcpKindToDecision(kind: string): ApprovalDecisionKind {
  if (kind === 'allow_always') return 'allow_session'
  if (kind === 'allow_once') return 'allow_once'
  return 'deny'
}

export function parseAcpApprovalOptions(params: unknown): ApprovalOption[] {
  const rec = asRecord(params)
  const rawOptions = Array.isArray(rec?.['options']) ? rec['options'] : []
  const options: ApprovalOption[] = []
  for (const item of rawOptions) {
    const opt = asRecord(item)
    const id = typeof opt?.['optionId'] === 'string' ? opt['optionId'] : ''
    const kind = typeof opt?.['kind'] === 'string' ? opt['kind'] : ''
    if (!id || !kind) continue
    const label =
      typeof opt?.['name'] === 'string' && opt['name'].trim() ? opt['name'].trim() : kind
    options.push({ id, label, kind: mapAcpKindToDecision(kind) })
  }
  return options.length > 0 ? options : [...STANDARD_APPROVAL_OPTIONS]
}

export function selectAcpPermissionResponse(
  params: unknown,
  response: InteractionResponseInput
): Record<string, unknown> {
  const rec = asRecord(params)
  const rawOptions = Array.isArray(rec?.['options'])
    ? (rec['options'] as Array<Record<string, unknown>>)
    : []

  if (response.kind === 'approval' && response.optionId) {
    const exact = rawOptions.find((opt) => opt['optionId'] === response.optionId)
    if (
      exact &&
      typeof exact['optionId'] === 'string' &&
      typeof exact['kind'] === 'string' &&
      mapAcpKindToDecision(exact['kind']) === response.decision
    ) {
      return { outcome: { outcome: 'selected', optionId: exact['optionId'] } }
    }
  }

  const preferredKinds =
    response.kind === 'approval' && response.decision === 'allow_session'
      ? ['allow_always', 'allow_once']
      : response.kind === 'approval' && response.decision === 'allow_once'
        ? ['allow_once']
        : ['reject_once', 'reject_always']

  const chosen = rawOptions.find(
    (opt) => typeof opt['kind'] === 'string' && preferredKinds.includes(opt['kind'])
  )
  if (chosen && typeof chosen['optionId'] === 'string') {
    return { outcome: { outcome: 'selected', optionId: chosen['optionId'] } }
  }
  return { outcome: { outcome: 'cancelled' } }
}
